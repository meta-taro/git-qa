/**
 * **配布ページの共有カード（og:image）を、ページごとに描く**（2026-12-24）。
 *
 *   pnpm og:pages
 *
 * 全部のページが同じ `og.png` を出していたので、どのページを貼っても同じカードになっていた。
 * 型は「地に実行画面（`site/img/run.png`）・下の帯にそのページの題」。**英語のページは英語の帯。**
 * 題は各ページの `og:title` から読む（題を 2 か所に書かない）。
 *
 * PNG にするのに Chrome を使う（依存を増やさない）。**Chrome が無ければ、その旨を言って止まる。**
 */
import { spawn } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SITE = join(ROOT, 'site');
const W = 1200;
const H = 630;

/** ページ → カードの置き場（site/ からの場所）。 */
export const CARDS = [
  {
    page: 'index.html',
    out: 'og/top.png',
    lang: 'ja',
    title: 'AI が操作し、人が見て、1 打鍵で判定を置く。',
  },
  {
    page: 'en/index.html',
    out: 'en/og/top.png',
    lang: 'en',
    title: 'Your test sheet runs itself. You watch, and sign off each case with one key.',
  },
  { page: 'download.html', out: 'og/download.png', lang: 'ja' },
  { page: 'releases.html', out: 'og/releases.png', lang: 'ja' },
  { page: 'roadmap.html', out: 'og/roadmap.png', lang: 'ja' },
  { page: 'cases/index.html', out: 'og/cases.png', lang: 'ja' },
  { page: 'cases/regression-sheet.html', out: 'og/case-regression-sheet.png', lang: 'ja' },
  { page: 'cases/who-verified.html', out: 'og/case-who-verified.png', lang: 'ja' },
  { page: 'cases/agent-mcp.html', out: 'og/case-agent-mcp.png', lang: 'ja' },
];

const SUB = {
  ja: '人が判定する QA ランナー ／ MIT',
  en: 'human-in-the-loop QA runner / MIT',
};

const CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter((path) => typeof path === 'string' && path.length > 0);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/**
 * 題。トップだけは題がサイトの名乗りと同じになるので、ページの見出しの一文を書く（`title`）。
 * サイト名の前置き（`git-qa — ` など）は帯の右に出すので外す。 */
function titleOf(page) {
  const html = readFileSync(join(SITE, page), 'utf8');
  const found = /property="og:title"\s+content="([^"]+)"/.exec(html);
  if (found === null) throw new Error(`${page} に og:title が無い`);
  return unesc(found[1]).replace(/^git-qa\s*[—-]\s*/, '');
}

function cardHtml(card, ground) {
  return `<!doctype html>
<html lang="${card.lang}"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; }
  body {
    width: ${W}px; height: ${H}px; background: #0e1211; overflow: hidden;
    font-family: -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Hiragino Sans", sans-serif;
    color: #f2f5f4; display: flex; flex-direction: column;
  }
  .shot { flex: 1; overflow: hidden; background: url("${ground}") center top / cover no-repeat; }
  .band {
    flex: none; height: 120px; border-top: 3px solid #2fd39a; background: #0e1211;
    padding: 0 40px; display: flex; align-items: center; justify-content: space-between; gap: 28px;
  }
  .cap { font-size: 36px; font-weight: 700; line-height: 1.25; overflow: hidden; max-height: 92px; }
  .who { flex: none; text-align: right; color: #a9b3b0; font-size: 18px; line-height: 1.5; }
  .who b { display: block; color: #f2f5f4; font-size: 26px; letter-spacing: 0.02em; }
</style></head><body>
<div class="shot"></div>
<div class="band">
  <div class="cap">${esc(card.title)}</div>
  <div class="who"><b>git-qa</b>${esc(SUB[card.lang])}</div>
</div>
</body></html>`;
}

/**
 * Chrome に 1 枚撮らせる。**控え場を渡すと PNG を書いたあと終わらないことがある**ので、
 * 終了を待たずに、PNG が新しくなったら自分で止める（zumen の og-samples.mjs と同じ）。
 */
function shoot(chrome, page, out, profile) {
  const before = existsSync(out) ? statSync(out).mtimeMs : 0;
  const child = spawn(
    chrome,
    [
      '--headless',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--disable-background-networking',
      '--force-device-scale-factor=1',
      '--virtual-time-budget=2000',
      `--screenshot=${out}`,
      `--window-size=${W},${H}`,
      `--user-data-dir=${profile}`,
      `file://${page}`,
    ],
    { stdio: 'ignore' },
  );
  return new Promise((resolve, reject) => {
    const fresh = () => existsSync(out) && statSync(out).mtimeMs > before && statSync(out).size > 0;
    const watch = setInterval(() => {
      if (fresh()) finish(null);
    }, 200);
    const limit = setTimeout(() => finish(new Error(`${out} が 60 秒で出来なかった`)), 60_000);
    child.on('exit', () => {
      if (fresh()) finish(null);
    });
    function finish(err) {
      clearInterval(watch);
      clearTimeout(limit);
      child.kill('SIGKILL');
      if (err === null) resolve();
      else reject(err);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const chrome = CANDIDATES.find((path) => existsSync(path));
  if (chrome === undefined) {
    console.error('Chrome が見つかりません。CHROME_PATH を渡すか、Chrome を入れてください。');
    process.exit(1);
  }
  const tmp = mkdtempSync(join(tmpdir(), 'git-qa-og-'));
  const ground = `file://${join(SITE, 'img/run.png')}`;
  try {
    for (const [i, base] of CARDS.entries()) {
      const card = { ...base, title: base.title ?? titleOf(base.page) };
      const page = join(tmp, `card-${String(i)}.html`);
      writeFileSync(page, cardHtml(card, ground));
      const out = join(SITE, card.out);
      mkdirSync(dirname(out), { recursive: true });
      await shoot(chrome, page, out, join(tmp, 'profile'));
      console.log(`${card.out}（${card.title}）`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
