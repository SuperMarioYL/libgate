import pc from 'picocolors';
import { resolve } from 'node:path';
import { ProjectConfigError, resolveProjectTarget } from './config/target.js';
import { WxApiIndexError, isTableStale, loadWxApiIndex, tableAgeInDays } from './wxdata/index.js';

export interface DoctorResult {
  /** 0 when the target and the index are usable, 2 when they are not. */
  exitCode: 0 | 2;
  lines: string[];
}

function row(label: string, value: string): string {
  return `  ${pc.dim(label.padEnd(22))}${value}`;
}

/**
 * Build the `doctor` report for one project directory.
 *
 * Exit code 2 means nothing downstream can be parameterized: the repository does not
 * pin a concrete 基础库 version, or the committed API index is unusable.
 */
export function doctorReport(projectDir: string): DoctorResult {
  const project = resolve(projectDir);

  let target;
  try {
    target = resolveProjectTarget(project);
  } catch (error) {
    if (error instanceof ProjectConfigError) {
      return { exitCode: 2, lines: [`${pc.red('error:')} ${error.message}`] };
    }
    throw error;
  }

  let index;
  try {
    index = loadWxApiIndex();
  } catch (error) {
    if (error instanceof WxApiIndexError) {
      return { exitCode: 2, lines: [`${pc.red('error:')} ${error.message}`] };
    }
    throw error;
  }

  const { coverage } = index;
  const age = tableAgeInDays(index);
  const privateInfos =
    target.requiredPrivateInfos.length === 0
      ? pc.dim('(none declared)')
      : target.requiredPrivateInfos.join(', ');

  const lines = [
    pc.bold('libgate doctor'),
    row('project', project),
    row('libVersion', `${pc.bold(target.libVersion)} ${pc.dim(`from ${target.libVersionSource}`)}`),
    row('requiredPrivateInfos', privateInfos),
    row('index dataVersion', index.dataVersion),
    row('index retrievedAt', `${index.retrievedAt} ${pc.dim(`(${age} days ago)`)}`),
    row(
      'index source',
      `${index.source.package}@${index.source.version} ${pc.dim(`(${index.source.license})`)}`,
    ),
    row(
      'index members',
      `${Object.keys(index.apis).length} ${pc.dim(
        `annotated ${coverage.annotated} · plugin-only ${coverage.pluginOnly} · unannotated ${coverage.unannotated}`,
      )}`,
    ),
  ];

  if (isTableStale(index)) {
    lines.push(pc.yellow(`warning: the API index is ${age} days old; run npm run data:build to refresh it`));
  }

  return { exitCode: 0, lines };
}
