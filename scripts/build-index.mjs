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
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const INDEX_PATH = join(ROOT, 'data', 'wx-api-index.json');
const INDEX_LABEL = 'data/wx-api-index.json';
const TYPINGS_PACKAGE = 'miniprogram-api-typings';
const TYPINGS_ENTRY = 'types/wx/lib.wx.api.d.ts';
const DEFAULT_DATA_VERSION = '2026.11.1';

/**
 * Top-level availability line. Anchored at line start so the plugin-scoped line cannot
 * match, and accepts the opener line (`/** 需要基础库： ...`) as well as its own line.
 */
const TOP_LEVEL_MIN = /^[ \t]*(?:\/\*\*|\*)?[ \t]*需要基础库：[ \t]*`?(\d+\.\d+\.\d+)`?/m;
/** Plugin-only availability line: `在插件中使用：需要基础库 x.y.z`, including on the opener. */
const PLUGIN_MIN = /^[ \t]*(?:\/\*\*|\*)?[ \t]*在插件中使用：需要基础库[ \t]*`?(\d+\.\d+\.\d+)`?/m;
/** Every official doc page linked from the member's JSDoc summary. */
const DOC_LINK = /\]\((https:\/\/developers\.weixin\.qq\.com\/[^)\s]+)\)/g;

/**
 * Pick the wx API page out of the links a JSDoc block carries.
 *
 * Factories and task-returning calls summarize their title with a nested link:
 * `[[RequestTask](…/RequestTask.html) wx.request(Object object)](…/wx.request.html)`.
 * The outer link is the wx API page, so prefer a link whose path ends with
 * `/wx.<name>.html` and only fall back to the first link when none matches.
 */
function preferWxDocUrl(doc, name) {
  const links = [...doc.matchAll(DOC_LINK)].map((match) => match[1]);
  if (links.length === 0) {
    return null;
  }
  const expected = `/wx.${name}.html`;
  return links.find((url) => new URL(url).pathname.endsWith(expected)) ?? links[0];
}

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

/**
 * Console-declared privacy interfaces: the platform classifies them, but app.json cannot
 * declare them because the 《隐私保护指引》 lives in the MP console, so they can only be
 * advisories. Transcribed from the official 隐私接口 ↔ 处理的信息 table; `collects` is
 * the row's collected-information phrase with the leading verb dropped.
 *
 * `wx.authorize` is classified by its `scope` argument rather than by the member name,
 * so its rows live in AUTHORIZE_PRIVACY below.
 */
const CONSOLE_PRIVACY = {
  getUserInfo: '你的昵称、头像',
  getUserProfile: '你的昵称、头像',
  chooseInvoiceTitle: '你的发票信息',
  chooseInvoice: '你的发票信息',
  getWeRunData: '你的微信运动步数',
  chooseLicensePlate: '你的车牌号',
  chooseImage: '你选中的照片或视频信息',
  chooseMedia: '你选中的照片或视频信息',
  chooseVideo: '你选中的照片或视频信息',
  chooseMessageFile: '你选中的文件',
  startRecord: '你的麦克风',
  joinVoIPChat: '你的麦克风',
  createVKSession: '你的摄像头',
  openBluetoothAdapter: '你的蓝牙',
  createBLEPeripheralServer: '你的蓝牙',
  saveImageToPhotosAlbum: '你的相册（仅写入）',
  saveVideoToPhotosAlbum: '你的相册（仅写入）',
  addPhoneContact: '你的通讯录（仅写入）',
  addPhoneRepeatCalendar: '你的日历（仅写入）',
  addPhoneCalendar: '你的日历（仅写入）',
  startAccelerometer: '你的加速传感器',
  startCompass: '你的磁场传感器',
  startDeviceMotionListening: '你的方向传感器',
  startGyroscope: '你的陀螺仪传感器',
  setClipboardData: '你的剪切板',
  getClipboardData: '你的剪切板',
};

/**
 * `wx.authorize` rows of the same official mapping. The scope literal is part of the
 * call (`wx.authorize({ scope: 'scope.record' })`), so this overlay is keyed by scope.
 */
const AUTHORIZE_PRIVACY = {
  'scope.userLocation': '你的位置信息',
  'scope.userLocationBackground': '你的位置信息',
  'scope.userFuzzyLocation': '你的位置信息',
  'scope.werun': '你的微信运动步数',
  'scope.record': '你的麦克风',
  'scope.camera': '你的摄像头',
  'scope.bluetooth': '你的蓝牙',
  'scope.writePhotosAlbum': '你的相册（仅写入）',
  'scope.addPhoneContact': '你的通讯录（仅写入）',
  'scope.addPhoneCalendar': '你的日历（仅写入）',
};

const PRIVACY_MAPPING_URL =
  'https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/miniprogram-intro.html';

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
    record.docUrl ??= preferWxDocUrl(doc, name);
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
  for (const [scope, mapping] of [
    ['location', LOCATION_PRIVACY],
    ['console', CONSOLE_PRIVACY],
  ]) {
    for (const name of Object.keys(mapping)) {
      if (apis[name] === undefined) {
        fail(`privacy overlay names ${name}, which is not a member of \`interface Wx\``);
      }
      privacy[name] = { scope, collects: mapping[name] };
    }
  }
  const sortedPrivacy = Object.fromEntries(
    Object.keys(privacy)
      .sort()
      .map((name) => [name, privacy[name]]),
  );

  if (apis['authorize'] === undefined) {
    fail('the authorize scope overlay requires `authorize` to be a member of `interface Wx`');
  }
  const authorizeScopes = Object.fromEntries(
    Object.keys(AUTHORIZE_PRIVACY)
      .sort()
      .map((scope) => [scope, { collects: AUTHORIZE_PRIVACY[scope] }]),
  );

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
        PRIVACY_MAPPING_URL,
      ],
    },
    coverage,
    apis,
    privacy: sortedPrivacy,
    authorizeScopes,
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
    try {
      const existing = readJson(INDEX_PATH);
      if (
        existing?.source?.version === typingsVersion &&
        typeof existing.retrievedAt === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(existing.retrievedAt) &&
        !Number.isNaN(Date.parse(existing.retrievedAt))
      ) {
        return existing.retrievedAt;
      }
    } catch {
      // A truncated or otherwise unreadable committed index must not abort a rebuild:
      // fall through to a fresh date and let the atomic write replace the broken file.
    }
  }
  return new Date().toISOString().slice(0, 10);
}

/**
 * Write the serialized index to a sibling temporary file and rename it over the
 * committed path only once the full payload is on disk, so an interrupted or failed
 * write leaves the previous valid index byte-identical.
 */
function writeIndexAtomically(serialized) {
  mkdirSync(dirname(INDEX_PATH), { recursive: true });
  const tempPath = `${INDEX_PATH}.tmp-${process.pid}`;
  try {
    writeFileSync(tempPath, serialized);
    renameSync(tempPath, INDEX_PATH);
  } catch (error) {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // Keep the original failure; a leftover temp file is harmless next to the index.
    }
    throw error;
  }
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

  writeIndexAtomically(generated);
  console.log(
    `wrote ${INDEX_LABEL}: ${summary}; dataVersion ${index.dataVersion}, retrievedAt ${index.retrievedAt}, source ${TYPINGS_PACKAGE}@${typings.version}`,
  );
}

main();
