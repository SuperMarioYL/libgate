import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseUnifiedDiff } from '../src/diff/parse.js';
import { checkCallSites, countFindings } from '../src/check/rules.js';
import { checkDiff } from '../src/check/run.js';
import { renderHuman, renderJson } from '../src/report/render.js';
import { resolveProjectTarget, type ProjectTarget } from '../src/config/target.js';
import { loadWxApiIndex, type WxApiIndex } from '../src/wxdata/index.js';

const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url));
const PATCH = fileURLToPath(new URL('./fixtures/agent-diff.patch', import.meta.url));
const INDEX = loadWxApiIndex();
const TARGET = resolveProjectTarget(FIXTURES);

function site(api: string, line = 1) {
  return { file: 'pages/index.js', line, api };
}

function targetWith(patch: Partial<ProjectTarget>): ProjectTarget {
  return { ...TARGET, ...patch };
}

function syntheticIndex(apis: WxApiIndex['apis'], privacy: WxApiIndex['privacy'] = {}): WxApiIndex {
  return { ...INDEX, apis, privacy };
}

function diff(lines: string[]): string {
  return lines.join('\n');
}

function withProjectDir(files: { public?: unknown; app?: unknown }, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'libgate-check-'));
  try {
    if (files.public !== undefined) {
      writeFileSync(join(dir, 'project.config.json'), JSON.stringify(files.public));
    }
    if (files.app !== undefined) {
      writeFileSync(join(dir, 'app.json'), JSON.stringify(files.app));
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('unified diff parsing', () => {
  it('numbers added lines in the new file and ignores deleted ones', () => {
    const scan = parseUnifiedDiff(
      diff([
        'diff --git a/pages/a.js b/pages/a.js',
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -10,3 +10,3 @@',
        ' const kept = 1;',
        '-wx.chooseAddress({});',
        '+wx.getFuzzyLocation({});',
        ' const alsoKept = 2;',
      ]),
    );

    expect(scan.sites).toEqual([{ file: 'pages/a.js', line: 11, api: 'wx.getFuzzyLocation' }]);
    expect(scan.addedLines).toBe(1);
    expect(scan.files).toEqual(['pages/a.js']);
  });

  it('counts from 1 in a newly added file', () => {
    const scan = parseUnifiedDiff(
      diff([
        'diff --git a/pages/address/index.js b/pages/address/index.js',
        'new file mode 100644',
        '--- /dev/null',
        '+++ b/pages/address/index.js',
        '@@ -0,0 +1,3 @@',
        '+// address page',
        '+wx.chooseAddress({});',
        '+wx.setClipboardData({ data: "" });',
      ]),
    );

    expect(scan.sites).toEqual([
      { file: 'pages/address/index.js', line: 2, api: 'wx.chooseAddress' },
      { file: 'pages/address/index.js', line: 3, api: 'wx.setClipboardData' },
    ]);
  });

  it('finds several calls on one line without matching property access', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.ts',
        '+++ b/pages/a.ts',
        '@@ -0,0 +1,1 @@',
        '+const w = wx.getLocation({}); app.wx.navigateTo({}); mywx.login();',
      ]),
    );

    expect(scan.sites).toEqual([{ file: 'pages/a.ts', line: 1, api: 'wx.getLocation' }]);
  });

  it('ignores comments, strings, and template literals', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,7 @@',
        '+// wx.getFuzzyLocation({});',
        '+const message = "wx.chooseAddress({})";',
        '+/* hidden for now',
        '+wx.getStorageInfo();',
        '+*/',
        '+const label = `wx.${scope}`;',
        '+wx.getLocation({});',
      ]),
    );

    expect(scan.sites).toEqual([{ file: 'pages/a.js', line: 7, api: 'wx.getLocation' }]);
  });

  it('reads a call inside a template interpolation but not the literal text around it', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,2 @@',
        '+const message = `location: ${wx.getFuzzyLocation({})}`;',
        '+const plain = `wx.getFuzzyLocation({})`;',
      ]),
    );

    expect(scan.sites).toEqual([{ file: 'pages/a.js', line: 1, api: 'wx.getFuzzyLocation' }]);
  });

  it('keeps a multi-line template literal masked across lines', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,5 @@',
        '+const hint = `',
        '+  call wx.getFuzzyLocation({}) here',
        '+  and wx.chooseAddress({}) too',
        '+`;',
        '+wx.getLocation({});',
      ]),
    );

    expect(scan.sites).toEqual([{ file: 'pages/a.js', line: 5, api: 'wx.getLocation' }]);
  });

  it('carries the literal authorize scope into the call site', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,2 @@',
        "+wx.authorize({ scope: 'scope.writePhotosAlbum' });",
        '+wx.navigateTo({ url: "/pages/next/index" });',
      ]),
    );

    expect(scan.sites).toEqual([
      { file: 'pages/a.js', line: 1, api: 'wx.authorize', scope: 'scope.writePhotosAlbum' },
      { file: 'pages/a.js', line: 2, api: 'wx.navigateTo' },
    ]);
  });

  it('finds the authorize scope after other properties', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,4 @@',
        "+wx.authorize({ success() {}, scope: 'scope.userLocation' });",
        "+wx.authorize({ fail: (err) => console.warn(err), scope: \"scope.camera\" });",
        "+wx.authorize({ scope: `scope.record` });",
        "+wx.authorize({ scope: 'scope.mic' /* the recorder */, success() {} });",
      ]),
    );

    expect(scan.sites).toEqual([
      { file: 'pages/a.js', line: 1, api: 'wx.authorize', scope: 'scope.userLocation' },
      { file: 'pages/a.js', line: 2, api: 'wx.authorize', scope: 'scope.camera' },
      { file: 'pages/a.js', line: 3, api: 'wx.authorize', scope: 'scope.record' },
      { file: 'pages/a.js', line: 4, api: 'wx.authorize', scope: 'scope.mic' },
    ]);
  });

  it('leaves the scope absent when the value or key is not a literal', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,5 @@',
        '+wx.authorize({ scope: requestedScope });',
        '+wx.authorize({ scope: `scope.${kind}` });',
        '+wx.authorize({ options: { scope: "scope.userLocation" } });',
        '+wx.authorize({ "scope": "scope.userLocation" });',
        '+wx.authorize({ scope: "scope." + kind });',
      ]),
    );

    expect(scan.sites).toEqual([
      { file: 'pages/a.js', line: 1, api: 'wx.authorize' },
      { file: 'pages/a.js', line: 2, api: 'wx.authorize' },
      { file: 'pages/a.js', line: 3, api: 'wx.authorize' },
      { file: 'pages/a.js', line: 4, api: 'wx.authorize' },
      { file: 'pages/a.js', line: 5, api: 'wx.authorize' },
    ]);
  });

  it('dequotes a C-quoted path from real git output and scans the file', () => {
    const quoted = '"b/pages/\\344\\270\\255\\346\\226\\207.js"';
    const scan = parseUnifiedDiff(
      diff([
        `diff --git "a/pages/\\344\\270\\255\\346\\226\\207.js" ${quoted}`,
        'index 1111111..2222222 100644',
        '--- "a/pages/\\344\\270\\255\\346\\226\\207.js"',
        `+++ ${quoted}`,
        '@@ -1,1 +1,2 @@',
        ' Page({});',
        '+wx.getFuzzyLocation({});',
      ]),
    );

    expect(scan.files).toEqual(['pages/中文.js']);
    expect(scan.sites).toEqual([{ file: 'pages/中文.js', line: 2, api: 'wx.getFuzzyLocation' }]);
  });

  it('only inspects .js and .ts files', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.wxml',
        '+++ b/pages/a.wxml',
        '@@ -1,1 +1,2 @@',
        ' <view />',
        '+<view wx:if="{{ready}}">wx.getFuzzyLocation()</view>',
        '--- a/pages/b.js',
        '+++ b/pages/b.js',
        '@@ -1,1 +1,2 @@',
        ' Page({});',
        '+wx.getFuzzyLocation({});',
      ]),
    );

    expect(scan.files).toEqual(['pages/b.js']);
    expect(scan.addedLines).toBe(1);
    expect(scan.sites).toEqual([{ file: 'pages/b.js', line: 2, api: 'wx.getFuzzyLocation' }]);
  });

  it('keeps advancing through consecutive hunks of one file', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -1,2 +1,3 @@',
        ' one',
        '+wx.getLocation({});',
        ' two',
        '@@ -20,2 +21,3 @@',
        ' twenty',
        '+wx.chooseAddress({});',
        ' twentyone',
      ]),
    );

    expect(scan.sites).toEqual([
      { file: 'pages/a.js', line: 2, api: 'wx.getLocation' },
      { file: 'pages/a.js', line: 22, api: 'wx.chooseAddress' },
    ]);
  });

  it('reads an empty diff as nothing to check', () => {
    expect(parseUnifiedDiff('')).toEqual({ sites: [], addedLines: 0, files: [] });
  });
});

