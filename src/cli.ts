import { Command } from 'commander';
import pc from 'picocolors';
import { doctorReport } from './doctor.js';

async function main(argv: string[]): Promise<void> {
  const program = new Command();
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
    .description('report added wx.* calls that exceed the declared 基础库 version')
    .option('--diff <path>', 'unified diff file, or - for stdin')
    .option('--project <dir>', 'mini-program project directory', '.')
    .action(() => {
      console.error(
        pc.yellow('libgate check: the diff check is not part of this build yet; libgate doctor is available.'),
      );
      process.exitCode = 2;
    });

  await program.parseAsync(argv);
}

main(process.argv).catch((error: unknown) => {
  console.error(`${pc.red('error:')} ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});
