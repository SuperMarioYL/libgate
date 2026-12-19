import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runCheck } from '../src/cli.js';
import { checkDiff } from '../src/check/run.js';
import { DiffParseError, parseUnifiedDiff } from '../src/diff/parse.js';
import { loadWxApiIndex } from '../src/wxdata/index.js';

/**
 * Provenance contract for the committed API table.
 *
 * data/wx-api-index.json is generated offline by scripts/build-index.mjs from the
 * pinned miniprogram-api-typings package and committed, so every version number
 * libgate prints can be traced back to one tarball. The file must carry:
 *
 *   dataVersion   table revision shown in CLI output (e.g. "2026.11.1")
 *   retrievedAt   ISO-8601 date the typings package was read
 *   source        { package, version, license, urls } — exact package identity
 *   coverage      { annotated, pluginOnly, unannotated } member tallies
 *   apis          member name -> annotation record (shape owned by the loader;
 *                 this suite only requires a populated object)
 *
 * Before the generator ships, no data/ directory exists and the suite is skipped
 * rather than failed: the contract is stated here, and the artifact arrives with
 * its generator. Once data/ does exist, the index is part of the contract, so a
 * missing data/wx-api-index.json fails the suite instead of silently skipping.
 */

const DATA_DIR = fileURLToPath(new URL('../data', import.meta.url));
const INDEX_FILE = fileURLToPath(new URL('../data/wx-api-index.json', import.meta.url));
const PACKAGE_FILE = fileURLToPath(new URL('../package.json', import.meta.url));
const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url));
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url));
const EXAMPLE_PROJECT = join(REPO_ROOT, 'examples', 'mini-program');
const EXAMPLE_DIFF = join(EXAMPLE_PROJECT, 'agent.diff');

