import { describe, expect, it } from 'vitest';

import { latestRunName } from '../src/latest-run.js';

/**
 * **朝に、ゆうべの実行を名前を覚えずに読む**（`pnpm report:run --latest`・2026-12-25）。
 * 夜に時刻で回した実行の名前（日時）は、朝の人には分からない。
 */
describe('latestRunName', () => {
  it('日時の名前のうち、いちばん新しいものを返す', () => {
    expect(latestRunName(['20261224-230000', '20261225-020000', '20261223-120000'])).toBe(
      '20261225-020000',
    );
  });

  it('日時の形でない名前（手で置いたフォルダ・隠しファイル）は数えない', () => {
    expect(latestRunName(['notes', '.DS_Store', '20261224-230000', 'zz-old'])).toBe(
      '20261224-230000',
    );
  });

  it('1 つも無ければ undefined', () => {
    expect(latestRunName([])).toBeUndefined();
    expect(latestRunName(['notes'])).toBeUndefined();
  });
});