describe('call-site rules', () => {
  it('reports a call whose base-library minimum exceeds the pin', () => {
    const findings = checkCallSites([site('wx.getFuzzyLocation', 18)], TARGET, INDEX);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      site: { file: 'pages/index.js', line: 18, api: 'wx.getFuzzyLocation' },
      rule: 'not-in-libVersion',
      severity: 'violation',
      detail: 'needs 2.25.0, project pins 2.19.4',
      docUrl: INDEX.apis['getFuzzyLocation']?.docUrl,
    });
  });

  it('accepts the same call once the pin reaches the requirement', () => {
    const target = targetWith({ libVersion: '2.25.0', requiredPrivateInfos: ['getFuzzyLocation'] });
    expect(checkCallSites([site('wx.getFuzzyLocation')], target, INDEX)).toEqual([]);
  });

  it('reports only the privacy gap once the call is version-safe', () => {
    const findings = checkCallSites(
      [site('wx.getFuzzyLocation')],
      targetWith({ libVersion: '2.25.0' }),
      INDEX,
    );

    expect(findings[0]).toMatchObject({ rule: 'privacy-undeclared', severity: 'violation' });
  });

  it('compares every x.y.z component numerically', () => {
    const index = syntheticIndex({
      beforeEachHook: { min: '2.19.10', pluginMin: null, docUrl: null },
    });
    const api = 'wx.beforeEachHook';

    expect(checkCallSites([site(api)], targetWith({ libVersion: '2.19.9' }), index)).toHaveLength(1);
    expect(checkCallSites([site(api)], targetWith({ libVersion: '2.19.10' }), index)).toEqual([]);
    // Lexically "2.9.0" > "2.19.4"; numerically it is older.
    const older = syntheticIndex({ beforeHook: { min: '2.9.0', pluginMin: null, docUrl: null } });
    expect(checkCallSites([site('wx.beforeHook')], targetWith({ libVersion: '2.19.4' }), older)).toEqual([]);
  });

  it('treats a location interface missing from app.json as a violation', () => {
    const findings = checkCallSites([site('wx.chooseAddress', 19)], TARGET, INDEX);

    expect(findings[0]).toMatchObject({
      rule: 'privacy-undeclared',
      severity: 'violation',
      detail: 'add "chooseAddress" to app.json requiredPrivateInfos',
    });
  });

  it('accepts a location interface app.json declares', () => {
    const target = targetWith({ requiredPrivateInfos: ['chooseAddress'] });
    expect(checkCallSites([site('wx.chooseAddress')], target, INDEX)).toEqual([]);
  });

  it('reports another privacy-classified interface as an advisory with its collected information', () => {
    const findings = checkCallSites([site('wx.getClipboardData', 22)], TARGET, INDEX);

    expect(findings[0]).toMatchObject({
      rule: 'privacy-undeclared',
      severity: 'advisory',
    });
    expect(findings[0]?.detail).toContain('你的剪切板');
  });

  it('reports authorize scopes as advisories carrying what the scope collects', () => {
    const findings = checkCallSites(
      [
        site('wx.authorize', 4),
        { ...site('wx.authorize', 5), scope: 'scope.userLocation' },
        { ...site('wx.authorize', 6), scope: 'scope.writePhotosAlbum' },
      ],
      TARGET,
      INDEX,
    );

    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      site: { line: 5, api: 'wx.authorize', scope: 'scope.userLocation' },
      rule: 'privacy-undeclared',
      severity: 'advisory',
    });
    expect(findings[0]?.detail).toContain('你的位置信息');
    expect(findings[1]).toMatchObject({
      site: { line: 6, api: 'wx.authorize', scope: 'scope.writePhotosAlbum' },
      rule: 'privacy-undeclared',
      severity: 'advisory',
    });
    expect(findings[1]?.detail).toContain('你的相册（仅写入）');
  });

  it('advises on a parsed authorize scope that follows other properties', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,2 @@',
        "+wx.authorize({scope:'scope.userLocation'});",
        "+wx.authorize({ success(){}, scope:'scope.userLocation' });",
      ]),
    );
    const findings = checkCallSites(scan.sites, TARGET, INDEX);

    expect(findings).toHaveLength(2);
    for (const finding of findings) {
      expect(finding).toMatchObject({
        rule: 'privacy-undeclared',
        severity: 'advisory',
        site: { api: 'wx.authorize', scope: 'scope.userLocation' },
      });
      expect(finding.detail).toContain('你的位置信息');
    }
  });

  it('multi-line authorize options object is not yet classified', () => {
    const scan = parseUnifiedDiff(
      diff([
        '--- a/pages/a.js',
        '+++ b/pages/a.js',
        '@@ -0,0 +1,5 @@',
        "+wx.authorize({ scope: 'scope.userLocation' });",
        '+wx.authorize({',
        '+  success() {},',
        "+  scope: 'scope.userLocation',",
        '+});',
      ]),
    );

    // The single-line call carries its scope; the multi-line one is still enumerated
    // as a call site, but its options object is not read across lines.
    expect(scan.sites).toEqual([
      { file: 'pages/a.js', line: 1, api: 'wx.authorize', scope: 'scope.userLocation' },
      { file: 'pages/a.js', line: 2, api: 'wx.authorize' },
    ]);

    const findings = checkCallSites(scan.sites, TARGET, INDEX);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      rule: 'privacy-undeclared',
      severity: 'advisory',
      site: { line: 1, api: 'wx.authorize', scope: 'scope.userLocation' },
    });
    expect(findings[0]?.detail).toContain('你的位置信息');
    // Nothing is reported for the multi-line call at line 2.
    expect(findings.some((finding) => finding.site.line === 2)).toBe(false);
  });

  it('never reports one call site twice, and gives the version gate precedence', () => {
    const findings = checkCallSites([site('wx.getFuzzyLocation')], TARGET, INDEX);

    expect(findings).toHaveLength(1);
    expect(findings[0]?.rule).toBe('not-in-libVersion');
  });

  it('keeps an API the table does not know as an advisory', () => {
    const findings = checkCallSites([site('wx.openGalaxy')], TARGET, INDEX);

    expect(findings[0]).toMatchObject({ rule: 'unknown-to-table', severity: 'advisory' });
    expect(findings[0]?.detail).toContain(INDEX.dataVersion);
  });

  it('keeps a member with no published minimum as an advisory', () => {
    const findings = checkCallSites([site('wx.clearStorage')], TARGET, INDEX);

    expect(findings[0]).toMatchObject({ rule: 'unknown-version', severity: 'advisory' });
    expect(findings[0]?.detail).toContain('no published min-version annotation');
  });

  it('reports an unannotated location key as a declaration violation, not unknown-version', () => {
    const findings = checkCallSites([site('wx.choosePoi')], TARGET, INDEX);

    expect(findings[0]).toMatchObject({
      rule: 'privacy-undeclared',
      severity: 'violation',
      detail: 'add "choosePoi" to app.json requiredPrivateInfos',
    });
  });

  it('lets a version violation preempt the console advisory', () => {
    const findings = checkCallSites([site('wx.chooseMedia')], targetWith({ libVersion: '2.9.0' }), INDEX);

    expect(findings[0]).toMatchObject({
      rule: 'not-in-libVersion',
      severity: 'violation',
      detail: 'needs 2.10.0, project pins 2.9.0',
    });
  });

  it('cannot verify a plugin-scoped minimum above the pin, but accepts it below', () => {
    const above = checkCallSites([site('wx.getBatteryInfo')], targetWith({ libVersion: '2.10.0' }), INDEX);
    expect(above[0]).toMatchObject({ rule: 'unknown-version', severity: 'advisory' });
    expect(above[0]?.detail).toContain('plugin-scoped');

    expect(checkCallSites([site('wx.getBatteryInfo')], TARGET, INDEX)).toEqual([]);
  });

  it('counts findings by severity', () => {
    const findings = checkCallSites(
      [site('wx.getFuzzyLocation'), site('wx.chooseAddress'), site('wx.getClipboardData')],
      TARGET,
      INDEX,
    );

    expect(countFindings(findings)).toEqual({ violations: 2, advisories: 1 });
  });
});