const dataDirPresent = existsSync(DATA_DIR);
const indexFilePresent = existsSync(INDEX_FILE);
const pendingNote = dataDirPresent ? '' : ' (pending: run npm run data:build)';

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function recordField(value: unknown, field: string): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${field} must be a JSON object`);
  }
  return value as Record<string, unknown>;
}

function stringField(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value;
}

function pinnedTypingsVersion(): string {
  const manifest = recordField(readJson(PACKAGE_FILE), 'package.json');
  const devDependencies = recordField(manifest.devDependencies, 'package.json devDependencies');
  return stringField(
    devDependencies['miniprogram-api-typings'],
    'package.json devDependencies["miniprogram-api-typings"]',
  );
}

describe.skipIf(!dataDirPresent)(`data/wx-api-index.json provenance${pendingNote}`, () => {
  it('commits the generated index once a data/ directory exists', () => {
    if (!indexFilePresent) {
      throw new Error(
        `data/wx-api-index.json is missing (expected at ${INDEX_FILE}); run npm run data:build to generate it`,
      );
    }
  });

  it.skipIf(!indexFilePresent)('records a table version and an ISO-8601 retrieval date', () => {
    const index = recordField(readJson(INDEX_FILE), 'index');
    stringField(index.dataVersion, 'dataVersion');

    const retrievedAt = stringField(index.retrievedAt, 'retrievedAt');
    expect(retrievedAt).toMatch(/^\d{4}-\d{2}-\d{2}(T|$)/);
    expect(Number.isNaN(Date.parse(retrievedAt))).toBe(false);
  });

  it.skipIf(!indexFilePresent)('records the exact typings package and MIT attribution it was generated from', () => {
    const index = recordField(readJson(INDEX_FILE), 'index');
    const source = recordField(index.source, 'source');

    expect(stringField(source.package, 'source.package')).toBe('miniprogram-api-typings');
    expect(stringField(source.version, 'source.version')).toBe(pinnedTypingsVersion());
    expect(stringField(source.license, 'source.license')).toBe('MIT');

    const urls = source.urls;
    expect(Array.isArray(urls)).toBe(true);
    expect(urls as unknown[]).not.toHaveLength(0);
    for (const url of urls as unknown[]) {
      expect(stringField(url, 'source.urls[]')).toMatch(/^https:\/\//);
    }
  });

  it.skipIf(!indexFilePresent)('records the annotated / plugin-only / unannotated tallies and a populated api map', () => {
    const index = recordField(readJson(INDEX_FILE), 'index');
    const coverage = recordField(index.coverage, 'coverage');

    for (const field of ['annotated', 'pluginOnly', 'unannotated']) {
      const tally = coverage[field];
      if (typeof tally !== 'number' || !Number.isInteger(tally) || tally < 0) {
        throw new Error(`coverage.${field} must be a non-negative integer, got ${JSON.stringify(tally)}`);
      }
    }

    const apis = recordField(index.apis, 'apis');
    expect(Object.keys(apis).length).toBeGreaterThan(0);
  });
});

function withFileTree(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'libgate-parse-'));
  try {
    for (const [relative, content] of Object.entries(files)) {
      const target = join(dir, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('diff parser behavior', () => {
  it('treats an added line beginning with ++ as hunk content, not a file header', () => {
    const header = [
      'diff --git a/pages/index.js b/pages/index.js',
      '--- a/pages/index.js',
      '+++ b/pages/index.js',
      '@@ -1,1 +1,3 @@',
      ' Page({});',
    ];
    const trigger = [...header, '+++ i;', '+wx.getFuzzyLocation({});'].join('\n');
    const scan = parseUnifiedDiff(trigger);

    expect(scan.files).toEqual(['pages/index.js']);
    expect(scan.addedLines).toBe(2);
    expect(scan.sites).toEqual([{ file: 'pages/index.js', line: 3, api: 'wx.getFuzzyLocation' }]);

    const control = parseUnifiedDiff([...header, '+i++;', '+wx.getFuzzyLocation({});'].join('\n'));
    expect(control.sites).toEqual([{ file: 'pages/index.js', line: 3, api: 'wx.getFuzzyLocation' }]);

    const result = checkDiff(trigger, FIXTURES);
    expect(result.exitCode).toBe(1);
    expect(result.violations).toBe(1);
    expect(result.findings[0]).toMatchObject({ rule: 'not-in-libVersion' });
  });

  it('masks regex literals before scanning the rest of the line', () => {
    const file = 'pages/a.js';
    const header = [`--- a/${file}`, `+++ b/${file}`, '@@ -0,0 +1,1 @@'];
    const scan = (source: string) => parseUnifiedDiff([...header, `+${source}`].join('\n'));
    const escapedSlashes = String.raw`if (!/^https?:\/\//.test(url)) wx.getFuzzyLocation({});`;
    const quoteClass = "if (/[\"']/.test(v)) wx.getFuzzyLocation({});";
    const plainRegex = 'if (/^https?/.test(url)) wx.getFuzzyLocation({});';

    for (const source of [escapedSlashes, quoteClass, plainRegex]) {
      expect(scan(source).sites).toEqual([{ file, line: 1, api: 'wx.getFuzzyLocation' }]);
    }
    expect(scan('const re = /wx.getLocation()/;').sites).toEqual([]);
    expect(scan('const re = "wx.getLocation()";').sites).toEqual([]);
    expect(scan('const x = a / b; wx.getFuzzyLocation({});').sites).toEqual([
      { file, line: 1, api: 'wx.getFuzzyLocation' },
    ]);

    const result = checkDiff([...header, `+${escapedSlashes}`].join('\n'), FIXTURES);
    expect(result.exitCode).toBe(1);
    expect(result.violations).toBe(1);
    expect(result.findings[0]?.rule).toBe('not-in-libVersion');
  });

  it('carries block-comment state across hunks in one file', () => {
    const scan = parseUnifiedDiff(
      [
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -1,2 +1,3 @@',
        ' /*',
        '+ * new comment line',
        '  * still inside',
        '@@ -8,2 +9,3 @@',
        '  * context',
        '+ * wx.getFuzzyLocation({}) example',
        '  * tail',
      ].join('\n'),
    );

    expect(scan.sites).toEqual([]);
  });

  it('seeds block-comment state from new-file content above the first hunk', () => {
    const fileLines = [
      '/*',
      ' * comment',
      ' * comment',
      ' * comment',
      ' * comment',
      ' * comment',
      ' * context',
      ' * example',
      ' * tail',
      ' */',
    ];
    withFileTree({ 'pages/a.js': fileLines.join('\n') }, (dir) => {
      const scan = parseUnifiedDiff(
        [
          '--- a/pages/a.js',
          '+++ b/pages/a.js',
          '@@ -7,2 +7,3 @@',
          '  * context',
          '+ * wx.getFuzzyLocation({}) example',
          '  * tail',
        ].join('\n'),
        dir,
      );

      expect(scan.sites).toEqual([]);
    });
  });

  it('seeds template-literal state from new-file content above the first hunk', () => {
    const fileLines = [
      'const hint = `',
      '  line 1',
      '  line 2',
      '  line 3',
      '  line 4',
      '  line 5',
      '  context',
      '  added wx text',
      '  tail',
      '`;',
    ];
    withFileTree({ 'pages/a.js': fileLines.join('\n') }, (dir) => {
      const scan = parseUnifiedDiff(
        [
          '--- a/pages/a.js',
          '+++ b/pages/a.js',
          '@@ -7,2 +7,3 @@',
          '   context',
          '+  wx.getFuzzyLocation({})',
          '   tail',
        ].join('\n'),
        dir,
      );

      expect(scan.sites).toEqual([]);
    });
  });

  it('keeps masking when the opener is a context line in the same hunk', () => {
    const scan = parseUnifiedDiff(
      [
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -1,2 +1,3 @@',
        ' /*',
        '+ * wx.getFuzzyLocation({}) example',
        ' */',
      ].join('\n'),
    );

    expect(scan.sites).toEqual([]);
  });
});

