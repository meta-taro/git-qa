import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

/**
 * **更新の口（latest.json）は、配布物が揃っているときだけ組む**（C124・2026-12-13）。
 * 半分だけの口を出すと、片方の OS の人だけ入れ替わらない。
 *
 * 配布の台本（`.mjs`）は型を持たないので、**走らせて出力を読む**（`ensure-resources` と同じ形）。
 */
const SCRIPT = fileURLToPath(new URL('../scripts/updater-manifest.mjs', import.meta.url));

const FILES = [
  'git-qa_0.2.2_universal.dmg',
  'git-qa.app.tar.gz',
  'git-qa.app.tar.gz.sig',
  'git-qa_0.2.2_x64-setup.exe',
  'git-qa_0.2.2_x64-setup.exe.sig',
  'git-qa_0.2.2_arm64-setup.exe',
  'git-qa_0.2.2_arm64-setup.exe.sig',
  'git-qa_0.2.2_x64_en-US.msi',
];

let dir: string | undefined;
afterEach(() => {
  if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

interface Manifest {
  version: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
}

const run = (files: readonly string[]): Manifest => {
  dir = mkdtempSync(join(tmpdir(), 'git-qa-manifest-'));
  for (const name of files)
    writeFileSync(join(dir, name), name.endsWith('.sig') ? `sig-of-${name}\n` : '');
  const out = execFileSync(process.execPath, [SCRIPT, 'v0.2.2', 'meta-taro/git-qa', dir], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(out) as Manifest;
};

describe('updater-manifest', () => {
  it('4 つの OS/CPU に、名前で選んだ配布物と署名を結ぶ', () => {
    const doc = run(FILES);
    expect(doc.version).toBe('0.2.2');
    expect(doc.pub_date).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(doc.platforms['windows-x86_64']).toEqual({
      signature: 'sig-of-git-qa_0.2.2_x64-setup.exe.sig',
      url: 'https://github.com/meta-taro/git-qa/releases/download/v0.2.2/git-qa_0.2.2_x64-setup.exe',
    });
    expect(doc.platforms['windows-aarch64']?.url).toContain('_arm64-setup.exe');
    // mac は universal 1 本で両方の CPU（C115）
    expect(doc.platforms['darwin-aarch64']).toEqual(doc.platforms['darwin-x86_64']);
    expect(doc.platforms['darwin-x86_64']?.url).toContain('git-qa.app.tar.gz');
  });

  it('署名が 1 つ欠けていれば、組まずに落ちる', () => {
    expect(() => run(FILES.filter((f) => f !== 'git-qa_0.2.2_arm64-setup.exe.sig'))).toThrow(
      /署名/,
    );
  });

  it('mac の配布物が無ければ、組まずに落ちる', () => {
    expect(() => run(FILES.filter((f) => !f.endsWith('.app.tar.gz')))).toThrow(/mac/);
  });
});
