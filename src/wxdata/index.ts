import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Minimum 基础库 annotations the typings JSDoc publishes for one `wx.*` member. */
export interface ApiAnnotation {
  /** Top-level `需要基础库` minimum, or null when the typings publish none. */
  min: string | null;
  /** Plugin-scoped minimum (`在插件中使用：需要基础库 ...`), or null when absent. */
  pluginMin: string | null;
  /** Official API doc page linked from the JSDoc, or null for members without one. */
  docUrl: string | null;
}

/** What the repository itself can decide about one privacy interface. */
export interface PrivacyDeclaration {
  /**
   * `location` marks one of the eight app.json requiredPrivateInfos keys, which the repo
   * can verify. `console` marks a privacy interface whose 《隐私保护指引》 declaration
   * lives in the MP console, so it can only ever be advisory.
   */
  scope: 'location' | 'console';
  /** Information the interface collects, per the platform's privacy mapping. */
  collects: string;
}

/**
 * `wx.authorize` carries its privacy classification in the `scope` argument rather than
 * in the member name, so the official mapping's scope-qualified rows are keyed by the
 * literal scope value.
 */
export interface AuthorizeScopeDeclaration {
  /** Information the scope's authorization collects, per the platform's privacy mapping. */
  collects: string;
}

export interface WxApiSource {
  package: string;
  version: string;
  license: string;
  urls: string[];
}

/** How many members carry which kind of availability annotation. Measured, never assumed. */
export interface WxApiCoverage {
  annotated: number;
  pluginOnly: number;
  unannotated: number;
}

export interface WxApiIndex {
  /** Table revision printed by the CLI, e.g. "2026.11.1". */
  dataVersion: string;
  /** Date the typings package was read, YYYY-MM-DD. */
  retrievedAt: string;
  source: WxApiSource;
  coverage: WxApiCoverage;
  /** Member name -> availability annotation. A name absent here is unknown to the table. */
  apis: Record<string, ApiAnnotation>;
  /** Member name -> repo-decidable privacy requirement. */
  privacy: Record<string, PrivacyDeclaration>;
  /** `wx.authorize` scope literal -> repo-decidable privacy requirement. */
  authorizeScopes: Record<string, AuthorizeScopeDeclaration>;
}

/** Raised when the committed index cannot be read or does not match its contract. */
export class WxApiIndexError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WxApiIndexError';
  }
}

/** Any table older than this gets a refresh warning from `libgate doctor`. */
export const STALE_TABLE_DAYS = 180;

// The bundled CLI lives in dist/, one level above data/. The unbundled module used by
// tests lives in src/wxdata/, two levels above it.
const BUNDLED_LAYOUT = fileURLToPath(new URL('../data/wx-api-index.json', import.meta.url));
const SOURCE_LAYOUT = fileURLToPath(new URL('../../data/wx-api-index.json', import.meta.url));

function defaultIndexPath(): string {
  return existsSync(BUNDLED_LAYOUT) ? BUNDLED_LAYOUT : SOURCE_LAYOUT;
}

/**
 * Read and validate the committed API index.
 *
 * The file is the only runtime input: libgate never fetches anything, so a missing or
 * malformed index is a hard error rather than a silent fallback.
 */
