import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * **新しい版を画面の中から入れて再起動する**（C124・2026-12-13）には、配る側の 3 つが揃っていないと
 * 画面だけが「入れて再起動する」と言って、押しても入らない。配る側は YAML で型が無いので、ここで見る。
 */
const read = (path: string): string =>
  readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const release = read('../../../.github/workflows/release.yml');
const devBuild = read('../../../.github/workflows/dev-build.yml');
const overlay = JSON.parse(read('../src-tauri/tauri.no-updater.conf.json')) as {
  bundle: { createUpdaterArtifacts: boolean };
};

describe('配る側の自動更新（release.yml）', () => {
  it('更新用の署名鍵は Secrets から渡し、建てる所で署名する', () => {
    expect(release).toContain(
      'TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}',
    );
    expect(release).toContain(
      'TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD }}',
    );
  });

  /** 鍵が無いときに落とさない。**入れ替えられない版だと分かる形**で作る。 */
  it('鍵が無ければ、更新用の配布物を作らない設定を重ねて建てる（落とさない）', () => {
    expect(release).toContain('--config src-tauri/tauri.no-updater.conf.json');
    expect(overlay.bundle.createUpdaterArtifacts).toBe(false);
    expect(release).toMatch(/::warning::[^\n]*TAURI_SIGNING_PRIVATE_KEY/);
  });

  it('mac は universal の .app.tar.gz と .sig を、Windows は .exe.sig を持ち出す', () => {
    expect(release).toContain('target/universal-apple-darwin/release/bundle/macos/*.app.tar.gz');
    expect(release).toContain(
      'target/universal-apple-darwin/release/bundle/macos/*.app.tar.gz.sig',
    );
    expect(release).toContain('target/release/bundle/nsis/*.exe.sig');
  });

  it('Release に載せる前に latest.json を組み、載せる物に含める', () => {
    expect(release).toContain('node packages/desktop/scripts/updater-manifest.mjs');
    expect(release).toMatch(/gh release create[\s\S]*\$\(find flat -type f\)/);
  });
});

describe('開発版（dev-build.yml）', () => {
  it('更新用の配布物は作らない（更新の口に載せない）', () => {
    expect(devBuild).toContain('--config src-tauri/tauri.no-updater.conf.json');
  });
});
