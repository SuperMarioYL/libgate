import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

type JsonObject = Record<string, unknown>;

/** Config files that may pin the 基础库 version, in increasing precedence. */
export type LibVersionSource = 'project.config.json' | 'project.private.config.json';

/** What the repository itself declares: the pinned 基础库 and the location interfaces it lists. */
export interface ProjectTarget {
  /** Concrete 基础库 version the project pins, e.g. "2.19.4". */
  libVersion: string;
  /** Which config file supplied the effective libVersion. */
  libVersionSource: LibVersionSource;
  /** Location interfaces declared in app.json requiredPrivateInfos; empty when none are declared. */
  requiredPrivateInfos: string[];
}

/** Raised when the repository cannot be parameterized by a concrete 基础库 version. */
export class ProjectConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectConfigError';
  }
}

const SYMBOLIC_LIB_VERSIONS = new Set(['latest', 'trial', 'widelyUsed']);
const CONCRETE_LIB_VERSION = /^\d+\.\d+\.\d+$/;

/**
 * Resolve the effective 基础库 version and privacy declarations for a mini-program repo.
 *
 * `project.private.config.json` overrides `project.config.json` key by key, so a
 * private libVersion wins. Symbolic values (latest/trial/widelyUsed) cannot parameterize
 * anything downstream and are rejected in whichever file declares them, even when the
 * other file pins a concrete version.
 */
export function resolveProjectTarget(projectDir: string): ProjectTarget {
  const publicPath = join(projectDir, 'project.config.json');
  const publicConfig = readJsonObject(publicPath);
  if (publicConfig === undefined) {
    throw new ProjectConfigError(
      `no project.config.json in ${projectDir}; run libgate from a WeChat mini-program project root`,
    );
  }

  const privatePath = join(projectDir, 'project.private.config.json');
  const privateConfig = readJsonObject(privatePath);

  const publicLibVersion = declaredLibVersion(publicConfig, publicPath);
  const privateLibVersion =
    privateConfig === undefined ? undefined : declaredLibVersion(privateConfig, privatePath);

  const libVersion = privateLibVersion ?? publicLibVersion;
  if (libVersion === undefined) {
    throw new ProjectConfigError(
      `no libVersion in ${publicPath} or ${privatePath}; pin a concrete 基础库 version`,
    );
  }
  const libVersionSource: LibVersionSource =
    privateLibVersion === undefined ? 'project.config.json' : 'project.private.config.json';

  const miniprogramRoot = resolveMiniprogramRoot(publicConfig, publicPath, privateConfig, privatePath);
  const appJsonPath = join(projectDir, miniprogramRoot ?? '', 'app.json');

  return {
    libVersion,
    libVersionSource,
    requiredPrivateInfos: readRequiredPrivateInfos(appJsonPath),
  };
}

function readJsonObject(path: string): JsonObject | undefined {
  if (!existsSync(path)) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new ProjectConfigError(`${path} is not valid JSON: ${reason}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new ProjectConfigError(`${path} must contain a JSON object`);
  }
  return parsed as JsonObject;
}

function declaredLibVersion(config: JsonObject, path: string): string | undefined {
  const value = config.libVersion;
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ProjectConfigError(`${path}: libVersion must be a non-empty string`);
  }
  const libVersion = value.trim();
  if (SYMBOLIC_LIB_VERSIONS.has(libVersion)) {
    throw new ProjectConfigError(
      `${path}: libVersion "${libVersion}" is symbolic; pin a concrete x.y.z base library`,
    );
  }
  if (!CONCRETE_LIB_VERSION.test(libVersion)) {
    throw new ProjectConfigError(
      `${path}: libVersion "${libVersion}" is not a concrete x.y.z base library version`,
    );
  }
  return libVersion;
}

function resolveMiniprogramRoot(
  publicConfig: JsonObject,
  publicPath: string,
  privateConfig: JsonObject | undefined,
  privatePath: string,
): string | undefined {
  const privateRoot = miniprogramRootOf(privateConfig, privatePath);
  const publicRoot = miniprogramRootOf(publicConfig, publicPath);
  return privateRoot ?? publicRoot;
}

function miniprogramRootOf(config: JsonObject | undefined, path: string): string | undefined {
  const root = config?.miniprogramRoot;
  if (root === undefined) {
    return undefined;
  }
  if (typeof root !== 'string') {
    throw new ProjectConfigError(`${path}: miniprogramRoot must be a string`);
  }
  return root;
}

function readRequiredPrivateInfos(appJsonPath: string): string[] {
  const appJson = readJsonObject(appJsonPath);
  const declared = appJson?.requiredPrivateInfos;
  if (declared === undefined) {
    return [];
  }
  if (!Array.isArray(declared) || !declared.every((entry) => typeof entry === 'string')) {
    throw new ProjectConfigError(`${appJsonPath}: requiredPrivateInfos must be a string array`);
  }
  return declared as string[];
}
