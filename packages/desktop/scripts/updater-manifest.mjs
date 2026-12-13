#!/usr/bin/env node
/**
 * 更新の口（`latest.json`）を組む。デスクトップ画面の updater が Release から読むもの。
 *
 * 使い方: node packages/desktop/scripts/updater-manifest.mjs <tag> <repo> <配布物のフォルダ> > latest.json
 *
 * 配布物のフォルダに、`.app.tar.gz`（mac・universal 1 本）と `*_x64-setup.exe`・`*_arm64-setup.exe`（Windows）、
 * それぞれの `.sig` が揃っていなければ**組まずに落ちる**。半分だけの口を出すと、片方の人だけ入れ替わらない。
 * 名前で選ぶ（「最初に見つかった .exe」にしない）—— x64 の人に arm64 の配布物を渡さないため。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function buildManifest({ tag, repo, files, readSig, now }) {
  const version = tag.replace(/^v/, '');
  const base = `https://github.com/${repo}/releases/download/${tag}`;
  const one = (test, label) => {
    const hits = files.filter(test);
    if (hits.length !== 1) throw new Error(`${label} が 1 つに決まらない: ${JSON.stringify(hits)}`);
    return hits[0];
  };
  const mac = one((f) => f.endsWith('.app.tar.gz'), 'mac の .app.tar.gz');
  const x64 = one((f) => /_x64-setup\.exe$/.test(f), 'Windows x64 の setup.exe');
  const arm64 = one((f) => /_arm64-setup\.exe$/.test(f), 'Windows arm64 の setup.exe');
  const entry = (file) => {
    const sig = one((f) => f === `${file}.sig`, `${file} の署名`);
    return { signature: readSig(sig).trim(), url: `${base}/${encodeURIComponent(file)}` };
  };
  const macEntry = entry(mac);
  return {
    version,
    notes: `git-qa ${tag} — https://github.com/${repo}/releases/tag/${tag}`,
    pub_date: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
    platforms: {
      'darwin-aarch64': macEntry,
      'darwin-x86_64': macEntry,
      'windows-x86_64': entry(x64),
      'windows-aarch64': entry(arm64),
    },
  };
}

// **自分が直接呼ばれたときだけ走る。**Windows のパスは `\\` 区切りなので、文字列の末尾比べでは外れる
// （dev-build の Windows で何も出さずに落ちた・2026-12-13）。パスに直してから比べる。
const isMain =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [tag, repo, dir] = process.argv.slice(2);
  if (!tag || !repo || !dir) {
    console.error('使い方: updater-manifest.mjs <tag> <owner/repo> <配布物のフォルダ>');
    process.exit(2);
  }
  const manifest = buildManifest({
    tag,
    repo,
    files: readdirSync(dir),
    readSig: (name) => readFileSync(join(dir, name), 'utf8'),
    now: new Date(),
  });
  process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`);
}
