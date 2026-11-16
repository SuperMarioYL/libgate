import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Command, CommanderError } from 'commander';
import pc from 'picocolors';
import { doctorReport } from './doctor.js';
import { checkDiff } from './check/run.js';
import { renderHuman, renderJson } from './report/render.js';

interface CheckOptions {
  diff?: string;
  project: string;
  json?: boolean;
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
      if (options.diff === undefined) {
        console.error(`${pc.red('error:')} check needs --diff <path>; use --diff - to read stdin`);
        process.exitCode = 2;
        return;
      }

      let diffText: string;
      try {
        diffText = options.diff === '-' ? readFileSync(0, 'utf8') : readFileSync(options.diff, 'utf8');
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        const source = options.diff === '-' ? 'stdin' : options.diff;
        console.error(`${pc.red('error:')} cannot read ${source}: ${reason}`);
        process.exitCode = 2;
        return;
      }

      const result = checkDiff(diffText, resolve(options.project));
      if (options.json) {
        process.stdout.write(renderJson(result));
      } else {
        console.log(renderHuman(result));
      }
      process.exitCode = result.exitCode;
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

main(process.argv).catch((error: unknown) => {
  console.error(`${pc.red('error:')} ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});
