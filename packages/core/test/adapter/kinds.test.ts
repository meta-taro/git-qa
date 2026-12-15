import { describe, expect, it } from 'vitest';

import { kindLabel, noneByKindMessage } from '../../src/index.js';

/** **種類の言い方は 1 か所**（2026-12-15）。Android と iPhone が同じ文で止まる。 */
describe('kindLabel / noneByKindMessage', () => {
  it('種類を人の言い方にする', () => {
    expect(kindLabel('button')).toBe('ボタン');
    expect(kindLabel('checkbox')).toBe('チェックボックス');
    expect(kindLabel('cell')).toBe('セル');
  });

  it('見つからないときは、種類を言って、名前だけで探す書き方を案内する', () => {
    const said = noneByKindMessage('開く', 'button');
    expect(said).toContain('「開く」というボタンが見つからない');
    expect(said).toContain('種類を書かずに「開く」をタップする');
  });
});
