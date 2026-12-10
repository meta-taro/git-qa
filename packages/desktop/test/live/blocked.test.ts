// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest';

import { MAIN_COLUMN_ID } from '../../src/columns.js';
import { renderColumns } from '../../src/render.js';
import { mountLiveView } from '../../src/live/view.js';
import { showLiveBlocked } from '../../src/live/blocked.js';

/**
 * **映像は流れているのに黒いまま、の理由を画面へ出す**（2026-12-09・主指標の計測で踏んだ）。
 *
 * アプリが撮影を禁じる画面（FLAG_SECURE）では黒い絵が流れ続ける。映像は止まっていないので
 * 「止まった理由」の道には乗らず、人は黒い枠の前で 1 件目を置けずに止まった。
 */
describe('showLiveBlocked', () => {
  let root: HTMLElement;

  beforeEach(() => {
    document.body.replaceChildren();
    root = document.createElement('div');
    document.body.append(root);
    renderColumns(root);
    mountLiveView(root, { width: 200, height: 400 });
  });

  it('理由を、映像の枠を消さずにその下へ出す', () => {
    showLiveBlocked(root, 'アプリ（com.example.app）がこの画面の撮影を禁じている（FLAG_SECURE）');

    expect(root.querySelector('.live-blocked')?.textContent).toContain('撮影を禁じている');
    // **枠は残す。**タブを替えれば同じ流れで映るので、消すと戻ってこない。
    expect(root.querySelector('.live-canvas')).not.toBeNull();
  });

  /** **映せるようになったら消す。**出したままだと、直っているのに直っていないように見える。 */
  it('映せるようになったら、消す', () => {
    showLiveBlocked(root, '撮影を禁じている');
    showLiveBlocked(root, undefined);

    expect(root.querySelector('.live-blocked')).toBeNull();
  });

  it('二重に出さない', () => {
    showLiveBlocked(root, 'あ');
    showLiveBlocked(root, 'い');

    expect(root.querySelectorAll('.live-blocked')).toHaveLength(1);
    expect(root.querySelector('.live-blocked')?.textContent).toContain('い');
  });

  it('案内より上に置く（黒い枠を見ている目のいちばん近く）', () => {
    const note = root.ownerDocument.createElement('p');
    note.className = 'live-note';
    root.querySelector(`[data-column-id="${MAIN_COLUMN_ID}"]`)?.append(note);

    showLiveBlocked(root, '撮影を禁じている');

    expect(note.previousElementSibling?.classList.contains('live-blocked')).toBe(true);
  });
});
