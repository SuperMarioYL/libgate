import pc from 'picocolors';
import type { CheckResult } from '../check/run.js';
import type { Finding } from '../check/rules.js';

/**
 * The `--json` document. Field names and nesting are part of the CLI contract: the
 * order below is the key order on the wire, findings are emitted in diff order, and a
 * run that could not check anything still produces this shape with `exitCode: 2`.
 */
export interface JsonReport {
  exitCode: 0 | 1 | 2;
  error: string | null;
  libVersion: string | null;
  libVersionSource: string | null;
  dataVersion: string | null;
  addedLines: number;
  callSites: number;
  violations: number;
  advisories: number;
  findings: Finding[];
}

export function jsonReport(result: CheckResult): JsonReport {
  return {
    exitCode: result.exitCode,
    error: result.error,
    libVersion: result.target?.libVersion ?? null,
    libVersionSource: result.target?.libVersionSource ?? null,
    dataVersion: result.dataVersion,
    addedLines: result.addedLines,
    callSites: result.callSites,
    violations: result.violations,
    advisories: result.advisories,
    findings: result.findings,
  };
}

export function renderJson(result: CheckResult): string {
  return `${JSON.stringify(jsonReport(result), null, 2)}\n`;
}

/**
 * The human report: one group per changed file, one row per finding, then the summary
 * line. A clean diff prints only the summary.
 */
export function renderHuman(result: CheckResult): string {
  if (result.error !== null) {
    return `${pc.red('error:')} ${result.error}`;
  }

  const lines: string[] = [];
  const lineWidth = Math.max(3, ...result.findings.map((finding) => String(finding.site.line).length));
  const apiWidth = Math.max(0, ...result.findings.map((finding) => finding.site.api.length));
  const ruleWidth = Math.max(0, ...result.findings.map((finding) => finding.rule.length));

  for (const [file, findings] of groupByFile(result.findings)) {
    lines.push(pc.bold(file));
    for (const finding of findings) {
      const number = String(finding.site.line).padStart(lineWidth);
      const api = finding.site.api.padEnd(apiWidth);
      const rule = finding.rule.padEnd(ruleWidth);
      const coloredRule = finding.severity === 'violation' ? pc.red(rule) : pc.yellow(rule);
      lines.push(`  ${pc.dim(number)}  ${api}  ${coloredRule}  ${finding.detail}`);
    }
  }

  lines.push(summary(result));
  return lines.join('\n');
}

function groupByFile(findings: readonly Finding[]): Map<string, Finding[]> {
  const groups = new Map<string, Finding[]>();
  for (const finding of findings) {
    const group = groups.get(finding.site.file);
    if (group === undefined) {
      groups.set(finding.site.file, [finding]);
    } else {
      group.push(finding);
    }
  }
  return groups;
}

function summary(result: CheckResult): string {
  const violations = `${result.violations} ${plural(result.violations, 'violation')}`;
  const parts = [result.violations > 0 ? pc.red(violations) : violations];
  if (result.advisories > 0) {
    parts.push(pc.yellow(`${result.advisories} ${plural(result.advisories, 'advisory', 'advisories')}`));
  }
  parts.push(`${result.addedLines} added ${plural(result.addedLines, 'line')}`);
  parts.push(`wx index ${result.dataVersion}`);
  parts.push(`libVersion ${result.target?.libVersion ?? '(unresolved)'}`);
  return parts.join(pc.dim(' · '));
}

function plural(count: number, singular: string, pluralForm = `${singular}s`): string {
  return count === 1 ? singular : pluralForm;
}
