import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { blockOf, readTokens, shortPairs } from './contrast.js';

/**
 * **デスクトップの画面のアクセシビリティ**（2026-12-18・全 OSS 席への依頼）。
 * 直した色・焦点の印・動きを止める規則が、次の誰かの編集で消えないように持つ。
 */
const css = readFileSync(fileURLToPath(new URL('../../src/styles.css', import.meta.url)), 'utf8');

const TEXTS = [
  'text',
  'text-2',
  'muted',
  'accent',
  'result-verified',
  'result-fail',
  'result-auto',
];
const GROUNDS = ['bg', 'surface', 'raised'];

describe('文字と地のコントラスト（WCAG AA 4.5）', () => {
  it('明るい配色', () => {
    const tokens = readTokens(blockOf(css, ':root'));
    expect(shortPairs(tokens, TEXTS, GROUNDS)).toEqual([]);
    expect(shortPairs(tokens, ['on-accent'], ['accent'])).toEqual([]);
  });

  it('暗い配色', () => {
    const tokens = new Map([
      ...readTokens(blockOf(css, ':root')),
      ...readTokens(blockOf(css, ":root[data-appearance='dark']")),
    ]);
    expect(shortPairs(tokens, TEXTS, GROUNDS)).toEqual([]);
    expect(shortPairs(tokens, ['on-accent'], ['accent'])).toEqual([]);
  });
});

describe('焦点と動き', () => {
  it('キーで移った焦点に、印が出る（:focus-visible）', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid/);
  });

  it('「動きを減らす」設定で、全部の動きを止める（1 か所ずつではなく全体に）', () => {
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{[^}]*animation:\s*none !important;[^}]*transition:\s*none !important;/,
    );
  });
});
