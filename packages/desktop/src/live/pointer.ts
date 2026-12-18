import type { Pointing } from '@git-qa/core/session';

import { MAIN_COLUMN_ID } from '../columns.js';
import { screenPoint } from '../session/touch.js';

/**
 * **「ここ、ここ」と指す矢印**（要望シート No.1・2026-09-04）。
 *
 * > ある場所に矢印うにうにしたり、該当箇所四角く案内したりできますかね？
 * > ずっと四角があると、ちゃんとみれないのでゆっくり点滅するとか。
 * > まぁ赤い矢印がここ、ここ🎵みたいにゆれてるほうがいいか。
 *
 * **肝は「ずっと出ていると、ちゃんと見れない」。**
 * 出しっぱなしにせず、指す場所が消えたら消す。**揺らして目を引き、映像は隠さない。**
 */

/**
 * 矢印 1 つが要る余地（映像の中の画素）。**これより端に寄っていたら、斜めにしない。**
 * 矢印を大きくしたので、要る余地も広げた（2026-09-08）。
 */
const ARROW_ROOM = 38;

/**
 * どこを、どの向きから指すか。
 *
 * **斜めから指す**（2026-09-08・人の要望）。左上の角を狙う。
 * ただし**映像の外へはみ出すなら横向きに落とす**（同日・人の判断。
 * 見切れるくらいなら横向きのままでよい）。**見切れた矢印は、どこを指しているか
 * 分からない。**
 *
 * 大きさが分からなければ斜めにしない —— **角が分からないので、狙いが定まらない。**
 */
function aimFor(at: Pointing): { x: number; y: number; diagonal: boolean } {
  if (at.width === undefined || at.height === undefined) {
    return { x: at.x, y: at.y, diagonal: false };
  }

  const left = at.x - at.width / 2;
  const top = at.y - at.height / 2;
  const roomAbove = top - ARROW_ROOM >= 0;
  const roomLeft = left - ARROW_ROOM >= 0;

  if (roomAbove && roomLeft) return { x: left, y: top, diagonal: true };
  return { x: left, y: at.y, diagonal: false };
}

