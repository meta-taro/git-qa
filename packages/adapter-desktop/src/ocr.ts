/**
 * 触れ方の**段 2** —— 絵から文字を読む（C55）。
 *
 * **段 1（アクセシビリティ）が空でも諦めないための道。**自分で画面を描くアプリは
 * 部品を何も名乗らないが、**人が読める文字は画面に出ている。**そこを読む。
 *
 * 読むのは **OS が持っている Vision**。外部の依存は足さない（C54 と同じ考え方）。
 * 呼び出しは `xcrun swiftc` で作った小さな実行ファイル 1 つ（`tools/ocr.swift`）。
 *
 * **読み違える前提で作る。**実測（2026-09-06）で `書きました` を `響きました` と読んだ。
 * ただし**外れる方向は安全** —— 期待した文字が「見つからない」になり、
 * `BLOCKED` か `FAIL` として人の目に回る。**通ってはいけないものが通る側には倒れない。**
 */

/** 読めた文字 1 つと、その真ん中（絵の中の画素）。 */
export interface OcrLine {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  /**
   * その文字の大きさ。**指す矢印を文字の外へ置くのに要る**
   * （2026-09-08・人の指摘。指すものに矢印が重なると読めない）。
   * **古い道具は返さない**ので、無いことがある。
   */
  readonly width?: number;
  readonly height?: number;
  /**
   * **要素の種類**（Windows の UI Automation の `ControlType`。`Button` / `Window` など・#42）。
   * 絵から読んだ文字には無い。
   */
  readonly role?: string;
  /**
   * **画面に出ていない名前**（Windows の UI Automation の HelpText・2026-12-17・12 月の改善案）。
   * 絵だけのボタンはツールチップの文にしか名前が無い。押す先を探すのには使うが、
   * **期待結果の判定（画面の文字）には混ぜない**（見えない字で「表示される」が通ってはいけない）。
   */
  readonly hidden?: true;
}

/** `文字<TAB>x<TAB>y` を 1 行ずつ読む。**半端な行は捨てる。** */
export function parseOcr(stdout: string): OcrLine[] {
  const found: OcrLine[] = [];
  for (const line of stdout.split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 3) continue;

    const text = parts[0] as string;
    const x = Number(parts[1]);
    const y = Number(parts[2]);
    if (text === '' || !Number.isFinite(x) || !Number.isFinite(y)) continue;

    // **大きさは無いことがある**（古い道具は 3 つしか返さない）。無くても捨てない。
    const width = Number(parts[3]);
    const height = Number(parts[4]);
    const size =
      Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
        ? { width, height }
        : {};

    // **種類は Windows の道具だけが返す**（6 列目・#42）。無くても捨てない。
    const role = (parts[5] ?? '').trim();
    // **7 列目 `help` は画面に出ていない名前**（Windows の HelpText）。
    const hidden = (parts[6] ?? '').trim() === 'help';
    found.push({
      text,
      x,
      y,
      ...size,
      ...(role === '' ? {} : { role }),
      ...(hidden ? { hidden: true as const } : {}),
    });
  }
  return found;
}

export interface Point {
  readonly x: number;
  readonly y: number;
  /** 見つけたものの大きさ。**無いことがある**（絵から読んだ道具が古い場合）。 */
  readonly width?: number;
  readonly height?: number;
}

/**
 * 空白を落として比べる。
 *
 * **OCR は空白を混ぜて読む。**そこで落とすと、人が毎回シートを直すことになる。
 * 実測で `保 存` のように字の間へ空白が入った。
 */
const squeeze = (value: string): string => value.replace(/\s+/g, '');

/** 読めた行の大きさ。**分からないものは、いちばん後ろへ回す。** */
const sizeOf = (line: OcrLine): number =>
  line.width === undefined || line.height === undefined
    ? Number.POSITIVE_INFINITY
    : line.width * line.height;

/** 読めた文字から触る場所を決める。完全一致を先に見て、無ければ**含むもののうち最小**。 */
/**
 * **その文字を含む行の枠**（2026-12-16・束 C「この欄の中に出る」）。絵の画素。
 * 大きさの無い古い返りの行は返さない（枠と比べられない）。
 */
export function ocrBoxes(
  lines: readonly OcrLine[],
  text: string,
): { x: number; y: number; width: number; height: number }[] {
  if (text === '') return [];
  const found: { x: number; y: number; width: number; height: number }[] = [];
  for (const line of lines) {
    if (!line.text.includes(text)) continue;
    if (line.width === undefined || line.height === undefined) continue;
    if (line.width <= 0 || line.height <= 0) continue;
    found.push({ x: line.x, y: line.y, width: line.width, height: line.height });
  }
  return found;
}

export function findInOcr(lines: readonly OcrLine[], ref: string): Point | undefined {
  const [best] = matchesInOcr(lines, ref);
  if (best === undefined) return undefined;
  return {
    x: best.x,
    y: best.y,
    ...(best.width === undefined ? {} : { width: best.width }),
    ...(best.height === undefined ? {} : { height: best.height }),
  };
}

/**
 * 当たった行を、**採る順に**並べて返す（#42）。先頭が {@link findInOcr} の答え。
 *
 * **候補が何個あって、どれを採ったか**を証跡に書くために、全部を返す口を分けてある。
 * 完全一致があれば完全一致だけ、無ければ部分一致。どちらも小さい順。
 */
/** 空白を落として、**名前が完全に一致するか**（#42）。 */
export function isExactOcrMatch(line: OcrLine, ref: string): boolean {
  return squeeze(line.text) === squeeze(ref);
}

export function matchesInOcr(lines: readonly OcrLine[], ref: string): OcrLine[] {
  const want = squeeze(ref);

  /**
   * **完全一致が複数あるときも、いちばん小さいもの**（meta-taro/git-qa#42）。
   *
   * Windows の確認欄で、**窓とボタンが両方「開く」**という名前だった。最初に見つかった
   * 窓の真ん中を押していて、確認欄が閉じなかった。**押したいのは、たいてい小さいほう。**
   * 並んだら先に出たほう（`sort` は安定なので、並びは崩れない）。
   */
  const exact = lines
    .filter((line) => squeeze(line.text) === want)
    .sort((a, b) => sizeOf(a) - sizeOf(b));
  if (exact.length > 0) return exact;

  /**
   * **いちばん小さいものを採る**（外部レビュー meta-taro/git-qa#11）。
   *
   * 前は**最初に一致した行**だった。段 1（`findInElements`）は最小を選ぶのに、
   * ここだけ違っていた。実例では「実行」が状態表示の「クエリ未実行」に当たり得て、
   * **どちらが先に来るかは運**だった。
   *
   * **長い行にたまたま含まれる短い語を掴むのは、たいてい間違い。**
   */
  return lines
    .filter((line) => squeeze(line.text).includes(want))
    .sort((a, b) => sizeOf(a) - sizeOf(b));
}
