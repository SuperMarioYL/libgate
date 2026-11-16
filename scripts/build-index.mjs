#!/usr/bin/env node
/**
 * Regenerate data/wx-api-index.json from the pinned miniprogram-api-typings package.
 *
 * The typings package is a pinned devDependency, so this reads node_modules only —
 * generation never touches the network. Every member of `interface Wx` is classified
 * by the JSDoc it carries:
 *
 *   annotated    a top-level `需要基础库： x.y.z` line
 *   pluginOnly   only `在插件中使用：需要基础库 x`, no top-level minimum
 *   unannotated  neither line published, so the member cannot be version-gated
 *
 * The three tallies are measurements, not expectations: nothing in this script or in
 * the generated file fixes how many members exist.
 *
 * Usage:
 *   node scripts/build-index.mjs                    # write the index
 *   node scripts/build-index.mjs --check            # regenerate in memory, diff, write nothing
 *   node scripts/build-index.mjs --retrieved-at 2026-11-16
 *   node scripts/build-index.mjs --data-version 2026.11.2
 *
 * `retrievedAt` only moves when the typings package version changes (or the flag is
 * given), so `--check` is stable across days.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INDEX_PATH = join(ROOT, 'data', 'wx-api-index.json');
const INDEX_LABEL = 'data/wx-api-index.json';
const TYPINGS_PACKAGE = 'miniprogram-api-typings';
const TYPINGS_ENTRY = 'types/wx/lib.wx.api.d.ts';
const DEFAULT_DATA_VERSION = '2026.11.1';

/** Top-level availability line. Anchored at line start so the plugin-scoped line cannot match. */
const TOP_LEVEL_MIN = /^[ \t]*\*?[ \t]*需要基础库：[ \t]*`?(\d+\.\d+\.\d+)`?/m;
/** Plugin-only availability line: `在插件中使用：需要基础库 x.y.z`. */
const PLUGIN_MIN = /^[ \t]*\*?[ \t]*在插件中使用：需要基础库[ \t]*`?(\d+\.\d+\.\d+)`?/m;
/** Official doc page linked from the member's JSDoc summary. */
const DOC_URL = /\]\((https:\/\/developers\.weixin\.qq\.com\/[^)\s]+)\)/;

/**
 * The eight interfaces app.json requiredPrivateInfos can declare, with the information
 * each collects. Transcribed from the platform's privacy-interface mapping.
 */
const LOCATION_PRIVACY = {
  getFuzzyLocation: '你的位置信息',
  getLocation: '你的位置信息',
  onLocationChange: '你的位置信息',
  startLocationUpdate: '你的位置信息',
  startLocationUpdateBackground: '你的位置信息',
  chooseLocation: '你的位置信息',
  choosePoi: '你的位置信息',
  chooseAddress: '你的地址',
};

function fail(message) {
  console.error(`build-index: ${message}`);
  process.exit(1);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

function parseArgs(argv) {
  const options = { check: false, retrievedAt: undefined, dataVersion: undefined };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check') {
      options.check = true;
    } else if (arg === '--retrieved-at') {
      options.retrievedAt = argv[i + 1];
      i += 1;
    } else if (arg === '--data-version') {
      options.dataVersion = argv[i + 1];
      i += 1;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'usage: node scripts/build-index.mjs [--check] [--retrieved-at YYYY-MM-DD] [--data-version YYYY.M.N]',
          '',
          '  (no flags)              write data/wx-api-index.json from the pinned typings package',
          '  --check                 regenerate in memory and diff against the committed file',
          '  --retrieved-at <date>   set the provenance date instead of reusing the committed one',
          '  --data-version <value>  set the table revision instead of the script default',
        ].join('\n'),
      );
      process.exit(0);
    } else {
      fail(`unknown argument "${arg}" (see --help)`);
    }
  }
  return options;
}

function assertDate(value, flag) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    fail(`${flag} must be a YYYY-MM-DD date, got ${JSON.stringify(value)}`);
  }
  return value;
}

