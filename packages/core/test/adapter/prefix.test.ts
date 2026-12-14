import { describe, expect, it } from 'vitest';

import {
  manyByPrefixMessage,
  noneByPrefixMessage,
  pickByPrefix,
} from '../../src/adapter/prefix.js';

/** **名前の頭で 1 つに決める**（2026-12-14）。相手が違っても、決め方は同じ。 */
describe('pickByPrefix', () => {
  const names = ['受信する', '受信履歴', 'テスト用 2026-12-14', '保存', 'テスト用 2026-12-14'];

  it('1 つだけなら、その名前', () => {
    expect(pickByPrefix(names, '保')).toEqual({ state: 'one', name: '保存' });
    expect(pickByPrefix(names, 'テスト用')).toEqual({ state: 'one', name: 'テスト用 2026-12-14' });
  });

  it('空白は落として比べる（読めた文字は空白が揺れる）', () => {
    expect(pickByPrefix(['テスト用  2026'], 'テスト用 2')).toEqual({
      state: 'one',
      name: 'テスト用  2026',
    });
  });

  it('無ければ none・2 つ以上なら many（同じ名前は 1 つに数える）', () => {
    expect(pickByPrefix(names, '鈴木')).toEqual({ state: 'none' });
    expect(pickByPrefix(names, '')).toEqual({ state: 'none' });
    expect(pickByPrefix(names, '受信')).toEqual({ state: 'many', names: ['受信する', '受信履歴'] });
  });

  it('言い分は候補を並べ、頭を長く書けと言う', () => {
    const said = manyByPrefixMessage('受信', ['受信する', '受信履歴']);
    expect(said).toContain('2 つあり');
    expect(said).toContain('「受信する」・「受信履歴」');
    expect(said).toContain('長く');
    expect(noneByPrefixMessage('鈴木')).toContain('「鈴木」で始まる名前が画面に無い');
  });
});
