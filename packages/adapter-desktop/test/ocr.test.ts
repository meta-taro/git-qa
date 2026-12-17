import { describe, expect, it } from 'vitest';

import { findInOcr, ocrBoxes, parseOcr } from '../src/ocr.js';
import type { OcrLine } from '../src/ocr.js';

/**
 * 触れ方の**段 2** —— 絵から文字を読む（C55）。
 *
 * **段 1（アクセシビリティ）が空でも諦めないための道。**自分で画面を描くアプリは
 * 部品を何も名乗らないが、**人が読める文字は画面に出ている。**そこを読む。
 *
 * **読み違える前提で作る。**実測（2026-09-06）で `書きました` を `響きました` と読んだ。
 * ただし外れる方向は安全 —— 期待した文字が「見つからない」になり、人の目に回る。
 */

describe('parseOcr', () => {
  it('文字と位置を 1 行ずつ読む', () => {
    const stdout = ['保存\t120\t340', '保存しました\t80\t400'].join('\n');

    expect(parseOcr(stdout)).toEqual([
      { text: '保存', x: 120, y: 340 },
      { text: '保存しました', x: 80, y: 400 },
    ]);
  });

  /** **画面に出ていない名前**（Windows の UI Automation の HelpText・2026-12-17）。7 列目が `help`。 */
  it('7 列目が help の行は、画面に出ていない名前として印を付ける', () => {
    const [line] = parseOcr('保存\t100\t50\t40\t20\tButton\thelp\n');
    expect(line).toEqual({
      text: '保存',
      x: 100,
      y: 50,
      width: 40,
      height: 20,
      role: 'Button',
      hidden: true,
    });
  });

  it('半端な行は捨てる（欠けた値で触らない）', () => {
    expect(parseOcr('保存\t120')).toEqual([]);
    expect(parseOcr('')).toEqual([]);
    expect(parseOcr('保存\tあ\tい')).toEqual([]);
  });
});

describe('findInOcr', () => {
  const lines = [
    { text: '保存しました', x: 80, y: 400 },
    { text: '保存', x: 120, y: 340 },
  ];

  it('完全に一致するものを先に選ぶ', () => {
    expect(findInOcr(lines, '保存')).toEqual({ x: 120, y: 340 });
  });

  it('完全一致が無ければ、含むものを選ぶ', () => {
    expect(findInOcr(lines, '保存し')).toEqual({ x: 80, y: 400 });
  });

  it('見つからなければ undefined（座標へ降りる前に、人へ返すため）', () => {
    expect(findInOcr(lines, '削除')).toBeUndefined();
  });

  /**
   * OCR は空白や記号を混ぜて読む。**そこで落とすと、人は毎回シートを直すことになる。**
   * 実測で `1.引き受けること／引き受けないことー` のように余計な字が付いた。
   */
  it('空白の違いは気にしない', () => {
    expect(findInOcr([{ text: ' 保 存 ', x: 10, y: 20 }], '保存')).toEqual({ x: 10, y: 20 });
  });
});

/**
 * **部分一致は、いちばん小さいものを採る**（外部レビュー meta-taro/git-qa#11）。
 *
 * > `findInOcr` は最初に一致した行を採ります（`findInElements` は最小の要素を選ぶのに、
 * > ここは違う）。この画面では `実行` が状態表示の `クエリ未実行` に当たり得て、
 * > どちらが先に来るかは運です。
 *
 * **長い行にたまたま含まれる短い語を掴むのは、たいてい間違い。**
 * 段 1（AX）と段 2（OCR）で選び方が違うのも、そもそもおかしい。
 */
describe('findInOcr — 部分一致の選び方', () => {
  const at = (text: string, x: number, width: number): OcrLine => ({
    text,
    x,
    y: 10,
    width,
    height: 20,
  });

  /** ぴったり一致は無く、含むものが 2 つ。**小さいほうを採る。** */
  it('小さいほうを採る（先に並んでいる長い行を掴まない）', () => {
    const found = findInOcr([at('クエリ未実行', 0, 200), at('実行ボタン', 300, 60)], '実行');

    expect(found?.x).toBe(300);
  });

  /** **ぴったり一致が在れば、そちらが勝つ**（今までどおり）。 */
  it('ぴったり一致が優先', () => {
    const found = findInOcr([at('クエリ未実行', 0, 200), at('実行', 300, 40)], '実行');

    expect(found?.x).toBe(300);
  });

  it('どこにも無ければ、無いと言う', () => {
    expect(findInOcr([at('クエリ未実行', 0, 200)], '保存')).toBeUndefined();
  });
});

/**
 * **同じ名前が完全に一致して複数あるときは、いちばん小さいもの**（meta-taro/git-qa#42）。
 *
 * Windows の確認欄では、**窓（`Window`）とボタン（`Button`）が両方「開く」**という名前だった。
 * 最初に見つかった窓の真ん中を押していて、**確認欄が閉じなかった。**
 * 部分一致では #11 から最小を採っている。完全一致だけ「最初」だった。
 */
describe('findInOcr — 完全一致が複数あるとき', () => {
  it('窓とボタンが同じ名前なら、小さいほう（ボタン）を採る', () => {
    const found = findInOcr(
      [
        { text: '開く', x: 400, y: 300, width: 480, height: 240 },
        { text: '開く', x: 560, y: 390, width: 80, height: 28 },
      ],
      '開く',
    );

    expect(found).toEqual({ x: 560, y: 390, width: 80, height: 28 });
  });
});

/** **この欄の中に出る**（2026-12-16・束 C）。絵から読んだ行のうち、その文字を含む行の枠。 */
describe('ocrBoxes', () => {
  const lines: OcrLine[] = [
    { text: '保存しました', x: 80, y: 400, width: 200, height: 24 },
    { text: '保存', x: 120, y: 340 },
  ];

  it('文字を含む行の枠を返す。大きさの無い古い返りは返さない', () => {
    expect(ocrBoxes(lines, '保存')).toEqual([{ x: 80, y: 400, width: 200, height: 24 }]);
  });

  it('無ければ空', () => {
    expect(ocrBoxes(lines, '削除')).toEqual([]);
    expect(ocrBoxes(lines, '')).toEqual([]);
  });
});