function captureIO(): {
  io: { stdout: (text: string) => void; stderr: (text: string) => void };
  stdout: () => string;
  stderr: () => string;
} {
  let out = '';
  let err = '';
  return {
    io: {
      stdout: (text) => {
        out += text;
      },
      stderr: (text) => {
        err += text;
      },
    },
    stdout: () => out,
    stderr: () => err,
  };
}

describe('checkDiff project-directory seeding (m7)', () => {
  const projectConfig = {
    'project.config.json': JSON.stringify({ libVersion: '2.19.4' }),
    'app.json': JSON.stringify({ requiredPrivateInfos: [] }),
  };

  it('masks the short-hunk block-comment trigger through checkDiff', () => {
    withFileTree(
      {
        ...projectConfig,
        'pages/a.js': [
          '/*',
          ' * comment',
          ' * comment',
          ' * comment',
          ' * comment',
          ' * comment',
          ' * context',
          ' * example',
          ' * tail',
          ' */',
        ].join('\n'),
      },
      (dir) => {
        const result = checkDiff(
          [
            '--- a/pages/a.js',
            '+++ b/pages/a.js',
            '@@ -7,2 +7,3 @@',
            '  * context',
            '+ * wx.getFuzzyLocation({}) example',
            '  * tail',
          ].join('\n'),
          dir,
        );

        expect(result.exitCode).toBe(0);
        expect(result.callSites).toBe(0);
        expect(result.findings).toEqual([]);
      },
    );
  });

  it('masks the short-hunk multi-line template trigger through checkDiff', () => {
    withFileTree(
      {
        ...projectConfig,
        'pages/t.js': [
          'const hint = `',
          '  line 1',
          '  line 2',
          '  line 3',
          '  line 4',
          '  line 5',
          '  context',
          '  added wx text',
          '  tail',
          '`;',
        ].join('\n'),
      },
      (dir) => {
        const result = checkDiff(
          [
            '--- a/pages/t.js',
            '+++ b/pages/t.js',
            '@@ -7,2 +7,3 @@',
            '   context',
            '+  wx.getFuzzyLocation({})',
            '   tail',
          ].join('\n'),
          dir,
        );

        expect(result.exitCode).toBe(0);
        expect(result.callSites).toBe(0);
        expect(result.findings).toEqual([]);
      },
    );
  });

  it('still reports a bare call seeded with code above the hunk', () => {
    withFileTree(
      {
        ...projectConfig,
        'pages/a.js': '/*\n * comment\n */\nconst a = 1;',
      },
      (dir) => {
        const result = checkDiff(
          [
            '--- a/pages/a.js',
            '+++ b/pages/a.js',
            '@@ -4,1 +4,2 @@',
            ' const a = 1;',
            '+wx.getFuzzyLocation({});',
          ].join('\n'),
          dir,
        );

        expect(result.exitCode).toBe(1);
        expect(result.findings[0]).toMatchObject({ rule: 'not-in-libVersion' });
      },
    );
  });
});

