import type { ElementKind } from './types.js';

/** 種類の言い方（#42）。止まるときの文に使う。**Android と iPhone で同じ文**（2026-12-15）。 */
const KIND_LABEL: Readonly<Record<ElementKind, string>> = {
  button: 'ボタン',
  link: 'リンク',
  menuitem: 'メニュー',
  tab: 'タブ',
  checkbox: 'チェックボックス',
  cell: 'セル',
};

/** 種類を人の言い方で（`button` → `ボタン`）。 */
export function kindLabel(kind: ElementKind): string {
  return KIND_LABEL[kind];
}

/**
 * **種類で絞って見つからなかったときの文。**種類を言い、名前だけで探す書き方を案内する
 * （種類を黙って捨てて名前だけで押すと、別のものを押しかねない）。
 */
export function noneByKindMessage(ref: string, kind: ElementKind): string {
  return `画面に「${ref}」という${kindLabel(kind)}が見つからない（種類を書かずに「${ref}」をタップする、と書けば名前だけで探す）`;
}
