/**
 * **伏せる欄を、シートの見出しで宣言する**（2026-12-13）。
 *
 * 12 月の改善案で 3 つの席が同じことを言った：**秘密の値が証跡の絵に残る。**
 * 氏名・メールアドレス・更新用の URL を打つ行は、判定の絵にその値が写る。
 * 証跡を git に入れたい席ほど、これで入れられない。
 *
 * 秘密の値はシートに書けない。書けるのは**欄の名前**だけ。
 * `# 伏せる: 氏名, メールアドレス` と書くと、残る絵でその欄の枠が黒く塗られ、
 * 塗った場所が `run.json` に残る（読む人が「ここは伏せた」と分かる）。
 *
 * **塗れないなら、絵を残さない。**伏せると書いた人は、伏せた絵が残ることを前提に
 * 証跡を置く。塗れないまま残すのは、黙って約束を破るのと同じ。
 */

export const MASK_KEY = '伏せる';

/** 見出しに書かれた欄の名前。無ければ空。 */
export function sheetMaskedFields(meta: Record<string, string>): string[] {
  const said = meta[MASK_KEY];
  if (said === undefined) return [];
  const names = said
    .split(/[,、]/)
    .map((name) => name.trim())
    .filter((name) => name !== '');
  return [...new Set(names)];
}
