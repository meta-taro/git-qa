import { AdapterError } from './errors.js';

/**
 * **部品の左上からの座標を、画面の点にする**（2026-12-17・12 月の改善案 D）。
 *
 * `「キャンバス」の中を (10,10) から (200,120) へなぞる` の `(10,10)` を、相手が見つけた枠に足す。
 * 単位の換算（CSS px・画素・ポイント）は相手の仕事。ここは**足し算と「枠の中か」**だけ。
 * 枠の外は undefined —— 当てずっぽうで別の所を押すと、押していないのに通ったように見える（C20）。
 */
export interface WithinBox {
  /** 枠の左上。 */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface WithinPoint {
  readonly x: number;
  readonly y: number;
}

/** 真ん中と大きさで見つけた枠（ウェブ・デスクトップ・iPhone の見つけ方）。大きさが無いこともある。 */
export interface WithinCenter {
  readonly x: number;
  readonly y: number;
  readonly width?: number;
  readonly height?: number;
}

export function pointWithin(box: WithinBox, at: WithinPoint): WithinPoint | undefined {
  if (at.x < 0 || at.y < 0 || at.x > box.width || at.y > box.height) return undefined;
  return { x: box.x + at.x, y: box.y + at.y };
}

/** 真ん中と大きさから左上を出して足す。大きさが無ければ undefined。 */
export function pointWithinCenter(center: WithinCenter, at: WithinPoint): WithinPoint | undefined {
  if (center.width === undefined || center.height === undefined) return undefined;
  const box = {
    x: center.x - center.width / 2,
    y: center.y - center.height / 2,
    width: center.width,
    height: center.height,
  };
  const found = pointWithin(box, at);
  return found === undefined ? undefined : { x: Math.round(found.x), y: Math.round(found.y) };
}

/**
 * 相手が見つけた枠（真ん中と大きさ）に `within` の座標を足す。**外れたら、その理由で止まる。**
 * ウェブ・デスクトップ・iPhone の `resolvePoint` が同じ文で止まるように、ここに 1 つ置く。
 */
export function resolveWithinCenter(
  kind: string,
  ref: { readonly ref: string; readonly x: number; readonly y: number },
  center: WithinCenter,
): WithinPoint {
  const at = pointWithinCenter(center, ref);
  if (at !== undefined) return at;
  if (center.width === undefined || center.height === undefined) {
    throw new AdapterError(kind, noBoxMessage(ref.ref));
  }
  throw new AdapterError(
    kind,
    outsideBoxMessage(ref.ref, ref, { x: 0, y: 0, width: center.width, height: center.height }),
  );
}

/** 枠の外を指した。**枠の大きさを言う**ので、シートの座標を直せる。 */
export function outsideBoxMessage(ref: string, at: WithinPoint, box: WithinBox): string {
  return (
    `「${ref}」の中の (${String(at.x)},${String(at.y)}) は枠の外（枠は 幅 ${String(Math.round(box.width))} × 高さ ${String(Math.round(box.height))}）。` +
    '座標は部品の左上を (0,0) とした、枠の中の値で書いてください'
  );
}

/** 名前は見つかったが、枠の大きさが取れない（絵から読んだ文字だけ・古い端末）。 */
export function noBoxMessage(ref: string): string {
  return (
    `「${ref}」は見つかったが、枠の大きさが分からないので中の座標を決められない` +
    '（部品の木に無く、絵から読んだ文字だけで見つけた）。名前で押せる部品を指してください'
  );
}
