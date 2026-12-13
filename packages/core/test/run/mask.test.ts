import { describe, expect, it } from 'vitest';

import { MASK_KEY, sheetMaskedFields } from '../../src/run/mask.js';

/**
 * **伏せる欄をシートの見出しで宣言する**（2026-12-13・3 席から同じ要望）。
 *
 * 秘密の値はシートに書けない。書けるのは**欄の名前**だけ。
 * `# 伏せる: 氏名, メールアドレス` と書くと、残る絵でその欄が黒く塗られる。
 */
describe('sheetMaskedFields', () => {
  it('見出しが無ければ、伏せる欄は無い', () => {
    expect(sheetMaskedFields({})).toEqual([]);
  });

  it('読点とコンマのどちらでも区切れる・前後の空白は落とす', () => {
    expect(sheetMaskedFields({ [MASK_KEY]: ' 氏名 ,メールアドレス、 電話番号 ' })).toEqual([
      '氏名',
      'メールアドレス',
      '電話番号',
    ]);
  });

  /** 空欄で「伏せる欄が在る」と読ませない。 */
  it('空白だけ・空の区切りは、書いていないのと同じ', () => {
    expect(sheetMaskedFields({ [MASK_KEY]: '  ' })).toEqual([]);
    expect(sheetMaskedFields({ [MASK_KEY]: '氏名,,、' })).toEqual(['氏名']);
  });

  it('同じ名前を 2 度書いても 1 つに数える', () => {
    expect(sheetMaskedFields({ [MASK_KEY]: '氏名、氏名' })).toEqual(['氏名']);
  });
});
