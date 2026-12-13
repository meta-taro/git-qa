import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * Tauri の設定は JSON で、コードから型で守れない。**間違えると静かに壊れる**ので、
 * 壊れたら落ちるところだけをここに書く。
 */

const CONF = fileURLToPath(new URL('../src-tauri/tauri.conf.json', import.meta.url));
const conf = JSON.parse(readFileSync(CONF, 'utf8')) as {
  app: { security: { csp: string | null }; windows: { minWidth?: number }[] };
  build: { frontendDist: string };
  bundle: { createUpdaterArtifacts?: boolean };
  plugins: {
    updater?: { endpoints?: string[]; pubkey?: string; windows?: { installMode?: string } };
  };
};
const CAPABILITIES = fileURLToPath(
  new URL('../src-tauri/capabilities/default.json', import.meta.url),
);
const capabilities = JSON.parse(readFileSync(CAPABILITIES, 'utf8')) as { permissions: string[] };

describe('tauri.conf.json', () => {
  it('CSP が空になっていない', () => {
    // null にすると何でも読み込める。**塞いだつもりで開いている**状態を作らない。
    expect(conf.app.security.csp).not.toBeNull();
  });

  it('ライブ映像の橋（loopback）へ繋げる', () => {
    // 橋は空いている口を OS に選ばせるので、port は決め打ちできない（C33）。
    // ここが 'self' だけだと、画面は vite の origin にいるので橋へ繋げず、
    // **映像が黙って出ない**（実際にこれで止まった）。
    const csp = conf.app.security.csp ?? '';
    expect(csp).toMatch(/connect-src[^;]*\bhttp:\/\/127\.0\.0\.1:\*/);
  });

  it('外へは出さない', () => {
    // loopback 以外を足さない。ここを流れるのは検証中の端末の画面（PRD §10）。
    const connectSrc = /connect-src([^;]*)/.exec(conf.app.security.csp ?? '')?.[1] ?? '';
    expect(connectSrc).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)[^\s]+/);
  });

  it('配布物の置き場が Vite の出力と揃っている', () => {
    expect(conf.build.frontendDist).toBe('../dist/web');
  });
});

/**
 * macOS は、**使用目的の記述が無いアプリにファイル欄を渡さない。**
 *
 * git-qa は Finder から起動されると、検証シートを探しに `~/Documents` `~/Desktop`
 * `~/Downloads` を見る（`app-cli.ts`）。記述が無いと、そこで黙って 0 件になる
 * — つまり**「検証シートが選べない」が別の理由でまた起きる。**
 *
 * カメラ・マイクは使っていないので**書かない。**使わない許可を先に求めない。
 */
describe('Info.plist（macOS の使用目的）', () => {
  const plist = readFileSync(
    fileURLToPath(new URL('../src-tauri/Info.plist', import.meta.url)),
    'utf8',
  );

  it.each([
    'NSDocumentsFolderUsageDescription',
    'NSDesktopFolderUsageDescription',
    'NSDownloadsFolderUsageDescription',
    /**
     * **iPhone / iPad は「撮影機器」として現れる**（2026-09-25・実機で踏んだ）。
     *
     * これが無いと **OS は許可を聞く画面すら出さず、端末の一覧が黙って 0 台になる。**
     * USB でも `devicectl` でも見えていて、QuickTime では映っていたのに、
     * git-qa からだけ「端末が無い」に見えていた。
     */
    'NSCameraUsageDescription',
  ])('%s がある', (key) => {
    expect(plist).toContain(`<key>${key}</key>`);
  });

  /**
   * **使っていない許可を、先に求めない。**
   *
   * カメラはここから外した（**本当に使うようになった**ため・2026-09-25）。
   * **マイクは外さない** —— iPhone は映像と音が 1 本（muxed）で来るが、
   * git-qa が取り出しているのは映像だけ。
   */
  it('使っていない許可を求めない', () => {
    expect(plist).not.toContain('NSMicrophoneUsageDescription');
    expect(plist).not.toContain('NSLocationWhenInUseUsageDescription');
    expect(plist).not.toContain('NSContactsUsageDescription');
  });

  /** **何に使うかを書く。**カメラは「Mac のカメラではない」ことまで書く。 */
  it('カメラの記述に、iPhone / iPad のためだと書いてある', () => {
    const said = /<key>NSCameraUsageDescription<\/key>\s*<string>([^<]*)<\/string>/.exec(plist);
    expect(said?.[1]).toMatch(/iPhone/);
    expect(said?.[1]).toMatch(/iPad/);
  });

  it('記述は「何に使うか」を書く（既定の空文字にしない）', () => {
    const values = [...plist.matchAll(/<string>([^<]*)<\/string>/g)].map((m) => m[1] ?? '');
    expect(values.every((v) => v.trim().length >= 10)).toBe(true);
  });
});

/**
 * **外から呼ばれる口**（C112）。`git-qa://run?…` を OS に登録するのは Tauri の設定で、
 * ここが消えると**配布物だけが黙って呼べなくなる**（手元の検査は全部通ったまま）。
 */
describe('外から呼ばれる口（git-qa://）', () => {
  const plugins = (
    JSON.parse(readFileSync(CONF, 'utf8')) as {
      plugins?: { 'deep-link'?: { desktop?: { schemes?: string[] } } };
    }
  ).plugins;

  it('git-qa スキームを登録している', () => {
    expect(plugins?.['deep-link']?.desktop?.schemes).toEqual(['git-qa']);
  });

  it('Rust 側に、受け取って画面へ渡す口がある', () => {
    const cargo = readFileSync(
      fileURLToPath(new URL('../src-tauri/Cargo.toml', import.meta.url)),
      'utf8',
    );
    expect(cargo).toMatch(/tauri-plugin-deep-link/);
    // 2 つ目の起動は 1 つ目へ URL を渡して終わる。**無いと、呼ぶたびに窓が増える。**
    expect(cargo).toMatch(/tauri-plugin-single-instance[^\n]*deep-link/);
  });
});

/**
 * **新しい版を画面の中から入れて再起動する**（C124・2026-12-13）。
 * 配布ページを開くだけでは入れ替わらなかった（この機械の git-qa は v0.2.1 が出て 2 週間 0.2.0 のまま）。
 */
describe('自動更新（tauri-plugin-updater）', () => {
  it('更新の口は、このリポジトリの Release の latest.json', () => {
    expect(conf.plugins.updater?.endpoints).toEqual([
      'https://github.com/meta-taro/git-qa/releases/latest/download/latest.json',
    ]);
  });

  it('建てるときに更新用の配布物（.app.tar.gz / .sig）も出す', () => {
    expect(conf.bundle.createUpdaterArtifacts).toBe(true);
  });

  /** 公開鍵は秘密ではないが、**作るのは人**（対の秘密鍵が要る）。欄だけ先に置く。 */
  it('公開鍵の欄がある（値は人が鍵を作ってから入れる）', () => {
    expect(typeof conf.plugins.updater?.pubkey).toBe('string');
  });

  it('Windows は進み具合だけ見せて入れる（passive）', () => {
    expect(conf.plugins.updater?.windows?.installMode).toBe('passive');
  });

  it('画面に updater と再起動の権限が渡っている', () => {
    expect(capabilities.permissions).toContain('updater:default');
    expect(capabilities.permissions).toContain('process:allow-restart');
  });
});
