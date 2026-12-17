import { describe, expect, it } from 'vitest';

import {
  noBoxMessage,
  outsideBoxMessage,
  pointWithin,
  pointWithinCenter,
} from '../../src/adapter/within.js';

/**
 * **部品の左上からの座標を、画面の点にする**（2026-12-17・12 月の改善案 D）。
 * 相手ごとの単位（CSS px・端末の画素・ポイント）は呼ぶ側が合わせる。ここは足し算と「枠の中か」だけ。
 */
describe('pointWithin', () => {
  const box = { x: 100, y: 50, width: 300, height: 200 };

  it('左上に座標を足す', () => {
    expect(pointWithin(box, { x: 10, y: 20 })).toEqual({ x: 110, y: 70 });
  });

  it('枠の縁は中に入る', () => {
    expect(pointWithin(box, { x: 0, y: 0 })).toEqual({ x: 100, y: 50 });
    expect(pointWithin(box, { x: 300, y: 200 })).toEqual({ x: 400, y: 250 });
  });

  it('枠の外は undefined（当てずっぽうで別の所を押さない）', () => {
    expect(pointWithin(box, { x: 301, y: 0 })).toBeUndefined();
    expect(pointWithin(box, { x: -1, y: 0 })).toBeUndefined();
    expect(pointWithin(box, { x: 0, y: 201 })).toBeUndefined();
  });
});

describe('pointWithinCenter', () => {
  it('真ん中と大きさで渡された枠でも、左上からの座標にする（ウェブ・デスクトップ・iPhone の見つけ方）', () => {
    expect(
      pointWithinCenter({ x: 250, y: 150, width: 300, height: 200 }, { x: 10, y: 20 }),
    ).toEqual({
      x: 110,
      y: 70,
    });
  });

  it('大きさが無ければ undefined（枠が分からない）', () => {
    expect(pointWithinCenter({ x: 250, y: 150 }, { x: 0, y: 0 })).toBeUndefined();
  });
});

describe('言い分', () => {
  it('外れたときは、枠の大きさを言う（書き直せるように）', () => {
    const said = outsideBoxMessage(
      'キャンバス',
      { x: 500, y: 10 },
      { x: 0, y: 0, width: 300, height: 200 },
    );
    expect(said).toContain('キャンバス');
    expect(said).toContain('(500,10)');
    expect(said).toContain('幅 300 × 高さ 200');
  });

  it('枠が分からないときは、その理由を言う', () => {
    expect(noBoxMessage('キャンバス')).toContain('キャンバス');
    expect(noBoxMessage('キャンバス')).toContain('大きさ');
  });
});