export function loadWxApiIndex(path: string = defaultIndexPath()): WxApiIndex {
  if (!existsSync(path)) {
    throw new WxApiIndexError(
      `api index not found at ${path}; run npm run data:build to generate it from the pinned typings package`,
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new WxApiIndexError(`${path} is not valid JSON: ${reason}`);
  }
  return validateIndex(parsed, path);
}

function measureCoverage(apis: Record<string, ApiAnnotation>): WxApiCoverage {
  const coverage: WxApiCoverage = { annotated: 0, pluginOnly: 0, unannotated: 0 };
  for (const api of Object.values(apis)) {
    if (api.min !== null) {
      coverage.annotated += 1;
    } else if (api.pluginMin !== null) {
      coverage.pluginOnly += 1;
    } else {
      coverage.unannotated += 1;
    }
  }
  return coverage;
}

function validateIndex(value: unknown, path: string): WxApiIndex {
  const root = jsonObject(value, 'index', path);
  const dataVersion = nonEmptyString(root.dataVersion, 'dataVersion', path);
  const retrievedAt = nonEmptyString(root.retrievedAt, 'retrievedAt', path);
  if (!/^\d{4}-\d{2}-\d{2}/.test(retrievedAt) || Number.isNaN(Date.parse(retrievedAt))) {
    throw new WxApiIndexError(`${path}: retrievedAt must be an ISO-8601 date, got "${retrievedAt}"`);
  }

  const source = jsonObject(root.source, 'source', path);
  const urls = source.urls;
  if (!Array.isArray(urls) || urls.length === 0 || !urls.every((url) => typeof url === 'string')) {
    throw new WxApiIndexError(`${path}: source.urls must be a non-empty string array`);
  }

  const coverage = jsonObject(root.coverage, 'coverage', path);
  const tallies: WxApiCoverage = {
    annotated: nonNegativeInteger(coverage.annotated, 'coverage.annotated', path),
    pluginOnly: nonNegativeInteger(coverage.pluginOnly, 'coverage.pluginOnly', path),
    unannotated: nonNegativeInteger(coverage.unannotated, 'coverage.unannotated', path),
  };

  const rawApis = jsonObject(root.apis, 'apis', path);
  const apis: Record<string, ApiAnnotation> = {};
  for (const [name, entry] of Object.entries(rawApis)) {
    const api = jsonObject(entry, `apis.${name}`, path);
    apis[name] = {
      min: optionalVersion(api.min, `apis.${name}.min`, path),
      pluginMin: optionalVersion(api.pluginMin, `apis.${name}.pluginMin`, path),
      docUrl: nullableString(api.docUrl, `apis.${name}.docUrl`, path),
    };
  }
  if (Object.keys(apis).length === 0) {
    throw new WxApiIndexError(`${path}: apis must not be empty`);
  }
  const measured = measureCoverage(apis);
  if (
    measured.annotated !== tallies.annotated ||
    measured.pluginOnly !== tallies.pluginOnly ||
    measured.unannotated !== tallies.unannotated
  ) {
    throw new WxApiIndexError(
      `${path}: coverage does not match apis (declared annotated ${tallies.annotated}, plugin-only ${tallies.pluginOnly}, unannotated ${tallies.unannotated}; measured annotated ${measured.annotated}, plugin-only ${measured.pluginOnly}, unannotated ${measured.unannotated})`,
    );
  }
  if (measured.annotated === 0) {
    throw new WxApiIndexError(`${path}: apis must contain at least one annotated member`);
  }

  const rawPrivacy = jsonObject(root.privacy, 'privacy', path);
  const privacy: Record<string, PrivacyDeclaration> = {};
  for (const [name, entry] of Object.entries(rawPrivacy)) {
    const declaration = jsonObject(entry, `privacy.${name}`, path);
    const scope = declaration.scope;
    if (scope !== 'location' && scope !== 'console') {
      throw new WxApiIndexError(`${path}: privacy.${name}.scope must be "location" or "console"`);
    }
    privacy[name] = {
      scope,
      collects: nonEmptyString(declaration.collects, `privacy.${name}.collects`, path),
    };
  }
  if (Object.keys(privacy).length === 0) {
    throw new WxApiIndexError(`${path}: privacy must not be empty`);
  }

  const rawAuthorizeScopes = jsonObject(root.authorizeScopes, 'authorizeScopes', path);
  const authorizeScopes: Record<string, AuthorizeScopeDeclaration> = {};
  for (const [scope, entry] of Object.entries(rawAuthorizeScopes)) {
    const declaration = jsonObject(entry, `authorizeScopes.${scope}`, path);
    authorizeScopes[scope] = {
      collects: nonEmptyString(declaration.collects, `authorizeScopes.${scope}.collects`, path),
    };
  }

  return {
    dataVersion,
    retrievedAt,
    source: {
      package: nonEmptyString(source.package, 'source.package', path),
      version: nonEmptyString(source.version, 'source.version', path),
      license: nonEmptyString(source.license, 'source.license', path),
      urls: urls as string[],
    },
    coverage: tallies,
    apis,
    privacy,
    authorizeScopes,
  };
}

function jsonObject(value: unknown, field: string, path: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new WxApiIndexError(`${path}: ${field} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function nonEmptyString(value: unknown, field: string, path: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new WxApiIndexError(`${path}: ${field} must be a non-empty string`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, field: string, path: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new WxApiIndexError(`${path}: ${field} must be a non-negative integer`);
  }
  return value;
}

function nullableString(value: unknown, field: string, path: string): string | null {
  if (value === null) {
    return null;
  }
  if (typeof value !== 'string') {
    throw new WxApiIndexError(`${path}: ${field} must be a string or null`);
  }
  return value;
}

function optionalVersion(value: unknown, field: string, path: string): string | null {
  const version = nullableString(value, field, path);
  if (version !== null && !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new WxApiIndexError(`${path}: ${field} must be a x.y.z version or null, got "${version}"`);
  }
  return version;
}

function parseLibVersion(version: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version.trim());
  if (!match) {
    throw new TypeError(`not a x.y.z 基础库 version: "${version}"`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Compare two concrete 基础库 versions numerically: -1 when left < right, 1 when greater, 0 when equal. */
export function compareLibVersions(left: string, right: string): number {
  const [leftMajor, leftMinor, leftPatch] = parseLibVersion(left);
  const [rightMajor, rightMinor, rightPatch] = parseLibVersion(right);
  const parts: Array<[number, number]> = [
    [leftMajor, rightMajor],
    [leftMinor, rightMinor],
    [leftPatch, rightPatch],
  ];
  for (const [a, b] of parts) {
    if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

/** Whole days between the index retrieval date and `now`, negative when the date is in the future. */
export function tableAgeInDays(index: Pick<WxApiIndex, 'retrievedAt'>, now: Date = new Date()): number {
  return Math.floor((now.getTime() - Date.parse(index.retrievedAt)) / 86_400_000);
}

export function isTableStale(
  index: Pick<WxApiIndex, 'retrievedAt'>,
  now: Date = new Date(),
  maxAgeDays: number = STALE_TABLE_DAYS,
): boolean {
  return tableAgeInDays(index, now) > maxAgeDays;
}