function assertDataVersion(value) {
  if (typeof value !== 'string' || !/^\d{4}\.\d{1,2}\.\d+$/.test(value)) {
    fail(`--data-version must look like YYYY.M.N, got ${JSON.stringify(value)}`);
  }
  return value;
}

function loadTypings() {
  const manifest = readJson(join(ROOT, 'package.json'));
  const pinned = manifest.devDependencies?.[TYPINGS_PACKAGE];
  if (typeof pinned !== 'string') {
    fail(`${TYPINGS_PACKAGE} is not a pinned devDependency in package.json`);
  }

  const packageDir = join(ROOT, 'node_modules', TYPINGS_PACKAGE);
  const packageFile = join(packageDir, 'package.json');
  if (!existsSync(packageFile)) {
    fail(
      `${TYPINGS_PACKAGE}@${pinned} is not installed; run npm install — generation reads the pinned package from node_modules`,
    );
  }
  const typings = readJson(packageFile);
  if (typings.version !== pinned) {
    fail(
      `installed ${TYPINGS_PACKAGE}@${typings.version} does not match the pinned ${pinned}; run npm install`,
    );
  }

  const entry = join(packageDir, TYPINGS_ENTRY);
  if (!existsSync(entry)) {
    fail(`${TYPINGS_PACKAGE}@${pinned} has no ${TYPINGS_ENTRY}`);
  }
  return { version: typings.version, license: typings.license, entry };
}

function isMiniprogramNamespaceMember(node) {
  const block = node.parent;
  if (!block || !ts.isModuleBlock(block)) {
    return false;
  }
  const declaration = block.parent;
  return (
    declaration !== undefined &&
    ts.isModuleDeclaration(declaration) &&
    ts.isIdentifier(declaration.name) &&
    declaration.name.text === 'WechatMiniprogram'
  );
}