describe('libgate check CLI failure paths (m4)', () => {
  const missing = join(FIXTURES, 'missing.patch');

  it('emits one JSON failure document when --diff is unreadable or omitted', () => {
    const cases = [
      { diff: missing, project: FIXTURES, json: true },
      { project: FIXTURES, json: true },
    ];
    for (const options of cases) {
      const capture = captureIO();
      const code = runCheck(options, capture.io);
      expect(code).toBe(2);
      expect(capture.stderr()).toBe('');
      const report = JSON.parse(capture.stdout()) as Record<string, unknown>;
      expect(report).toMatchObject({
        exitCode: 2,
        violations: 0,
        advisories: 0,
        addedLines: 0,
        callSites: 0,
        findings: [],
      });
      expect(typeof report.error).toBe('string');
      expect((report.error as string).length).toBeGreaterThan(0);
      if ('diff' in options) {
        expect(report.error).toMatch(/cannot read .*missing\.patch/);
      } else {
        expect(report.error).toMatch(/--diff/);
      }
    }
  });

  it('keeps human-mode early failures on stderr with empty stdout', () => {
    const cases = [{ diff: missing, project: FIXTURES }, { project: FIXTURES }];
    for (const options of cases) {
      const capture = captureIO();
      const code = runCheck(options, capture.io);
      expect(code).toBe(2);
      expect(capture.stdout()).toBe('');
      expect(capture.stderr()).toMatch(/^error: /);
      if ('diff' in options) {
        expect(capture.stderr()).toContain('cannot read');
      } else {
        expect(capture.stderr()).toContain('--diff');
      }
    }
  });

  it('keeps readable-diff and unusable-project JSON rendering unchanged', () => {
    const readable = captureIO();
    const code = runCheck(
      { diff: join(FIXTURES, 'agent-diff.patch'), project: FIXTURES, json: true },
      readable.io,
    );
    expect(code).toBe(1);
    expect(readable.stderr()).toBe('');
    const report = JSON.parse(readable.stdout()) as Record<string, unknown>;
    expect(report).toMatchObject({ exitCode: 1, error: null, violations: 2, advisories: 1 });
    expect(Array.isArray(report.findings)).toBe(true);

    withFileTree({}, (dir) => {
      const broken = captureIO();
      const brokenCode = runCheck(
        { diff: join(FIXTURES, 'agent-diff.patch'), project: dir, json: true },
        broken.io,
      );
      expect(brokenCode).toBe(2);
      const brokenReport = JSON.parse(broken.stdout()) as Record<string, unknown>;
      expect(brokenReport).toMatchObject({ exitCode: 2, findings: [] });
      expect(brokenReport.error).toContain('no project.config.json');
    });
  });
});

describe('diff parser rejection of malformed input (m9)', () => {
  const truncatedAfterHeader = ['--- a/pages/a.js', '+++ b/pages/a.js', '@@ -1,3 +1,3 @@'].join(
    '\n',
  );
  const truncatedMidHunk = [truncatedAfterHeader, '+wx.getFuzzyLocation({});'].join('\n');

  it('rejects non-diff input and truncated hunks with a parse error', () => {
    expect(() => parseUnifiedDiff('# libgate\n\nnot a diff\n')).toThrow(DiffParseError);
    expect(() => parseUnifiedDiff('fatal: not a git repository\n')).toThrow(DiffParseError);
    expect(() => parseUnifiedDiff(truncatedAfterHeader)).toThrow(DiffParseError);
    expect(() => parseUnifiedDiff(truncatedMidHunk)).toThrow(DiffParseError);
  });

  it('maps parse errors to checkDiff exit 2 and CLI rendering', () => {
    const result = checkDiff(truncatedMidHunk, FIXTURES);
    expect(result.exitCode).toBe(2);
    expect(result.error).toBeTruthy();
    expect(result.findings).toEqual([]);

    withFileTree(
      {
        'README.md': '# libgate\n\nThis is documentation, not a diff.\n',
        'truncated.diff': truncatedMidHunk,
      },
      (dir) => {
        for (const name of ['README.md', 'truncated.diff']) {
          const capture = captureIO();
          const code = runCheck({ diff: join(dir, name), project: FIXTURES, json: true }, capture.io);
          expect(code).toBe(2);
          expect(capture.stderr()).toBe('');
          const report = JSON.parse(capture.stdout()) as Record<string, unknown>;
          expect(report.exitCode).toBe(2);
          expect(typeof report.error).toBe('string');
          expect((report.error as string).length).toBeGreaterThan(0);
          expect(report.findings).toEqual([]);
        }

        const human = captureIO();
        const humanCode = runCheck(
          { diff: join(dir, 'truncated.diff'), project: FIXTURES },
          human.io,
        );
        expect(humanCode).toBe(2);
        expect(human.stderr()).toBe('');
        expect(human.stdout()).toContain('error:');
        expect(human.stdout()).not.toContain('0 violations');
      },
    );
  });

  it('keeps empty, clean, and example diffs working', () => {
    expect(checkDiff('', FIXTURES).exitCode).toBe(0);

    const clean = checkDiff(
      [
        '--- a/pages/nearby/index.js',
        '+++ b/pages/nearby/index.js',
        '@@ -1,1 +1,2 @@',
        ' Page({});',
        '+wx.stopPullDownRefresh();',
      ].join('\n'),
      FIXTURES,
    );
    expect(clean.exitCode).toBe(0);

    const example = checkDiff(readFileSync(EXAMPLE_DIFF, 'utf8'), EXAMPLE_PROJECT);
    expect(example.exitCode).toBe(1);
    expect(example.violations).toBe(2);
  });
});

