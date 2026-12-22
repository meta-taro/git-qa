import type { AxElement } from '../ax.js';
import type { OcrLine } from '../ocr.js';

/**
 * **Windows の道具の行を、mac の段 1（AX）と同じ形に直す**（2026-12-22・束 C の Windows の残り）。
 *
 * 「欄の中に出る」「ボタンの字は除く」「伏せる」の判定は mac の段 1 で作ってある（`ax.ts`）。
 * Windows の道具は UI Automation の Name・値と、その枠と ControlType を返すので、**同じ判定にそのまま渡せる**。
 *
 * - 座標：道具は**中心**で返す。段 1 は**左上**。ここで直す（どちらも画面の画素・拡大表示は道具が実寸で読む）。
 * - 種類：ControlType を、判定が知っている AX の role の名前に置き換える。知らないものは `AX` を付けるだけ。
 * - 親子：道具の行は平らで、親を言わない。**枠が包んでいるものを先祖とみなす**
 *   （ボタンの字がボタンの枠の中に在る、で足りる。枠の外にはみ出す子は拾えない）。
 * - **画面に出ていない名前（HelpText・`hidden`）と、大きさの無い行は入れない**（判定にも塗りにも使えない）。
 */
export function asAxElements(lines: readonly OcrLine[]): AxElement[] {
  const shaped = lines.flatMap((line) => {
    if (line.hidden === true) return [];
    const { width, height } = line;
    if (width === undefined || height === undefined || width <= 0 || height <= 0) return [];
    return [
      {
        role: axRole(line.role),
        name: line.text,
        x: line.x - width / 2,
        y: line.y - height / 2,
        width,
        height,
      },
    ];
  });
  return shaped.map((el) => ({
    ...el,
    ancestors: shaped
      .filter((other) => other !== el && encloses(other, el) && !sameBox(other, el))
      .sort((a, b) => a.width * a.height - b.width * b.height)
      .map((other) => other.role),
  }));
}

const AX_ROLE_OF: Readonly<Record<string, string>> = {
  Button: 'AXButton',
  SplitButton: 'AXMenuButton',
  Hyperlink: 'AXLink',
  MenuItem: 'AXMenuItem',
  TabItem: 'AXTab',
  CheckBox: 'AXCheckBox',
  DataItem: 'AXCell',
  Edit: 'AXTextField',
  ComboBox: 'AXComboBox',
  Document: 'AXTextArea',
};

function axRole(controlType: string | undefined): string {
  if (controlType === undefined || controlType === '') return 'AXUnknown';
  return AX_ROLE_OF[controlType] ?? `AX${controlType}`;
}

type Rect = Pick<AxElement, 'x' | 'y' | 'width' | 'height'>;

const encloses = (outer: Rect, inner: Rect): boolean =>
  outer.x <= inner.x &&
  outer.y <= inner.y &&
  outer.x + outer.width >= inner.x + inner.width &&
  outer.y + outer.height >= inner.y + inner.height;

/** 同じ枠（Name と値の行のように、1 つの部品から出た行）は親子にしない。 */
const sameBox = (a: Rect, b: Rect): boolean =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