function findWxInterface(sourceFile) {
  let found;
  const visit = (node) => {
    if (found) {
      return;
    }
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'Wx' && isMiniprogramNamespaceMember(node)) {
      found = node;
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

/**
 * Group the interface members by name (overloads share a name) and keep the first
 * availability annotation / doc link any of their JSDoc blocks publishes.
 */
function collectMembers(sourceFile, wxInterface) {
  const byName = new Map();
  for (const member of wxInterface.members) {
    if (!member.name) {
      continue;
    }
    const name = member.name.getText(sourceFile);
    const doc = sourceFile.text.slice(member.getFullStart(), member.getStart(sourceFile));
    const record = byName.get(name) ?? { min: null, pluginMin: null, docUrl: null };
    record.min ??= TOP_LEVEL_MIN.exec(doc)?.[1] ?? null;
    record.pluginMin ??= PLUGIN_MIN.exec(doc)?.[1] ?? null;
    record.docUrl ??= DOC_URL.exec(doc)?.[1] ?? null;
    byName.set(name, record);
  }
  return byName;
}

function buildIndex(typings, options) {
  const sourceText = readFileSync(typings.entry, 'utf8');
  const sourceFile = ts.createSourceFile(typings.entry, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const wxInterface = findWxInterface(sourceFile);
  if (!wxInterface) {
    fail(`no \`interface Wx\` in the WechatMiniprogram namespace of ${typings.entry}`);
  }

  const members = collectMembers(sourceFile, wxInterface);
  if (members.size === 0) {
    fail(`\`interface Wx\` in ${typings.entry} has no members`);
  }

  const apis = {};
  const coverage = { annotated: 0, pluginOnly: 0, unannotated: 0 };
  for (const name of [...members.keys()].sort()) {
    const member = members.get(name);
    if (member.min !== null) {
      coverage.annotated += 1;
    } else if (member.pluginMin !== null) {
      coverage.pluginOnly += 1;
    } else {
      coverage.unannotated += 1;
    }
    apis[name] = { min: member.min, pluginMin: member.pluginMin, docUrl: member.docUrl };
  }
  if (coverage.annotated === 0) {
    fail(`no \`需要基础库\` annotations found in ${typings.entry}; the JSDoc format changed`);
  }

  const privacy = {};
  for (const name of Object.keys(LOCATION_PRIVACY).sort()) {
    if (apis[name] === undefined) {
      fail(`privacy overlay names ${name}, which is not a member of \`interface Wx\``);
    }
    privacy[name] = { scope: 'location', collects: LOCATION_PRIVACY[name] };
  }

  const retrievedAt = resolveRetrievedAt(typings.version, options);
  const dataVersion = assertDataVersion(options.dataVersion ?? DEFAULT_DATA_VERSION);

  return {
    dataVersion,
    retrievedAt,
    source: {
      package: TYPINGS_PACKAGE,
      version: typings.version,
      license: typings.license,
      urls: [
        `https://www.npmjs.com/package/${TYPINGS_PACKAGE}/v/${typings.version}`,
        'https://github.com/wechat-miniprogram/api-typings',
      ],
    },
    coverage,
    apis,
    privacy,
  };
}

/**
 * Page the retrieval date only when the source actually changed. Keeping the existing
 * date for an unchanged package version makes `--check` a real drift check: rerunning
 * it tomorrow must not report a diff.
 */
function resolveRetrievedAt(typingsVersion, options) {
  if (options.retrievedAt !== undefined) {
    return assertDate(options.retrievedAt, '--retrieved-at');
  }
  if (existsSync(INDEX_PATH)) {
    const existing = readJson(INDEX_PATH);
    if (existing?.source?.version === typingsVersion && typeof existing.retrievedAt === 'string') {
      return assertDate(existing.retrievedAt, `${INDEX_LABEL} retrievedAt`);
    }
  }
  return new Date().toISOString().slice(0, 10);
}

function serialize(index) {
  return `${JSON.stringify(index, null, 2)}\n`;
}

function firstDifference(committed, generated) {
  const committedLines = committed.split('\n');
  const generatedLines = generated.split('\n');
  const lineCount = Math.max(committedLines.length, generatedLines.length);
  for (let i = 0; i < lineCount; i += 1) {
    if (committedLines[i] !== generatedLines[i]) {
      return {
        line: i + 1,
        committed: committedLines[i] ?? '(end of file)',
        generated: generatedLines[i] ?? '(end of file)',
      };
    }
  }
  return undefined;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const typings = loadTypings();
  const index = buildIndex(typings, options);
  const generated = serialize(index);
  const { annotated, pluginOnly, unannotated } = index.coverage;
  const memberCount = Object.keys(index.apis).length;
  const summary = `${memberCount} members — ${annotated} annotated, ${pluginOnly} plugin-only, ${unannotated} unannotated`;

  if (options.check) {
    if (!existsSync(INDEX_PATH)) {
      fail(`${INDEX_LABEL} is missing; run npm run data:build and commit the result`);
    }
    const committed = readFileSync(INDEX_PATH, 'utf8');
    if (committed === generated) {
      console.log(`data:check: ${INDEX_LABEL} matches ${TYPINGS_PACKAGE}@${typings.version} (${summary})`);
      return;
    }
    const difference = firstDifference(committed, generated);
    fail(
      `${INDEX_LABEL} is stale at line ${difference.line}\n` +
        `  committed: ${difference.committed}\n` +
        `  generated: ${difference.generated}\n` +
        'run npm run data:build and commit the result',
    );
  }

  mkdirSync(dirname(INDEX_PATH), { recursive: true });
  writeFileSync(INDEX_PATH, generated);
  console.log(
    `wrote ${INDEX_LABEL}: ${summary}; dataVersion ${index.dataVersion}, retrievedAt ${index.retrievedAt}, source ${TYPINGS_PACKAGE}@${typings.version}`,
  );
}

main();
