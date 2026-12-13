import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { decodePng, encodePng, paintBoxes } from '../../src/run/png-paint.js';

/**
 * **残る絵の欄を黒く塗る**（2026-12-13・伏せる）。
 *
 * 外の道具（cwebp・ffmpeg）は無い機械がある。**塗れないから伏せずに残す、は許されない**ので、
 * 塗る所は道具に頼らず自前で持つ。PNG だけ（screencap・CDP・WDA・screencapture の出す形）。
 */
const rgba = (width: number, height: number, fill: readonly number[]): Uint8Array => {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) out.set(fill, i * 4);
  return out;
};

describe('encodePng / decodePng', () => {
  it('RGBA を書いて読み戻すと、同じ画素が返る', () => {
    const pixels = rgba(3, 2, [10, 20, 30, 255]);
    const png = encodePng({ width: 3, height: 2, colorType: 6, pixels });
    // PNG の印で始まる
    expect(Array.from(png.subarray(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
    const back = decodePng(png);
    expect(back.width).toBe(3);
    expect(back.height).toBe(2);
    expect(back.colorType).toBe(6);
    expect(Array.from(back.pixels)).toEqual(Array.from(pixels));
  });

  it('RGB（透明無し）も読める', () => {
    const pixels = new Uint8Array([1, 2, 3, 4, 5, 6]);
    const back = decodePng(encodePng({ width: 2, height: 1, colorType: 2, pixels }));
    expect(back.colorType).toBe(2);
    expect(Array.from(back.pixels)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  /** 外の道具が書いた本物の PNG（フィルタ付き）も読める。 */
  it('リポジトリにある本物の PNG を読める', async () => {
    const png = await readFile(
      join(import.meta.dirname, '../../../../docs/images/setup-target.png'),
    );
    const back = decodePng(new Uint8Array(png));
    expect(back.width).toBe(972);
    expect(back.height).toBe(282);
    expect(back.pixels.byteLength).toBe(972 * 282 * 4);
  });

  it('PNG でないものは、そう言って断る', () => {
    expect(() => decodePng(new Uint8Array([1, 2, 3]))).toThrow(/PNG ではない/);
  });

  it('16 ビットや飛び越し（interlace）は、塗れないと言って断る', () => {
    const png = encodePng({
      width: 1,
      height: 1,
      colorType: 6,
      pixels: rgba(1, 1, [0, 0, 0, 255]),
    });
    // IHDR の bit depth（8 → 16）だけ差し替える
    const deep = new Uint8Array(png);
    deep[24] = 16;
    expect(() => decodePng(deep)).toThrow(/16/);
  });
});

describe('paintBoxes', () => {
  it('指した枠の中だけが黒（不透明）になり、外は変わらない', () => {
    const png = encodePng({
      width: 4,
      height: 3,
      colorType: 6,
      pixels: rgba(4, 3, [200, 100, 50, 255]),
    });
    const painted = decodePng(paintBoxes(png, [{ x: 1, y: 1, width: 2, height: 1 }]));
    const at = (x: number, y: number): number[] =>
      Array.from(painted.pixels.subarray((y * 4 + x) * 4, (y * 4 + x) * 4 + 4));
    expect(at(1, 1)).toEqual([0, 0, 0, 255]);
    expect(at(2, 1)).toEqual([0, 0, 0, 255]);
    expect(at(0, 1)).toEqual([200, 100, 50, 255]);
    expect(at(3, 1)).toEqual([200, 100, 50, 255]);
    expect(at(1, 0)).toEqual([200, 100, 50, 255]);
    expect(at(1, 2)).toEqual([200, 100, 50, 255]);
  });

  /** 絵の外へはみ出した枠は、絵の中の部分だけ塗る。落とさない。 */
  it('絵の外へはみ出した枠は、入っている所だけ塗る', () => {
    const png = encodePng({
      width: 2,
      height: 2,
      colorType: 2,
      pixels: new Uint8Array(12).fill(9),
    });
    const painted = decodePng(paintBoxes(png, [{ x: 1, y: -5, width: 10, height: 10 }]));
    expect(Array.from(painted.pixels)).toEqual([9, 9, 9, 0, 0, 0, 9, 9, 9, 0, 0, 0]);
  });

  /** 小数の枠（CSS 画素の換算）は、**広いほうへ丸める**。1 画素の縞で値が読めてはいけない。 */
  it('小数の枠は外側へ広げて塗る', () => {
    const png = encodePng({
      width: 4,
      height: 1,
      colorType: 2,
      pixels: new Uint8Array(12).fill(9),
    });
    const painted = decodePng(paintBoxes(png, [{ x: 1.4, y: 0, width: 1.2, height: 1 }]));
    // x 1.4〜2.6 → 1〜3 画素目（index 1・2）
    expect(Array.from(painted.pixels)).toEqual([9, 9, 9, 0, 0, 0, 0, 0, 0, 9, 9, 9]);
  });

  it('枠が無ければ、絵は（読み戻して）同じ', () => {
    const pixels = rgba(2, 2, [1, 2, 3, 4]);
    const png = encodePng({ width: 2, height: 2, colorType: 6, pixels });
    expect(Array.from(decodePng(paintBoxes(png, [])).pixels)).toEqual(Array.from(pixels));
  });
});