function withIndexRepo(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'libgate-index-repo-'));
  try {
    mkdirSync(join(dir, 'scripts'), { recursive: true });
    mkdirSync(join(dir, 'data'), { recursive: true });
    writeFileSync(join(dir, 'package.json'), readFileSync(PACKAGE_FILE));
    writeFileSync(join(dir, 'scripts', 'build-index.mjs'), readFileSync(INDEX_SCRIPT));
    symlinkSync(join(REPO_ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
    for (const [relative, content] of Object.entries(files)) {
      const target = join(dir, relative);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const INDEX_SCRIPT = join(REPO_ROOT, 'scripts', 'build-index.mjs');

function runBuildIndex(dir: string, args: string[] = []) {
  return spawnSync(process.execPath, [join(dir, 'scripts', 'build-index.mjs'), ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
}

describe('index build recovery and atomic write (m6)', () => {
  const validIndex = readFileSync(INDEX_FILE, 'utf8');

  it('rebuilds a valid index from a truncated or empty file', () => {
    for (const broken of [validIndex.slice(0, 40), '']) {
      withIndexRepo({ 'data/wx-api-index.json': broken }, (dir) => {
        const built = runBuildIndex(dir);
        expect(built.status).toBe(0);
        expect(built.stderr).not.toContain('SyntaxError');

        const rebuiltPath = join(dir, 'data', 'wx-api-index.json');
        const index = loadWxApiIndex(rebuiltPath);
        expect(index.source.version).toBe(pinnedTypingsVersion());
        expect(index.dataVersion).toBe((JSON.parse(validIndex) as { dataVersion: string }).dataVersion);

        const check = runBuildIndex(dir, ['--check']);
        expect(check.status).toBe(0);
        expect(check.stdout).toContain('data:check:');
      });
    }
  });

  it('keeps the valid committed index intact and stable on regeneration', () => {
    withIndexRepo({ 'data/wx-api-index.json': validIndex }, (dir) => {
      const built = runBuildIndex(dir);
      expect(built.status).toBe(0);
      expect(built.stdout).toContain('wrote data/wx-api-index.json');
      expect(readFileSync(join(dir, 'data', 'wx-api-index.json'), 'utf8')).toBe(validIndex);

      const check = runBuildIndex(dir, ['--check']);
      expect(check.status).toBe(0);
      expect(check.stdout).toContain('data:check:');
    });
  });

  it('leaves the previous index byte-identical when the write fails before rename', () => {
    withIndexRepo({ 'data/wx-api-index.json': validIndex }, (dir) => {
      const dataDir = join(dir, 'data');
      chmodSync(dataDir, 0o555);
      try {
        const result = runBuildIndex(dir);
        expect(result.status).not.toBe(0);
        expect(readFileSync(join(dataDir, 'wx-api-index.json'), 'utf8')).toBe(validIndex);
      } finally {
        chmodSync(dataDir, 0o755);
      }
    });
  });
});
