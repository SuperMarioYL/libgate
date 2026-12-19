import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Command, CommanderError } from 'commander';
import pc from 'picocolors';
import { doctorReport } from './doctor.js';
import { checkDiff, failure } from './check/run.js';
import { renderHuman, renderJson } from './report/render.js';

interface CheckOptions {
  diff?: string;
  project: string;
  json?: boolean;
}

interface CheckIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

const processIO: CheckIO = {
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
};

/**
 * Render an early diff-argument or diff-read failure through the same renderer as
 * checkDiff: --json emits one failure document on stdout, human mode keeps the error
 * on stderr with empty stdout, and both exit 2.
 */
function reportFailure(message: string, json: boolean | undefined, io: CheckIO): number {
  const result = failure(message);
  if (json) {
    io.stdout(renderJson(result));
  } else {
    io.stderr(`${renderHuman(result)}\n`);
  }
  return result.exitCode;
}

export function runCheck(options: CheckOptions, io: CheckIO = processIO): number {
  if (options.diff === undefined) {
    return reportFailure(
      'check needs --diff <path>; use --diff - to read stdin',
      options.json,
      io,
    );
  }

  let diffText: string;
  try {
    diffText = options.diff === '-' ? readFileSync(0, 'utf8') : readFileSync(options.diff, 'utf8');
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const source = options.diff === '-' ? 'stdin' : options.diff;
    return reportFailure(`cannot read ${source}: ${reason}`, options.json, io);
  }

  const result = checkDiff(diffText, resolve(options.project));
  if (options.json) {
    io.stdout(renderJson(result));
  } else {
    io.stdout(`${renderHuman(result)}\n`);
  }
  return result.exitCode;
}

async function main(argv: string[]): Promise<void> {
  const program = new Command();
  // Errors and help are mapped to libgate exit codes below instead of commander's.
  program.exitOverride();
  program
    .name('libgate')
    .description('Review-time 基础库 and privacy checks for WeChat mini-program diffs');

  program
    .command('doctor')
    .description('print the resolved 基础库 target and the API index provenance')
    .option('--project <dir>', 'mini-program project directory', '.')
    .action((options: { project: string }) => {
      const result = doctorReport(options.project);
      for (const line of result.lines) {
        console.log(line);
      }
      process.exitCode = result.exitCode;
    });

  program
    .command('check')
    .description('report added wx.* calls that exceed the declared 基础库 or its privacy declarations')
    .option('--diff <path>', 'unified diff file, or - for stdin')
    .option('--project <dir>', 'mini-program project directory', '.')
    .option('--json', 'emit a machine-readable finding list')
    .action((options: CheckOptions) => {
      process.exitCode = runCheck(options);
    });

  try {
    await program.parseAsync(argv);
  } catch (error) {
    if (error instanceof CommanderError) {
      // commander already wrote the message or the help text; only the code is ours.
      process.exitCode = error.exitCode === 0 ? 0 : 2;
      return;
    }
    throw error;
  }
}

function isEntryPoint(): boolean {
  const invoked = process.argv[1];
  if (invoked === undefined) {
    return false;
  }
  try {
    return realpathSync(invoked) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return resolve(invoked) === fileURLToPath(import.meta.url);
  }
}

if (isEntryPoint()) {
  main(process.argv).catch((error: unknown) => {
    console.error(`${pc.red('error:')} ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  });
}
