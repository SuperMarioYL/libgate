import type { ProjectTarget } from '../config/target.js';
import type { ApiAnnotation, PrivacyDeclaration, WxApiIndex } from '../wxdata/index.js';
import { compareLibVersions } from '../wxdata/index.js';
import type { CallSite } from '../diff/parse.js';

export type RuleId = 'not-in-libVersion' | 'privacy-undeclared' | 'unknown-to-table' | 'unknown-version';
export type Severity = 'violation' | 'advisory';

/** One reportable problem at one added call site. */
export interface Finding {
  site: CallSite;
  rule: RuleId;
  severity: Severity;
  detail: string;
  docUrl: string | null;
}

export interface FindingCounts {
  violations: number;
  advisories: number;
}

const APP_JSON_DOC =
  'https://developers.weixin.qq.com/miniprogram/dev/reference/configuration/app.html';
const PRIVACY_MAPPING_DOC =
  'https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/miniprogram-intro.html';

/**
 * Judge every call site against the project's pinned 基础库 and its repo-visible
 * privacy declarations.
 *
 * One finding per call site: a call that does not exist at the pinned version cannot
 * run at all, so the version gate is reported first and the privacy rules report on
 * the next run once the call is version-safe. A location interface missing from
 * `requiredPrivateInfos` is a violation (the repository is authoritative); every other
 * privacy-classified interface is an advisory because its 《隐私保护指引》 declaration
 * lives in the MP console and is not repo-visible.
 */
export function checkCallSites(
  sites: readonly CallSite[],
  target: ProjectTarget,
  index: WxApiIndex,
): Finding[] {
  const findings: Finding[] = [];
  for (const site of sites) {
    const finding = evaluateSite(site, target, index);
    if (finding !== undefined) {
      findings.push(finding);
    }
  }
  return findings;
}

export function countFindings(findings: readonly Finding[]): FindingCounts {
  let violations = 0;
  let advisories = 0;
  for (const finding of findings) {
    if (finding.severity === 'violation') {
      violations += 1;
    } else {
      advisories += 1;
    }
  }
  return { violations, advisories };
}

function evaluateSite(site: CallSite, target: ProjectTarget, index: WxApiIndex): Finding | undefined {
  const name = site.api.slice('wx.'.length);
  const annotation = index.apis[name];

  if (annotation === undefined) {
    return {
      site,
      rule: 'unknown-to-table',
      severity: 'advisory',
      detail: `not in the ${index.dataVersion} API index; availability at ${target.libVersion} cannot be verified`,
      docUrl: null,
    };
  }

  const version = versionFinding(site, annotation, target.libVersion);
  if (version?.severity === 'violation') {
    return version;
  }

  const authorize = authorizeScopeFinding(site, name, index);
  if (authorize !== undefined) {
    return authorize;
  }

  const privacy = privacyFinding(site, name, target, index.privacy[name]);
  if (privacy !== undefined) {
    return privacy;
  }

  return version;
}

/**
 * Availability at the pinned version.
 *
 * A published base-library minimum is decisive: above the pin is a violation. A
 * plugin-scoped minimum (`在插件中使用：需要基础库 x.y.z`) is a requirement of the
 * plugin runtime, so it proves the member existed by that version — at or below the
 * pin the call is safe; above it the base-library minimum is unpublished, which is
 * unknown-version rather than a violation. With neither line there is nothing to
 * compare, and the member is never treated as available.
 */
function versionFinding(
  site: CallSite,
  annotation: ApiAnnotation,
  libVersion: string,
): Finding | undefined {
  if (annotation.min !== null) {
    if (compareLibVersions(annotation.min, libVersion) <= 0) {
      return undefined;
    }
    return {
      site,
      rule: 'not-in-libVersion',
      severity: 'violation',
      detail: `needs ${annotation.min}, project pins ${libVersion}`,
      docUrl: annotation.docUrl,
    };
  }

  if (annotation.pluginMin !== null) {
    if (compareLibVersions(annotation.pluginMin, libVersion) <= 0) {
      return undefined;
    }
    return {
      site,
      rule: 'unknown-version',
      severity: 'advisory',
      detail: `only a plugin-scoped annotation (需要基础库 ${annotation.pluginMin}); the base-library minimum is unpublished, so ${libVersion} cannot be verified`,
      docUrl: annotation.docUrl,
    };
  }

  return {
    site,
    rule: 'unknown-version',
    severity: 'advisory',
    detail: `no published min-version annotation; ${libVersion} cannot be verified`,
    docUrl: annotation.docUrl,
  };
}

/**
 * `wx.authorize` names its privacy classification through the `scope` argument, so it
 * is looked up against the scope-keyed overlay instead of `index.privacy`. A scope the
 * overlay does not classify yields nothing. The 《隐私保护指引》 declaration lives in
 * the MP console, so this is always an advisory.
 */
function authorizeScopeFinding(site: CallSite, name: string, index: WxApiIndex): Finding | undefined {
  if (name !== 'authorize' || site.scope === undefined) {
    return undefined;
  }

  const declaration = index.authorizeScopes[site.scope];
  if (declaration === undefined) {
    return undefined;
  }

  return {
    site,
    rule: 'privacy-undeclared',
    severity: 'advisory',
    detail: `${site.scope} collects ${declaration.collects}; the 《隐私保护指引》 declaration lives in the MP console, not in app.json`,
    docUrl: PRIVACY_MAPPING_DOC,
  };
}

function privacyFinding(
  site: CallSite,
  name: string,
  target: ProjectTarget,
  declaration: PrivacyDeclaration | undefined,
): Finding | undefined {
  if (declaration === undefined) {
    return undefined;
  }

  if (declaration.scope === 'location') {
    if (target.requiredPrivateInfos.includes(name)) {
      return undefined;
    }
    return {
      site,
      rule: 'privacy-undeclared',
      severity: 'violation',
      detail: `add "${name}" to app.json requiredPrivateInfos`,
      docUrl: APP_JSON_DOC,
    };
  }

  return {
    site,
    rule: 'privacy-undeclared',
    severity: 'advisory',
    detail: `collects ${declaration.collects}; the 《隐私保护指引》 declaration lives in the MP console, not in app.json`,
    docUrl: PRIVACY_MAPPING_DOC,
  };
}
