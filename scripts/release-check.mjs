// 版を出す前に、README と配布ページが出す版に追いついているかを確かめる（2026-12-15）。
//
// 使い方: node scripts/release-check.mjs            … 版の揃いとリンクだけ見る（毎回の verify の後でも使える）
//        GIT_QA_RELEASE=v0.2.2 node scripts/release-check.mjs … タグを打つ前・CI の release で。チェックリストの行まで要る
//
// 機械で見られるもの（版の揃い・リンク・入れ方の命令・絵の在りか）は機械で見る。
// 人にしか見られないもの（機能の説明と画面の写真が出す版と合っているか）は、docs/release-checklist.md の
// その版の行に人が ✓ を書く。**行が無いか ✓ が欠けていれば、タグの版は出せない**（CI が止める）。
import console from 'node:console';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file) => readFileSync(join(root, file), 'utf8');
const problems = [];
const bad = (what) => problems.push(what);

// ---- 1. 版が揃っているか
const version = JSON.parse(read('package.json')).version;
const tag = (process.env.GIT_QA_RELEASE ?? '').trim();
const releasing = tag !== '';
if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/.test(version))
  bad(`package.json の版が版の形ではない: ${version}`);
if (releasing && tag !== `v${version}`) bad(`タグ ${tag} と package.json の版 ${version} が違う`);

const tauri = JSON.parse(read('packages/desktop/src-tauri/tauri.conf.json')).version;
if (tauri !== version) bad(`tauri.conf.json の版 ${tauri} が package.json の ${version} と違う`);

const server = JSON.parse(read('server.json'));
const serverVersions = [server.version, ...(server.packages ?? []).map((p) => p.version)].filter(
  (v) => v !== undefined,
);
for (const v of serverVersions)
  if (v !== version) bad(`server.json の版 ${v} が ${version} と違う`);

const notes = read('.github/release-notes.md');
const latestNote = /^## (v\S+) で入ったもの$/m.exec(notes)?.[1];
if (latestNote !== `v${version}`)
  bad(`リリースノートの最新の見出しが v${version} ではない（${latestNote ?? '無い'}）`);

const changelog = read('CHANGELOG.md');
if (
  !new RegExp(`^## ${version.replace(/[.-]/g, '\\$&')} — \\d{4}-\\d{2}-\\d{2}$`, 'm').test(
    changelog,
  )
) {
  bad(`CHANGELOG.md に「## ${version} — 日付」の見出しが無い`);
}
if (releasing) {
  const unreleased = /^## 未リリース\n([\s\S]*?)(?=^## )/m.exec(changelog)?.[1] ?? '';
  if (/^- /m.test(unreleased))
    bad('CHANGELOG.md の「未リリース」に項目が残っている（版の見出しへ移す）');
}

// ---- 2. README・配布ページのリンク・絵・入れ方の命令
const scripts = Object.keys(JSON.parse(read('package.json')).scripts);
const docs = [
  'README.md',
  'README.ja.md',
  'site/index.html',
  'site/en/index.html',
  'site/download.html',
];
for (const file of docs) {
  if (!existsSync(join(root, file))) {
    bad(`${file} が無い`);
    continue;
  }
  const text = read(file);
  const base = dirname(join(root, file));
  const links = [
    ...text.matchAll(/\]\(((?:\.\/|\.\.\/|docs\/|sheets\/|site\/)[^)#\s]+)/g),
    ...text.matchAll(/(?:src|href)="((?:\.\/|\.\.\/)?(?!https?:|mailto:|#|\/)[^"#?]+)"/g),
  ].map((m) => m[1]);
  for (const link of links) {
    const target = link.startsWith('/') ? join(root, link) : resolve(base, link);
    if (!existsSync(target)) bad(`${file} のリンク先が無い: ${link}`);
  }
  for (const [, name] of text.matchAll(/`pnpm ([a-z][a-z:-]*)/g)) {
    if (!['install', 'exec', 'add', 'create'].includes(name) && !scripts.includes(name)) {
      bad(`${file} に書かれた「pnpm ${name}」が package.json の scripts に無い（入れ方が古い）`);
    }
  }
}
for (const file of ['README.md', 'README.ja.md']) {
  if (existsSync(join(root, file)) && !/github\.io\/git-qa|releases/.test(read(file))) {
    bad(`${file} に配布ページか Releases への行き先が無い`);
  }
}

// ---- 3. 人の確かめ（機能の説明・画面の写真）が、その版で済んでいるか
const checklist = existsSync(join(root, 'docs/release-checklist.md'))
  ? read('docs/release-checklist.md')
  : '';
const row = checklist
  .split('\n')
  .find((line) => new RegExp(`^\\|\\s*v?${version.replace(/[.-]/g, '\\$&')}\\s*\\|`).test(line));
const cells =
  row === undefined
    ? []
    : row
        .split('|')
        .slice(2, -1)
        .map((c) => c.trim());
const ticked = cells.length >= 5 && cells.slice(0, 4).every((c) => c === '✓');
if (!ticked) {
  const said = `docs/release-checklist.md に v${version} の行（README・配布ページ・入れ方・画面の写真の 4 つに ✓ と、確かめた日）が${row === undefined ? '無い' : '揃っていない'}`;
  if (releasing) bad(said);
  else console.log(`（まだ出せない）${said}`);
}

if (problems.length > 0) {
  console.error(`✗ 版 ${version} を出せない（${String(problems.length)} 件）`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(
  `✓ 版 ${version}：版の揃い・README と配布ページのリンク・入れ方の命令・絵の在りか${releasing ? '・人の確かめの行' : ''}は問題なし`,
);
