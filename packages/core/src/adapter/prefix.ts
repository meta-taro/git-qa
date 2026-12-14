/**
 * **名前の頭で 1 つに決める**（2026-12-14・12 月の改善案）。相手ごとの探し方（部品の名前・読めた文字）は
 * 違っても、「この頭で始まる名前が 1 つだけなら押し、無い・2 つ以上なら止まる」の決めは同じにする。
 * 空白は落として比べる（読めた文字は空白の入り方が揺れる）。
 */
export type PrefixPick =
  | { readonly state: 'one'; readonly name: string }
  | { readonly state: 'none' }
  | { readonly state: 'many'; readonly names: readonly string[] };

const squeeze = (value: string): string => value.replace(/\s+/g, '');

export function pickByPrefix(names: readonly string[], prefix: string): PrefixPick {
  const want = squeeze(prefix);
  if (want === '') return { state: 'none' };
  const hits = [...new Set(names.filter((name) => squeeze(name).startsWith(want)))];
  if (hits.length === 1) return { state: 'one', name: hits[0] as string };
  if (hits.length === 0) return { state: 'none' };
  return { state: 'many', names: hits };
}

/** 2 つ以上あったときの言い分。候補を並べ、頭を長く書けと言う。 */
export function manyByPrefixMessage(prefix: string, names: readonly string[]): string {
  const shown = names.slice(0, 5).map((one) => `「${one}」`);
  const more = names.length > 5 ? ` ほか ${String(names.length - 5)} 件` : '';
  return (
    `「${prefix}」で始まる名前が画面に ${String(names.length)} つあり、どれを押すか決められない: ` +
    `${shown.join('・')}${more}。頭をもう少し長く書いてください`
  );
}

export function noneByPrefixMessage(prefix: string): string {
  return `「${prefix}」で始まる名前が画面に無い`;
}
