import { ProjectConfigError, resolveProjectTarget, type ProjectTarget } from '../config/target.js';
import { WxApiIndexError, loadWxApiIndex } from '../wxdata/index.js';
import { DiffParseError, parseUnifiedDiff } from '../diff/parse.js';
import { checkCallSites, countFindings, type Finding } from './rules.js';

export interface CheckResult {
  /** 0 clean, 1 violations found, 2 the project or the API index cannot be read. */
  exitCode: 0 | 1 | 2;
  findings: Finding[];
  violations: number;
  advisories: number;
  /** Added lines in the diff files libgate inspected. */
  addedLines: number;
  /** `wx.*` call sites seen on added lines. */
  callSites: number;
  target: ProjectTarget | null;
  dataVersion: string | null;
  /** Why nothing could be checked; set only for exit code 2. */
  error: string | null;
}

/**
 * Run the whole check over one diff: resolve the project target, load the committed
 * API index, parse the added lines, and judge every call site.
 *
 * The diff text is passed in rather than read here so stdin and files take the same
 * path; reading (and its I/O errors) belongs to the CLI.
 */
export function checkDiff(diffText: string, projectDir: string): CheckResult {
  let target: ProjectTarget;
  try {
    target = resolveProjectTarget(projectDir);
  } catch (error) {
    if (error instanceof ProjectConfigError) {
      return failure(error.message);
    }
    throw error;
  }

  let index;
  try {
    index = loadWxApiIndex();
  } catch (error) {
    if (error instanceof WxApiIndexError) {
      return failure(error.message);
    }
    throw error;
  }

  let scan;
  try {
    scan = parseUnifiedDiff(diffText, projectDir);
  } catch (error) {
    if (error instanceof DiffParseError) {
      return failure(error.message);
    }
    throw error;
  }
  const findings = checkCallSites(scan.sites, target, index);
  const { violations, advisories } = countFindings(findings);

  return {
    exitCode: violations > 0 ? 1 : 0,
    findings,
    violations,
    advisories,
    addedLines: scan.addedLines,
    callSites: scan.sites.length,
    target,
    dataVersion: index.dataVersion,
    error: null,
  };
}

export function failure(message: string): CheckResult {
  return {
    exitCode: 2,
    findings: [],
    violations: 0,
    advisories: 0,
    addedLines: 0,
    callSites: 0,
    target: null,
    dataVersion: null,
    error: message,
  };
}
