import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { blockOf, readTokens, shortPairs } from './contrast.js';

/**
 * **配布ページ（日英）のアクセシビリティ**（2026-12-18・全 OSS 席への依頼）。
 * 日本語・英語・ダウンロードの頁が同じ `site/assets/site.css` を読むので、ここを見れば全頁に効く。
 */
const css = readFileSync(
  fileURLToPath(new URL('../../../../site/assets/site.css', import.meta.url)),
  'utf8',
);

const TEXTS = ['ink', 'ink-2', 'ink-3', 'ink-4', 'accent', 'accent-2', 'fail', 'wait'];
const GROUNDS = ['bg', 'bg-soft', 'surface'];

describe('配布ページ：文字と地のコントラスト（WCAG AA 4.5）', () => {
  const light = readTokens(blockOf(css, ':root'));

  it('明るい配色', () => {
    expect(shortPairs(light, TEXTS, GROUNDS)).toEqual([]);
    expect(shortPairs(light, ['on-accent'], ['accent'])).toEqual([]);
    // 札（.chip.ok / .fail / .wait）は、その色の薄い地の上に字を置く（2026-12-25・axe で ok が 3.41 だった）。
    for (const kind of ['ok', 'fail', 'wait']) {
      expect(shortPairs(light, [kind], [`${kind}-soft`])).toEqual([]);
    }
  });

  /** ボタンの中の小さい字を、透かして薄くしない（透かすと地との差が 4.5 を切る）。 */
  it('ボタンの中の小さい字を透かさない', () => {
    expect(blockOf(css, '.btn small')).not.toMatch(/opacity:\s*0\./);
  });

  it('暗い配色', () => {
    const dark = new Map([
      ...light,
      ...readTokens(blockOf(css, '@media (prefers-color-scheme: dark)')),
    ]);
    expect(shortPairs(dark, TEXTS, GROUNDS)).toEqual([]);
    expect(shortPairs(dark, ['on-accent'], ['accent'])).toEqual([]);
  });
});

describe('配布ページ：焦点と動き', () => {
  it('キーで移った焦点に、印が出る（:focus-visible）', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid/);
  });

  /** 文の中のリンクを色だけで見分けさせない（WCAG 1.4.1・Lighthouse の link-in-text-block）。 */
  it('フッターの文の中のリンクには下線がある', () => {
    expect(css).toMatch(/\.site-foot p a\s*\{[^}]*text-decoration:\s*underline/);
  });

  it('「動きを減らす」設定で、動きを止める', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
  });
});

/** 見出しの段を飛ばさない（h1 の次が h3 などにしない）。読み上げで頁の形をたどれるように。 */
describe('配布ページ：見出しの順', () => {
  // 全部の頁（2026-12-24・Lighthouse でロードマップの頁が h1 の次に h3 だった）。
  const pages = [
    'index.html',
    'en/index.html',
    'download.html',
    'releases.html',
    'roadmap.html',
    'cases/index.html',
    'cases/agent-mcp.html',
    'cases/regression-sheet.html',
    'cases/who-verified.html',
  ];

  it.each(pages)('%s：h1 は 1 つ・段を飛ばさない', (page) => {
    const html = readFileSync(
      fileURLToPath(new URL(`../../../../site/${page}`, import.meta.url)),
      'utf8',
    );
    const levels = [...html.matchAll(/<h([1-6])\b/g)].map((m) => Number(m[1]));
    expect(levels.filter((level) => level === 1)).toHaveLength(1);
    const skips = levels.filter((level, i) => i > 0 && level > (levels[i - 1] ?? 0) + 1);
    expect(skips).toEqual([]);
  });
});

/**
 * **横に送れる箱へ、キーボードで入れる**（2026-12-25・axe の scrollable-region-focusable・serious）。
 * 狭い幅ではコードの箱（pre）と表の囲み（.table-wrap）が横に送れる。中に押せる物が無いと、
 * キーボードだけの人は送れない。箱そのものに焦点が入るようにする（tabindex="0"）。
 */
describe('配布ページ：横に送れる箱', () => {
  const all = [
    'index.html',
    'en/index.html',
    'download.html',
    'releases.html',
    'roadmap.html',
    'cases/index.html',
    'cases/agent-mcp.html',
    'cases/regression-sheet.html',
    'cases/who-verified.html',
  ];

  it.each(all)('%s：pre と .table-wrap に焦点が入る', (page) => {
    const html = readFileSync(
      fileURLToPath(new URL(`../../../../site/${page}`, import.meta.url)),
      'utf8',
    );
    const boxes = [...html.matchAll(/<pre\b[^>]*>|<div class="table-wrap"[^>]*>/g)].map(
      (m) => m[0],
    );
    expect(boxes.filter((tag) => !tag.includes('tabindex="0"'))).toEqual([]);
  });
});
