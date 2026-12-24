import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * **名乗りを、どこでも同じ語で言う**（2026-10-13）。
 *
 * 製品名を知らない人が AI や検索に聞いたとき、git-qa が何と説明されるかは、
 * こちらが書いた文で決まる。置き場所ごとに言い方がばらばらだと、どれも採られない。
 *
 * **直した語が、次の誰かの編集で消えないように検査で持つ。**
 * 語を変えるときは、ここと全部の置き場所を同じ commit で直す。
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

/** 英語の名乗りに必ず入れる語。**盛らない** —— できることだけ。 */
const EN_TERMS = ['human-in-the-loop QA', 'test sheet', 'MCP', 'Android', 'iPhone', 'desktop'];

/** 日本語の名乗りに必ず入れる語。日本語の頁にも、検索される英語の語を入れる。 */
const JA_TERMS = ['検証シート', '人が判定', 'human-in-the-loop QA', 'MCP'];

describe('名乗り — 英語', () => {
  it.each([
    ['README.md の冒頭', () => read('README.md').slice(0, 2500)],
    [
      'site/llms.txt の最初の段落',
      () => read('site/llms.txt').split('\n\n').slice(0, 2).join('\n'),
    ],
    [
      '配布ページの JSON-LD',
      () =>
        /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(
          read('site/index.html'),
        )?.[1] ?? '',
    ],
  ])('%s に、決めた語が入っている', (_where, text) => {
    const said = text();
    for (const term of EN_TERMS) expect(said, term).toContain(term);
  });

  it('root の package.json の説明は英語で、決めた語を含む', () => {
    const description = (JSON.parse(read('package.json')) as { description: string }).description;
    expect(description).toContain('human-in-the-loop QA');
  });
});

describe('名乗り — 日本語', () => {
  it.each([
    ['README.ja.md の冒頭', () => read('README.ja.md').slice(0, 2500)],
    [
      '配布ページの title と description',
      () => {
        const html = read('site/index.html');
        const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
        const description = /name="description"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';
        return `${title}\n${description}`;
      },
    ],
  ])('%s に、決めた語が入っている', (_where, text) => {
    const said = text();
    for (const term of JA_TERMS) expect(said, term).toContain(term);
  });
});

describe('名乗り — 配布ページの JSON-LD', () => {
  it('JSON として読め、名前と置き場所を持つ', () => {
    const raw = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(
      read('site/index.html'),
    )?.[1];
    expect(raw).toBeDefined();
    const said = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    expect(said['name']).toBe('git-qa');
    expect(said['url']).toBe('https://meta-taro.github.io/git-qa/');
  });
});

/**
 * **英語の配布ページ**（2026-10-13）。英語の記事・README から来た人が、日本語だけの頁に着かないように。
 * 2 枚は hreflang で互いを指す —— 検索エンジンが「同じ頁の別の言語」と分かるように。
 */
describe('名乗り — 英語の配布ページ', () => {
  const en = (): string => read('site/en/index.html');

  it('lang が en で、title と description に決めた語が入っている', () => {
    const html = en();
    expect(html).toMatch(/<html lang="en">/);
    const title = /<title>([^<]*)<\/title>/.exec(html)?.[1] ?? '';
    const description = /name="description"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';
    for (const term of EN_TERMS) expect(`${title}\n${description}`, term).toContain(term);
  });

  it('JSON-LD は JSON として読め、英語の頁を指す', () => {
    const raw = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(en())?.[1];
    const said = JSON.parse(raw ?? '{}') as Record<string, unknown>;
    expect(said['name']).toBe('git-qa');
    expect(said['url']).toBe('https://meta-taro.github.io/git-qa/en/');
    for (const term of EN_TERMS) expect(String(said['description']), term).toContain(term);
  });

  it.each([
    ['site/index.html', () => read('site/index.html')],
    ['site/en/index.html', () => en()],
  ])('%s は、日本語と英語の両方を hreflang で指す', (_where, text) => {
    const html = text();
    expect(html).toContain(
      '<link rel="alternate" hreflang="ja" href="https://meta-taro.github.io/git-qa/" />',
    );
    expect(html).toContain(
      '<link rel="alternate" hreflang="en" href="https://meta-taro.github.io/git-qa/en/" />',
    );
  });
});

/**
 * **MCP の公式一覧（registry.modelcontextprotocol.io）に載せる名乗り**（2026-11-04・C111）。
 *
 * `server.json` は一覧が読む。**放っておくと必ず腐る** —— 版を上げるたびに手で直す所なので、
 * 忘れた日に古い版を名乗り続ける。リリースノートの最新の見出し（版ごとに必ず書く）と突き合わせて持つ。
 */
describe('名乗り — MCP の公式一覧（server.json）', () => {
  const said = (): Record<string, unknown> =>
    JSON.parse(read('server.json')) as Record<string, unknown>;

  it('名前・置き場所・サイトが、ほかの名乗りと同じ所を指す', () => {
    const s = said();
    expect(s['name']).toBe('io.github.meta-taro/git-qa');
    expect(s['websiteUrl']).toBe('https://meta-taro.github.io/git-qa/');
    expect((s['repository'] as Record<string, unknown>)['url']).toBe(
      'https://github.com/meta-taro/git-qa',
    );
  });

  it('説明は英語で 100 字以内、決めた語を含む（一覧の上限）', () => {
    const description = String(said()['description']);
    expect(description.length).toBeLessThanOrEqual(100);
    expect(description).toContain('human-in-the-loop QA');
    expect(description).toContain('test sheet');
  });

  it('版は、リリースノートの最新の見出しの版と同じ', () => {
    const version = String(said()['version']);
    expect(version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/);
    const latest = /^## (v\S+) で入ったもの$/m.exec(read('.github/release-notes.md'))?.[1];
    expect(latest, 'リリースノートに「## vX で入ったもの」が無い').toBeDefined();
    expect(`v${version}`).toBe(latest);
  });
});

/**
 * **できることの説明を、今の動きにそろえる。**画面の無い相手（端末の入口）と、
 * 人がやる行（`（人）`）は、README・配布ページ・llms.txt のどれにも書く。
 * 「CLI は別扱い」の古い文が残ると、使える物を使えないと読まれる。
 */
describe('できることの説明 — 端末の入口と人がやる行', () => {
  const places = [
    'README.md',
    'README.ja.md',
    'site/index.html',
    'site/en/index.html',
    'site/llms.txt',
  ] as const;

  it.each(places)('%s に、端末の入口（run:sheet:cli）と（人）の行が書いてある', (path) => {
    const text = read(path);
    expect(text).toContain('run:sheet:cli');
    expect(text).toContain('（人）');
  });

  it('README.ja.md の対象の表に、CLI / バッチを「別扱い」とする古い行が無い', () => {
    expect(read('README.ja.md')).not.toMatch(/CLI \/ バッチ \| 別扱い/);
  });
});
