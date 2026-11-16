import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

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