/** 指している所を 1 つだけ置く。**同じ所なら置き直さない**（揺れが途切れる）。 */
export function showPointer(root: HTMLElement, at: Pointing | undefined): void {
  const column = root.querySelector<HTMLElement>(`[data-column-id="${MAIN_COLUMN_ID}"]`);
  if (column === null) return;

  const existing = column.querySelector<HTMLElement>('.live-pointer');
  const framed = column.querySelector<HTMLElement>('.live-frame');
  if (at === undefined) {
    existing?.remove();
    framed?.remove();
    return;
  }

  const canvas = column.querySelector<HTMLCanvasElement>('.live-canvas');
  if (canvas === null) return;

  /**
   * **指すものの外へ置く**（2026-09-08・人の指摘。指すものに矢印が重なると読めない）。
   *
   * 座標は指すものの**中心**なので、そこへ矢印の先端を置くと、文字の上に載る。
   * 大きさが分かっているなら**角**へずらす。分からなければ点をそのまま指す
   * （**当て推量で離すと、別のものを指す**）。
   */
  const aim = aimFor(at);

  const rect = canvas.getBoundingClientRect();
  const on = screenPoint({
    x: aim.x,
    y: aim.y,
    rect,
    canvas: { width: at.screen.x, height: at.screen.y },
  });
  // 測れないなら指さない。**見当違いの所を指すより、指さないほうがよい。**
  if (on === undefined) {
    existing?.remove();
    return;
  }

  /**
   * **枠の大きさも混ぜる**（外部レビュー meta-taro/git-qa#15）。
   *
   * > 窓を横に広げたり縮めたりすると、矢印が指していた場所からずれます。
   *
   * 矢印は**このときの枠**から画素位置を出して、絶対位置で置く。枠が変われば答えも変わる。
   * ところが `key` が相手の窓の中の座標だけだと、**窓を変えても `key` は変わらない** ——
   * **揺れを途切れさせないための番人が、位置直しまで止めていた。**
   */
  // 枠の中の座標へ置く（column を基準にする）。
  const box = column.getBoundingClientRect();
  const doc = root.ownerDocument;

  /**
   * **枠は毎回、在ることを確かめる**（2026-09-24・実物で人が見つけた）。
   *
   * 4 番のとき、枠が**一瞬しか出ない**、という指摘。
   *
   * 矢印は「同じ所なら置き直さない」（揺れが途切れるため）。
   * **その見張りが、枠まで止めていた** —— **誰かが枠を消すと、二度と戻らなかった。**
   * **枠は揺れない**ので、置き直しても困らない。
   */
  if (at.width !== undefined && at.height !== undefined) {
    const topLeft = screenPoint({
      x: at.x - at.width / 2,
      y: at.y - at.height / 2,
      rect,
      canvas: { width: at.screen.x, height: at.screen.y },
    });
    const bottomRight = screenPoint({
      x: at.x + at.width / 2,
      y: at.y + at.height / 2,
      rect,
      canvas: { width: at.screen.x, height: at.screen.y },
    });
    if (topLeft !== undefined && bottomRight !== undefined) {
      const left = Math.round(topLeft.x - box.left);
      const top = Math.round(topLeft.y - box.top);
      const width = Math.max(2, Math.round(bottomRight.x - topLeft.x));
      const height = Math.max(2, Math.round(bottomRight.y - topLeft.y));
      const want = [left, top, width, height].join(',');

      // 同じ形で既に在るなら、置き直さない（点滅を最初から始めない）。
      if (framed === null || framed.dataset['box'] !== want) {
        framed?.remove();
        const frameMark = doc.createElement('div');
        frameMark.className = 'live-frame';
        frameMark.setAttribute('aria-hidden', 'true');
        frameMark.dataset['box'] = want;
        frameMark.style.left = `${String(left)}px`;
        frameMark.style.top = `${String(top)}px`;
        frameMark.style.width = `${String(width)}px`;
        frameMark.style.height = `${String(height)}px`;
        column.append(frameMark);
      }
    }
  } else {
    // **大きさが分からなければ囲まない。**前の枠も残さない（別のものを囲む）。
    framed?.remove();
  }

  const frame = `${String(Math.round(rect.width))}x${String(Math.round(rect.height))}`;
  const key = `${String(Math.round(aim.x))},${String(Math.round(aim.y))},${at.label ?? ''},${frame}`;
  // **同じ所・同じ枠なら、置き直さない。**置き直すと揺れが最初から始まる。
  if (existing !== null && existing.dataset['at'] === key) return;
  existing?.remove();

  const mark = doc.createElement('div');
  mark.className = aim.diagonal ? 'live-pointer is-diagonal' : 'live-pointer';
  mark.dataset['at'] = key;
  // **飾りなので読み上げない**（2026-12-18・アクセシビリティ）。どこを押したかは足跡の文で残る。
  mark.setAttribute('aria-hidden', 'true');
  mark.style.left = `${String(Math.round(on.x - box.left))}px`;
  mark.style.top = `${String(Math.round(on.y - box.top))}px`;

  /**
   * 傾ける層と、揺らす層を分ける。
   * **CSS の animation は transform をまるごと置き換える**ので、
   * 同じ層で傾けて揺らすと、傾きが消える。
   */
  const tilt = doc.createElement('span');
  tilt.className = 'live-pointer-tilt';

  const arrow = doc.createElement('span');
  arrow.className = 'live-pointer-arrow';
  // **矢印は文字で描く。**絵を足すと、色と形の方針（DESIGN.md）を私が先回りして決めることになる。
  arrow.textContent = '➤';
  tilt.append(arrow);
  mark.append(tilt);

  /**
   * **名前の札は置かない**（2026-09-08・人の指摘。矢印はよいが、赤い一覧は邪魔だった）。
   *
   * 一度は映像の上に札を出したが、**指したい所の手前を札が覆った。**
   * 「ずっと出ていると、ちゃんと見れない」という最初の要望と同じ話だった。
   * 名前（`at.label`）は状態には残してある。**映像の外へ出すなら、そこから使える。**
   */

  column.append(mark);
}
