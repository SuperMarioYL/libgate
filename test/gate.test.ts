import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { doctorReport } from '../src/doctor.js';
import {
  WxApiIndexError,
  compareLibVersions,
  isTableStale,
  loadWxApiIndex,
  tableAgeInDays,
} from '../src/wxdata/index.js';

const FIXTURES = fileURLToPath(new URL('./fixtures', import.meta.url));
const PACKAGE_FILE = fileURLToPath(new URL('../package.json', import.meta.url));
const INDEX_FILE = fileURLToPath(new URL('../data/wx-api-index.json', import.meta.url));
const ROOT = fileURLToPath(new URL('..', import.meta.url));

interface MutableIndex {
  apis: Record<string, unknown>;
  privacy: Record<string, unknown>;
  coverage: { annotated: number; pluginOnly: number; unannotated: number };
}

function withCorruptedIndex(mutate: (index: MutableIndex) => void, run: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'libgate-index-'));
  try {
    const index = JSON.parse(readFileSync(INDEX_FILE, 'utf8')) as MutableIndex;
    mutate(index);
    const path = join(dir, 'corrupted.json');
    writeFileSync(path, JSON.stringify(index));
    run(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The eight interfaces app.json requiredPrivateInfos can declare. */
const REQUIRED_PRIVATE_INFOS = [
  'chooseAddress',
  'chooseLocation',
  'choosePoi',
  'getFuzzyLocation',
  'getLocation',
  'onLocationChange',
  'startLocationUpdate',
  'startLocationUpdateBackground',
];

/**
 * Every `wx.*` member named in the official 隐私接口 ↔ 处理的信息 table. `wx.authorize`
 * appears only as scope-qualified rows, so it is covered by `authorizeScopes` instead
 * of `privacy`. Components (`<camera>`, `RecorderManager.start`, …) are not wx members
 * and are out of scope for a call check.
 */
const OFFICIAL_PRIVACY_MEMBERS = [
  'addPhoneCalendar',
  'addPhoneContact',
  'addPhoneRepeatCalendar',
  'authorize',
  'chooseAddress',
  'chooseImage',
  'chooseInvoice',
  'chooseInvoiceTitle',
  'chooseLicensePlate',
  'chooseLocation',
  'chooseMedia',
  'chooseMessageFile',
  'choosePoi',
  'chooseVideo',
  'createBLEPeripheralServer',
  'createVKSession',
  'getClipboardData',
  'getFuzzyLocation',
  'getLocation',
  'getUserInfo',
  'getUserProfile',
  'getWeRunData',
  'joinVoIPChat',
  'openBluetoothAdapter',
  'saveImageToPhotosAlbum',
  'saveVideoToPhotosAlbum',
  'setClipboardData',
  'startAccelerometer',
  'startCompass',
  'startDeviceMotionListening',
  'startGyroscope',
  'startLocationUpdate',
  'startLocationUpdateBackground',
  'startRecord',
];

/** The ten `wx.authorize` scopes in the official mapping, sorted. */
const OFFICIAL_AUTHORIZE_SCOPES = [
  'scope.addPhoneCalendar',
  'scope.addPhoneContact',
  'scope.bluetooth',
  'scope.camera',
  'scope.record',
  'scope.userFuzzyLocation',
  'scope.userLocation',
  'scope.userLocationBackground',
  'scope.werun',
  'scope.writePhotosAlbum',
];

function withProjectDir(
  files: { public?: unknown; private?: unknown; app?: unknown },
  run: (dir: string) => void,
): void {
  const dir = mkdtempSync(join(tmpdir(), 'libgate-doctor-'));
  try {
    if (files.public !== undefined) {
      writeFileSync(join(dir, 'project.config.json'), JSON.stringify(files.public));
    }
    if (files.private !== undefined) {
      writeFileSync(join(dir, 'project.private.config.json'), JSON.stringify(files.private));
    }
    if (files.app !== undefined) {
      writeFileSync(join(dir, 'app.json'), JSON.stringify(files.app));
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function pinnedTypingsVersion(): string {
  const manifest = JSON.parse(readFileSync(PACKAGE_FILE, 'utf8')) as {
    devDependencies: Record<string, string>;
  };
  return manifest.devDependencies['miniprogram-api-typings'] as string;
}

describe('data/wx-api-index.json', () => {
  const index = loadWxApiIndex();

  it('identifies the pinned typings package it was generated from', () => {
    expect(index.source.package).toBe('miniprogram-api-typings');
    expect(index.source.version).toBe(pinnedTypingsVersion());
    expect(index.source.license).toBe('MIT');
    expect(index.dataVersion).toMatch(/^\d{4}\.\d{1,2}\.\d+$/);
    expect(index.retrievedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('reports coverage tallies that match the api records', () => {
    const measured = { annotated: 0, pluginOnly: 0, unannotated: 0 };
    for (const api of Object.values(index.apis)) {
      if (api.min !== null) {
        measured.annotated += 1;
      } else if (api.pluginMin !== null) {
        measured.pluginOnly += 1;
      } else {
        measured.unannotated += 1;
      }
    }
    expect(index.coverage).toEqual(measured);
    expect(measured.annotated + measured.pluginOnly + measured.unannotated).toBe(
      Object.keys(index.apis).length,
    );
    expect(measured.annotated).toBeGreaterThan(0);
  });

  it('looks up the versions the plan verified against the typings JSDoc', () => {
    expect(index.apis['getFuzzyLocation']?.min).toBe('2.25.0');
    expect(index.apis['chooseAddress']).toMatchObject({ min: '1.1.0', pluginMin: '2.16.1' });
    expect(index.apis['requirePrivacyAuthorize']?.min).toBe('2.32.3');
  });

  it('leaves members without a published annotation unversioned instead of inventing one', () => {
    for (const name of ['choosePoi', 'clearStorage', 'closeSocket', 'checkSession', 'getStorageInfo']) {
      expect(index.apis[name]?.min).toBeNull();
    }
  });

  it('reads an annotation that shares the JSDoc opener line', () => {
    expect(index.apis['router']?.min).toBe('2.29.2');
    expect(index.apis['worklet']?.min).toBe('2.29.2');
  });

  it('links the wx API page rather than the returned object page', () => {
    expect(index.apis['request']?.docUrl).toMatch(/\/wx\.request\.html$/);
    expect(index.apis['createCanvasContext']?.docUrl).toMatch(/\/wx\.createCanvasContext\.html$/);
    expect(index.apis['getRecorderManager']?.docUrl).toMatch(/\/wx\.getRecorderManager\.html$/);
  });

  it('maps every requiredPrivateInfos interface to the information it collects', () => {
    const declared = Object.entries(index.privacy)
      .filter(([, declaration]) => declaration.scope === 'location')
      .map(([name]) => name)
      .sort();
    expect(declared).toEqual(REQUIRED_PRIVATE_INFOS);
    expect(index.privacy['chooseAddress']).toEqual({ scope: 'location', collects: '你的地址' });
    expect(index.privacy['getFuzzyLocation']).toEqual({
      scope: 'location',
      collects: '你的位置信息',
    });
  });

  it('transcribes the console-declared privacy interfaces with what they collect', () => {
    expect(index.privacy['chooseMedia']).toEqual({
      scope: 'console',
      collects: '你选中的照片或视频信息',
    });
    expect(index.privacy['getClipboardData']).toEqual({
      scope: 'console',
      collects: '你的剪切板',
    });
    expect(index.privacy['getWeRunData']).toEqual({
      scope: 'console',
      collects: '你的微信运动步数',
    });
  });

  it('gives every wx.* member named in the official mapping an overlay entry', () => {
    for (const name of OFFICIAL_PRIVACY_MEMBERS) {
      const covered =
        index.privacy[name] !== undefined ||
        (name === 'authorize' && Object.keys(index.authorizeScopes).length > 0);
      expect(covered, `${name} is missing from the privacy overlay`).toBe(true);
    }
  });

  it('classifies every authorize scope with the information it collects', () => {
    expect(Object.keys(index.authorizeScopes).sort()).toEqual(OFFICIAL_AUTHORIZE_SCOPES);
    expect(index.authorizeScopes['scope.userLocation']).toEqual({ collects: '你的位置信息' });
    expect(index.authorizeScopes['scope.writePhotosAlbum']).toEqual({
      collects: '你的相册（仅写入）',
    });
  });

  it('rejects an index that does not match its contract', () => {
    const dir = mkdtempSync(join(tmpdir(), 'libgate-index-'));
    try {
      const path = join(dir, 'broken.json');
      writeFileSync(path, JSON.stringify({ dataVersion: '', retrievedAt: '2026-11-16' }));
      expect(() => loadWxApiIndex(path)).toThrow(WxApiIndexError);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects an index whose coverage tallies disagree with the api records', () => {
    withCorruptedIndex(
      (index) => {
        delete index.apis['getFuzzyLocation'];
      },
      (path) => {
        expect(() => loadWxApiIndex(path)).toThrow(WxApiIndexError);
        expect(() => loadWxApiIndex(path)).toThrow(/coverage does not match apis/);
      },
    );
  });

  it('rejects an index with an empty apis map', () => {
    withCorruptedIndex(
      (index) => {
        index.apis = {};
      },
      (path) => {
        expect(() => loadWxApiIndex(path)).toThrow(WxApiIndexError);
        expect(() => loadWxApiIndex(path)).toThrow(/apis must not be empty/);
      },
    );
  });

  it('rejects an index with an empty privacy map', () => {
    withCorruptedIndex(
      (index) => {
        index.privacy = {};
      },
      (path) => {
        expect(() => loadWxApiIndex(path)).toThrow(WxApiIndexError);
        expect(() => loadWxApiIndex(path)).toThrow(/privacy must not be empty/);
      },
    );
  });

  it('rejects an index with zero annotated apis', () => {
    withCorruptedIndex(
      (index) => {
        for (const name of Object.keys(index.apis)) {
          index.apis[name] = { min: null, pluginMin: null, docUrl: null };
        }
        index.coverage = {
          annotated: 0,
          pluginOnly: 0,
          unannotated: Object.keys(index.apis).length,
        };
      },
      (path) => {
        expect(() => loadWxApiIndex(path)).toThrow(WxApiIndexError);
        expect(() => loadWxApiIndex(path)).toThrow(/at least one annotated member/);
      },
    );
  });

  it('rejects an index that declares a zero annotated tally', () => {
    withCorruptedIndex(
      (index) => {
        index.coverage.annotated = 0;
      },
      (path) => {
        expect(() => loadWxApiIndex(path)).toThrow(WxApiIndexError);
      },
    );
  });
});

describe('version comparison and table age', () => {
  it('compares versions numerically, not lexically', () => {
    expect(compareLibVersions('2.9.0', '2.19.4')).toBe(-1);
    expect(compareLibVersions('2.19.10', '2.19.9')).toBe(1);
    expect(compareLibVersions('2.19.4', '2.19.4')).toBe(0);
    expect(compareLibVersions('3.0.0', '2.99.99')).toBe(1);
  });

  it('measures table age in whole days and flags a table past the refresh window', () => {
    const now = new Date('2026-11-16T00:00:00Z');
    expect(tableAgeInDays({ retrievedAt: '2026-08-01' }, now)).toBe(107);
    expect(isTableStale({ retrievedAt: '2026-01-01' }, now)).toBe(true);
    expect(isTableStale({ retrievedAt: '2026-11-01' }, now)).toBe(false);
  });
});

describe('libgate doctor', () => {
  const index = loadWxApiIndex();

  it('exits 0 on the fixture project and prints the resolved target plus provenance', () => {
    const { exitCode, lines } = doctorReport(FIXTURES);
    const text = lines.join('\n');

    expect(exitCode).toBe(0);
    expect(text).toContain('libgate doctor');
    expect(text).toContain('2.19.4');
    expect(text).toContain('from project.config.json');
    expect(text).toContain(index.dataVersion);
    expect(text).toContain(index.retrievedAt);
    expect(text).toContain(`${index.source.package}@${index.source.version}`);
    expect(text).toContain(`annotated ${index.coverage.annotated}`);
    expect(text).toContain(`plugin-only ${index.coverage.pluginOnly}`);
    expect(text).toContain(`unannotated ${index.coverage.unannotated}`);
  });

  it('prints the location interfaces app.json declares', () => {
    withProjectDir(
      {
        public: { libVersion: '2.19.4' },
        app: { requiredPrivateInfos: ['getLocation', 'chooseAddress'] },
      },
      (dir) => {
        const { exitCode, lines } = doctorReport(dir);
        expect(exitCode).toBe(0);
        expect(lines.join('\n')).toContain('getLocation, chooseAddress');
      },
    );
  });

  it('lets project.private.config.json override the public libVersion', () => {
    withProjectDir(
      { public: { libVersion: '2.19.4' }, private: { libVersion: '2.10.0' } },
      (dir) => {
        const { exitCode, lines } = doctorReport(dir);
        const text = lines.join('\n');
        expect(exitCode).toBe(0);
        expect(text).toContain('2.10.0');
        expect(text).toContain('from project.private.config.json');
        expect(text).not.toContain('2.19.4');
      },
    );
  });

  it.each(['latest', 'trial', 'widelyUsed'])('exits 2 for the symbolic libVersion %s', (symbolic) => {
    withProjectDir({ public: { libVersion: symbolic } }, (dir) => {
      const { exitCode, lines } = doctorReport(dir);
      expect(exitCode).toBe(2);
      expect(lines.join('\n')).toContain('symbolic');
    });
  });

  it('exits 2 for a symbolic libVersion in the private config even when the public one is concrete', () => {
    withProjectDir(
      { public: { libVersion: '2.19.4' }, private: { libVersion: 'latest' } },
      (dir) => {
        const { exitCode, lines } = doctorReport(dir);
        expect(exitCode).toBe(2);
        expect(lines.join('\n')).toContain('symbolic');
      },
    );
  });

  it('exits 2 when neither config file pins a libVersion', () => {
    withProjectDir({ public: { appid: 'touristappid' } }, (dir) => {
      const { exitCode, lines } = doctorReport(dir);
      expect(exitCode).toBe(2);
      expect(lines.join('\n')).toContain('no libVersion');
    });
  });

  it('exits 2 when there is no project.config.json at all', () => {
    withProjectDir({}, (dir) => {
      const { exitCode, lines } = doctorReport(dir);
      expect(exitCode).toBe(2);
      expect(lines.join('\n')).toContain('no project.config.json');
    });
  });
});

describe('release version surfaces', () => {
  const manifest = JSON.parse(readFileSync(PACKAGE_FILE, 'utf8')) as { name: string; version: string };
  const version = manifest.version;
  const tag = `v${version}`;
  const tarball = `${manifest.name}-${version}.tgz`;

  it('agrees across VERSION, the manifests, and the changelog', () => {
    expect(readFileSync(join(ROOT, 'VERSION'), 'utf8').trim()).toBe(version);
    const lock = JSON.parse(readFileSync(join(ROOT, 'package-lock.json'), 'utf8')) as {
      version: string;
      packages: Record<string, { version?: string }>;
    };
    expect(lock.version).toBe(version);
    expect(lock.packages['']?.version).toBe(version);
    expect(readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8')).toContain(`## [${version}] - `);
  });

  it('keeps README install steps and site/demo metadata on the current release', () => {
    for (const file of ['README.md', 'README.zh-CN.md']) {
      const text = readFileSync(join(ROOT, file), 'utf8');
      expect(text).toContain(`\`${tag}\``);
      expect(text).toContain(`releases/download/${tag}/${tarball}`);
      expect(text).toContain(`./${tarball}`);
    }
    const site = JSON.parse(readFileSync(join(ROOT, 'web/site.json'), 'utf8')) as {
      meta: { content_version: string; source_version: string };
    };
    expect(site.meta.content_version).toBe(tag);
    expect(site.meta.source_version).toBe(tag);
    const demo = JSON.parse(readFileSync(join(ROOT, 'docs/demo-results.json'), 'utf8')) as {
      version: string;
    };
    expect(demo.version).toBe(version);
  });
});
