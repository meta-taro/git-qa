/**
 * **文字と地のコントラスト比**（WCAG 2.2 の式・2026-12-18 アクセシビリティ）。
 * CSS の色の名前（`--text` など）を読み、AA（本文 4.5）に届くかを数で見る。
 * 見た目は人が決める領域なので、**ここは色を決めない。決めた色が読めるかだけを見る。**
 */

/** `--name: value;` を拾う。同じ名前が 2 度あれば後のもの。 */
export function readTokens(block: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const m of block.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    tokens.set(m[1] ?? '', (m[2] ?? '').trim());
  }
  return tokens;
}

/** 最初の `selector {` から、対になる `}` までの中身。 */
export function blockOf(css: string, selector: string): string {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`見つからない: ${selector}`);
  let depth = 0;
  for (let i = css.indexOf('{', start); i < css.length; i += 1) {
    if (css[i] === '{') depth += 1;
    if (css[i] === '}') {
      depth -= 1;
      if (depth === 0) return css.slice(start, i + 1);
    }
  }
  throw new Error(`閉じていない: ${selector}`);
}

type Rgb = readonly [number, number, number];

/**
 * 色を RGB に。**OS の色は明るい配色の既定**（`Canvas` = 白・`CanvasText` = 黒）で数える。
 * `color-mix(in srgb, A N%, B)` と `var(--x)` を解く。透ける色（rgba）は地が決まらないので扱わない。
 */
export function resolve(value: string, tokens: Map<string, string>, depth = 0): Rgb {
  if (depth > 8) throw new Error(`解けない: ${value}`);
  const v = value.trim();
  if (v === 'Canvas') return [255, 255, 255];
  if (v === 'CanvasText') return [0, 0, 0];
  const hex = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex) {
    const h = hex[1] ?? '';
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as unknown as Rgb;
  }
  const ref = /^var\(--([a-z0-9-]+)\)$/.exec(v);
  if (ref) {
    const next = tokens.get(ref[1] ?? '');
    if (next === undefined) throw new Error(`無い色: ${v}`);
    return resolve(next, tokens, depth + 1);
  }
  const mix = /^color-mix\(in srgb,\s*(.+?)\s+(\d+(?:\.\d+)?)%,\s*(.+)\)$/.exec(v);
  if (mix) {
    const a = resolve(mix[1] ?? '', tokens, depth + 1);
    const b = resolve(mix[3] ?? '', tokens, depth + 1);
    const p = Number(mix[2]) / 100;
    return [0, 1, 2].map((i) =>
      Math.round((a[i] ?? 0) * p + (b[i] ?? 0) * (1 - p)),
    ) as unknown as Rgb;
  }
  throw new Error(`この検査では読めない色: ${v}`);
}

function luminance(rgb: Rgb): number {
  const f = (c: number): number => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** 文字の色 × 地の色で、AA に届かない組を並べる（空なら全部届いている）。 */
export function shortPairs(
  tokens: Map<string, string>,
  texts: readonly string[],
  grounds: readonly string[],
  minimum = 4.5,
): string[] {
  const short: string[] = [];
  for (const text of texts) {
    for (const ground of grounds) {
      const ratio = contrast(
        resolve(`var(--${text})`, tokens),
        resolve(`var(--${ground})`, tokens),
      );
      if (ratio < minimum) short.push(`--${text} on --${ground}: ${ratio.toFixed(2)}`);
    }
  }
  return short;
}
