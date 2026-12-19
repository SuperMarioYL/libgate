import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkDiff } from '../src/check/run.js';
import { parseUnifiedDiff } from '../src/diff/parse.js';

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
    const header = [`--- a/${file}`, `+++ b/${file}`, '@@ -1,1 +1,1 @@'];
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
