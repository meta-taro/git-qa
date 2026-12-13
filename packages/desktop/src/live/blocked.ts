import { MAIN_COLUMN_ID } from '../columns.js';

/**
 * **映像は流れているのに黒いまま、の理由を画面へ出す**（2026-12-09・主指標の計測で踏んだ）。
 *
 * アプリが撮影を禁じる画面（Android の FLAG_SECURE）では、映像は止まらずに**黒い絵が流れ続ける。**
 * 止まっていないので「映像が止まった理由」（`showLiveViewError`）の道には乗らず、
 * 人は黒い枠の前で 1 件目の判定を置けずに止まった。
 *
 * **映像の枠は消さない。**人がタブを替えれば、同じ流れで本物の画面が映る。
 * 枠の下に理由を置き、**映せるようになったら消す**（出したままだと、直っているのに直っていないように見える）。
 */
export function showLiveBlocked(root: HTMLElement, message: string | undefined): void {
  const column = root.querySelector<HTMLElement>(`[data-column-id="${MAIN_COLUMN_ID}"]`);
  if (column === null) return;

  const existing = column.querySelector<HTMLElement>('.live-blocked');
  if (message === undefined) {
    existing?.remove();
    return;
  }
  if (existing !== null) {
    existing.textContent = message;
    return;
  }

  const said = root.ownerDocument.createElement('p');
  said.className = 'live-blocked';
  said.textContent = message;
  // 映像のすぐ下。**届かなかった理由や案内より上** —— 黒い枠を見ている目のいちばん近くに。
  //
  // **枠の直後に差す**（2026-12-13・エミュレータで実測）。列の末尾に足すと、文字を打ち込む帯の下
  // ＝画面の外（流した先）に出て、人は黒い枠を見たまま理由に気づけなかった。
  const stage = column.querySelector<HTMLElement>('.live-stage');
  if (stage !== null) {
    stage.after(said);
    return;
  }
  const below =
    column.querySelector<HTMLElement>('.live-input-error') ??
    column.querySelector<HTMLElement>('.live-note');
  if (below !== null) below.before(said);
  else column.append(said);
}