describe('libgate check', () => {
  const patch = readFileSync(PATCH, 'utf8');

  it('reports the planted violations with new-file line numbers and exits 1', () => {
    const result = checkDiff(patch, FIXTURES);

    expect(result.exitCode).toBe(1);
    expect(result.target?.libVersion).toBe('2.19.4');
    expect(result.dataVersion).toBe(INDEX.dataVersion);
    expect(result.callSites).toBe(3);
    expect(result.addedLines).toBe(33);
    expect(result.violations).toBe(2);
    expect(result.advisories).toBe(1);

    expect(
      result.findings.map((finding) => ({
        file: finding.site.file,
        line: finding.site.line,
        api: finding.site.api,
        rule: finding.rule,
        severity: finding.severity,
      })),
    ).toEqual([
      {
        file: 'pages/address/index.js',
        line: 19,
        api: 'wx.chooseAddress',
        rule: 'privacy-undeclared',
        severity: 'violation',
      },
      {
        file: 'pages/address/index.js',
        line: 22,
        api: 'wx.setClipboardData',
        rule: 'privacy-undeclared',
        severity: 'advisory',
      },
      {
        file: 'pages/nearby/index.js',
        line: 18,
        api: 'wx.getFuzzyLocation',
        rule: 'not-in-libVersion',
        severity: 'violation',
      },
    ]);
  });

  it('exits 0 on a diff that stays inside the pin', () => {
    const clean = diff([
      '--- a/pages/nearby/index.js',
      '+++ b/pages/nearby/index.js',
      '@@ -1,2 +1,4 @@',
      ' Page({});',
      ' // wx.getFuzzyLocation() stays out of this diff',
      '+wx.stopPullDownRefresh();',
      '+wx.navigateTo({ url: "/pages/shop/index?id=1" });',
    ]);
    const result = checkDiff(clean, FIXTURES);

    expect(result.exitCode).toBe(0);
    expect(result.findings).toEqual([]);
    expect(result.violations).toBe(0);
    expect(result.callSites).toBe(2);
  });

  it('exits 2 when the project does not pin a concrete 基础库', () => {
    withProjectDir({ public: { libVersion: 'latest' }, app: { requiredPrivateInfos: [] } }, (dir) => {
      const result = checkDiff(patch, dir);
      expect(result.exitCode).toBe(2);
      expect(result.error).toContain('symbolic');
      expect(result.findings).toEqual([]);
    });
  });

  it('exits 2 when there is no project to check', () => {
    withProjectDir({}, (dir) => {
      const result = checkDiff(patch, dir);
      expect(result.exitCode).toBe(2);
      expect(result.error).toContain('no project.config.json');
    });
  });
});

describe('report rendering', () => {
  const result = checkDiff(readFileSync(PATCH, 'utf8'), FIXTURES);

  it('prints a grouped table with the file, line, rule, and fix', () => {
    const text = renderHuman(result);

    expect(text).toContain('pages/address/index.js');
    expect(text).toContain('pages/nearby/index.js');
    expect(text).toMatch(/19\s+wx\.chooseAddress\s+privacy-undeclared\s+add "chooseAddress"/);
    expect(text).toMatch(/18\s+wx\.getFuzzyLocation\s+not-in-libVersion\s+needs 2\.25\.0, project pins 2\.19\.4/);
    expect(text).toContain('2 violations');
    expect(text).toContain('1 advisory');
    expect(text).toContain('33 added lines');
    expect(text).toContain(`wx index ${INDEX.dataVersion}`);
    expect(text).toContain('libVersion 2.19.4');
  });

  it('prints the zero-violation summary for a clean run', () => {
    const clean = checkDiff('', FIXTURES);
    expect(renderHuman(clean)).toContain('0 violations');
  });

  it('emits the documented JSON shape', () => {
    const report = JSON.parse(renderJson(result)) as Record<string, unknown>;

    expect(Object.keys(report)).toEqual([
      'exitCode',
      'error',
      'libVersion',
      'libVersionSource',
      'dataVersion',
      'addedLines',
      'callSites',
      'violations',
      'advisories',
      'findings',
    ]);
    expect(report).toMatchObject({
      exitCode: 1,
      error: null,
      libVersion: '2.19.4',
      libVersionSource: 'project.config.json',
      dataVersion: INDEX.dataVersion,
      addedLines: 33,
      callSites: 3,
      violations: 2,
      advisories: 1,
    });
    expect(report.findings).toHaveLength(3);
  });

  it('renders a config error as a message and as JSON with exit code 2', () => {
    withProjectDir({}, (dir) => {
      const failed = checkDiff('', dir);

      expect(renderHuman(failed)).toContain('error:');
      expect(JSON.parse(renderJson(failed))).toMatchObject({ exitCode: 2, findings: [] });
    });
  });
});
