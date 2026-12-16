/**
 * 触れ方の**段 1** —— アクセシビリティ（C55）。
 *
 * 名前で触れるので、シートに「「保存」をクリックする」とそのまま書ける。
 * 実測（2026-09-06）: 窓 1 つで **793 ms**。
 *
 * **段 1 が空でも諦めない。**アプリが自分で画面を描いていると、ここには何も出てこない。
 * その先は絵から文字を読む（`ocr.ts`）。**アプリの作りで線を引かない。**
 */

/**
 * **中身を出してもらう。**
 *
 * Electron / Chromium は、支援技術に聞かれるまで木を作らない。
 * 作っていない間は段 1 が `group` だけになり、押すと `-25211`
 * （補助アクセスは許可されません）が返る。**許可はあるのに、その文言で返る。**
 * 2026-09-07、Electron のアプリでここに嵌まった。
 *
 * この属性を持たないアプリでは失敗する。**呼び側で握り潰す**（下記の理由つき）。
 */
export function manualAccessibilityScript(app: string): string {
  return (
    `tell application "System Events" to tell process ${JSON.stringify(app)} ` +
    'to set value of attribute "AXManualAccessibility" to true'
  );
}

/** 画面に出ている部品 1 つ。位置と大きさは、触る場所を決めるのに要る。 */
import type { Box, ElementKind } from '@git-qa/core';

export interface AxElement {
  readonly role: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /**
   * **先祖の role（近い順）**（2026-12-17・束 C「ボタンの字は除く」）。一覧は平らなので、
   * ボタンの中の字（Electron・ウェブの中身の `AXStaticText`）を知るにはこれが要る。古い行には無い。
   */
  readonly ancestors?: readonly string[];
}

/**
 * どこまで潜るか。**深すぎると遅くなる**（実測 793 ms は 4 段のとき）。
 *
 * **6 では WebView のアプリに届かなかった**（外部レビュー meta-taro/git-qa#11）。
 *
 * > 窓 → AXGroup → AXScrollArea → AXWebArea → … と潜るので、
 * > WebView を使うアプリは素の AppKit より 2〜3 段深くなります。
 *
 * 実例では**操作できる部品が全部 深さ 7** に並び、6 で届いていたのは一覧だけだった。
 * **押したいものが軒並み 1 段外**という、いちばん気づきにくい外し方。
 *
 * **12 にしたのは測った結果**（2026-09-14・実物 2 つ）。
 *
 * ```
 * 素の作りのアプリ  深さ 9 で足りる 3.3 秒 → 12 でも 3.35 秒（木が浅いので変わらない）
 * WebView のアプリ  深さ 9 では足りない   → 12 で全部見える（+1.5 秒）
 * ```
 *
 * **木が浅い相手では、上げても費用がかからない。**深い相手でだけ払う。
 */
const DEFAULT_DEPTH = 12;

/**
 * どこまで潜るか。**環境変数で上げられる。**
 *
 * 9 でも届かないアプリが出たときに、**配り直さずに試せる**ようにしておく。
 * 深くすると遅くなるので、**既定は上げない。**
 */
export function axDepth(env: NodeJS.ProcessEnv = process.env): number {
  const said = Number(env['GIT_QA_AX_DEPTH']);
  return Number.isInteger(said) && said > 0 && said <= 40 ? said : DEFAULT_DEPTH;
}

/**
 * **同じ木を、osascript を通さずに読む**（`git-qa-input tree`）。
 *
 * `axScript` は System Events（Apple Event）越しなので、まとめて取る形にしても
 * **1.7〜3.0 秒**かかる（2026-09-15・実物 2 つ）。道具は AX の C の口を直に叩くので、
 * 同じ木を同じ深さで読んで、**同じ形**（タブ区切りと打ち切りの印）で返す。
 *
 * **形を揃えるのが要点。**揃えてあるので `parseElements` / `wasCutOff` が両方に効き、
 * 道具が無い機械では、そのまま osascript の道へ落とせる。
 */
export function axTreeArgs(pid: number, env: NodeJS.ProcessEnv = process.env): readonly string[] {
  return ['tree', String(Math.round(pid)), String(axDepth(env))];
}

/**
 * 深さで打ち切ったことの印。
 *
 * **「無い」と「届かなかった」を分ける。**分けないと、読んだ人は
 * 「名前が違うのだろう」と思って別の名前を試す —— 実際にそうなった（#11）。
 *
 * 部品の行はタブ区切りなので、**タブを含まない 1 語**にしてある（混ざらない）。
 */
export const DEPTH_CUT = '<深さで打ち切り>';

/**
 * 見つからなかったことを、人へ伝える。
 *
 * **「無い」と「届かなかった」を分ける**（外部レビュー meta-taro/git-qa#11）。
 * 分けないと、読んだ人は「名前が違うのだろう」と思って別の名前を試す ——
 * **実際にそうなった。**
 */
export function missingElementMessage(
  ref: string,
  cutOff: boolean,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const head = `画面に見つからない要素: ${JSON.stringify(ref)}`;
  if (!cutOff) return head;

  return (
    `${head}。ただし**深さ ${String(axDepth(env))} で打ち切っている**ので、` +
    'その先に在るかもしれません。`GIT_QA_AX_DEPTH` を大きくすると、もっと潜ります'
  );
}

/** 深さで打ち切られたか。**印が在れば、見ていない部品がある。** */
export function wasCutOff(stdout: string): boolean {
  return stdout.split('\n').some((line) => line.trim() === DEPTH_CUT);
}

/**
 * 窓の中の部品を並べる JXA。
 *
 * **アプリ名をそのまま埋め込まない**（product-baseline §21）。`JSON.stringify` で閉じる。
 * 読めない部品は飛ばす —— **1 つ読めないだけで一覧ごと落とさない。**
 */
export function axScript(app: string, env: NodeJS.ProcessEnv = process.env): string {
  const maxDepth = axDepth(env);
  return [
    `var want = ${JSON.stringify(app)};`,
    'var se = Application("System Events");',
    'if (!se.processes[want].exists()) { "missing value" } else {',
    '  var win = se.processes[want].windows[0];',
    '  var out = [];',
    '  var cut = false;',
    // 7 つ目の欄に、先祖の role を近い順に `,` 区切りで出す（ボタンの中の字を知るため・2026-12-17）。
    '  function walk(el, depth, ancestors) {',
    // **親ごとにまとめて取る。**1 つずつ聞くと、部品の数だけ往復する
    // （実物で 11.6 秒 → 7.1 秒・2026-09-14）。
    '    var kids;',
    '    try { kids = el.uiElements(); } catch (e) { return; }',
    '    if (kids.length === 0) return;',
    `    if (depth > ${String(maxDepth)}) { cut = true; return; }`,
    '    var names = [], roles = [], poss = [], sizes = [], descs = [], vals = [];',
    '    try { names = el.uiElements.name(); } catch (e) { }',
    '    try { roles = el.uiElements.role(); } catch (e) { }',
    '    try { poss  = el.uiElements.position(); } catch (e) { }',
    '    try { sizes = el.uiElements.size(); } catch (e) { }',
    '    try { descs = el.uiElements.description(); } catch (e) { }',
    // 名前も説明も無い部品は、値を見る（テキスト欄の中身はここに入る）。
    '    try { vals  = el.uiElements.value(); } catch (e) { }',
    '    for (var i = 0; i < kids.length; i++) {',
    '      var name = names[i] || descs[i] || vals[i];',
    '      var p = poss[i], s = sizes[i];',
    '      if (typeof name === "string" && name !== "" && p && s) {',
    '        out.push([roles[i], name, p[0], p[1], s[0], s[1], ancestors].join("\\t"));',
    '      }',
    '      walk(kids[i], depth + 1, ancestors === "" ? String(roles[i]) : roles[i] + "," + ancestors);',
    '    }',
    '  }',
    '  try { walk(win, 0, ""); } catch (e) { /* 窓が閉じられた等。取れた分を返す */ }',
    `  if (cut) out.push(${JSON.stringify(DEPTH_CUT)});`,
    '  out.join("\\n");',
    '}',
  ].join('\n');
}

/** 1 行 1 部品として読む。**半端な行は捨てる**（欠けた値で触らない）。 */
export function parseElements(stdout: string): AxElement[] {
  const found: AxElement[] = [];
  for (const line of stdout.split('\n')) {
    const parts = line.split('\t');
    if (parts.length < 6) continue;

    const [role, name] = parts as [string, string, string, string, string, string];
    const numbers = parts.slice(2, 6).map(Number);
    if (numbers.some((n) => !Number.isFinite(n))) continue;

    const [x, y, width, height] = numbers as [number, number, number, number];
    // 名前で触るための一覧なので、名前の無いものは持たない。
    if (name.trim() === '') continue;
    // **見えない部品は触らない。**大きさが無いものを押しても何も起きない。
    if (width <= 0 || height <= 0) continue;

    // 7 つ目の欄（先祖の role）は新しい形にだけ在る。古い 6 欄の行はそのまま読む。
    const chain = parts[6];
    found.push({
      role,
      name: name.trim(),
      x,
      y,
      width,
      height,
      ...(chain === undefined ? {} : { ancestors: chain.split(',').filter((r) => r !== '') }),
    });
  }
  return found;
}

export interface Point {
  readonly x: number;
  readonly y: number;
  /** 見つけたものの大きさ。**指す矢印を、その外へ置くのに要る。** */
  readonly width?: number;
  readonly height?: number;
}

/** 真ん中と、その大きさ。**大きさは、指す矢印を外へ置くのに要る。** */
const center = (el: AxElement): Point => ({
  x: Math.round(el.x + el.width / 2),
  y: Math.round(el.y + el.height / 2),
  width: el.width,
  height: el.height,
});

/**
 * 名前から触る場所を決める。
 *
 * 完全一致を先に見て、無ければ含むもの。**含むときは小さいほうを選ぶ**
 * —— 大きい親を押すと、別の所が反応する。
 */
export function findInElements(elements: readonly AxElement[], ref: string): Point | undefined {
  const exact = elements.find((el) => el.name === ref);
  if (exact !== undefined) return center(exact);

  const partial = elements
    .filter((el) => el.name.includes(ref))
    .sort((a, b) => a.width * a.height - b.width * b.height);
  return partial[0] === undefined ? undefined : center(partial[0]);
}

/**
 * 種類ごとの、段 1（アクセシビリティ）の role（2026-12-15・`「開く」ボタンをクリックする` を mac でも）。
 * **タブは `AXRadioButton`**（AppKit のタブ・ブラウザのタブは、タブの集まりの中のラジオボタンとして来る。
 * 一覧は平らなので親は見られない）。セルは表の `AXCell` と、一覧の行 `AXRow`。
 */
const ROLES_OF: Readonly<Record<ElementKind, ReadonlySet<string>>> = {
  button: new Set(['AXButton', 'AXPopUpButton', 'AXMenuButton']),
  link: new Set(['AXLink']),
  menuitem: new Set(['AXMenuItem', 'AXMenuBarItem']),
  tab: new Set(['AXRadioButton', 'AXTab']),
  checkbox: new Set(['AXCheckBox']),
  cell: new Set(['AXCell', 'AXRow']),
};

/** **その種類の部品だけ**。絵から読んだ文字（段 2）に種類は無いので、種類を書いたときは段 1 だけで探す。 */
export function ofKind(elements: readonly AxElement[], kind: ElementKind): AxElement[] {
  const roles = ROLES_OF[kind];
  return elements.filter((el) => roles.has(el.role));
}

/**
 * **その種類の部品と、その中の部品を除く**（2026-12-17・束 C「ボタンの字は除く」）。
 * 部品そのものの role か、先祖の role がその種類なら除く（ボタンの字は子の `AXStaticText` に在ることがある）。
 */
export function withoutKind(elements: readonly AxElement[], kind: ElementKind): AxElement[] {
  const roles = ROLES_OF[kind];
  return elements.filter(
    (el) => !roles.has(el.role) && !(el.ancestors ?? []).some((r) => roles.has(r)),
  );
}

/** 値の入る部品（段 1 の role）。名札に当たったとき、このあとに続く最初のものも塗る。 */
const FIELD_ROLES: ReadonlySet<string> = new Set([
  'AXTextField',
  'AXTextArea',
  'AXSecureTextField',
  'AXComboBox',
  'AXSearchField',
]);

/**
 * **その名前の欄が、絵のどこに在るか**（2026-12-14・`# 伏せる:`）。
 *
 * 名前が一致した部品の枠を全部返す。一致したのが値の入る部品でなければ（名札だけなら）、
 * **そのあとに続く最初の値の入る部品も枠に入れる** —— 名札だけ塗っても、値は隠れない
 * （Android・iPhone と同じ決め）。段 1 の座標は**画面のポイント**なので、窓の左上を 0 にして
 * 倍率（Retina は 2）を掛け、`screencapture -l` の絵の**画素**にする。無ければ空。
 */
/** 段 1 の枠（画面のポイント）を、**絵の画素（窓の左上が 0）**にする。 */
function axBoxOf(
  el: AxElement,
  window: { readonly x: number; readonly y: number },
  scale: number,
): Box {
  const by = scale > 0 ? scale : 1;
  const x = Math.round((el.x - window.x) * by);
  const y = Math.round((el.y - window.y) * by);
  return {
    x,
    y,
    width: Math.round((el.x - window.x + el.width) * by) - x,
    height: Math.round((el.y - window.y + el.height) * by) - y,
  };
}

/**
 * **その文字を含む部品の枠**（2026-12-16・束 C「この欄の中に出る」）。名前に含む、で探す。
 * `fieldBoxesIn` と同じ絵の画素。大きさの無いものは返さない。
 */
export function textBoxesIn(
  elements: readonly AxElement[],
  text: string,
  window: { readonly x: number; readonly y: number },
  scale: number,
): Box[] {
  if (text === '') return [];
  const found: Box[] = [];
  for (const el of elements) {
    if (!el.name.includes(text)) continue;
    const box = axBoxOf(el, window, scale);
    if (box.width <= 0 || box.height <= 0) continue;
    if (
      found.some(
        (b) => b.x === box.x && b.y === box.y && b.width === box.width && b.height === box.height,
      )
    )
      continue;
    found.push(box);
  }
  return found;
}

export function fieldBoxesIn(
  elements: readonly AxElement[],
  ref: string,
  window: { readonly x: number; readonly y: number },
  scale: number,
): Box[] {
  if (ref === '') return [];
  const isField = (el: AxElement): boolean => FIELD_ROLES.has(el.role);
  const toBox = (el: AxElement): Box => axBoxOf(el, window, scale);
  const found: Box[] = [];
  const push = (el: AxElement): void => {
    const box = toBox(el);
    if (
      found.some(
        (b) => b.x === box.x && b.y === box.y && b.width === box.width && b.height === box.height,
      )
    )
      return;
    found.push(box);
  };
  const encloses = (outer: AxElement, inner: AxElement): boolean =>
    outer.x <= inner.x &&
    outer.y <= inner.y &&
    outer.x + outer.width >= inner.x + inner.width &&
    outer.y + outer.height >= inner.y + inner.height;
  elements.forEach((el, index) => {
    if (el.name !== ref) return;
    push(el);
    if (isField(el)) return;
    // **名札が欄の中に在る形**（検索欄の虫眼鏡・欄の中の薄い名前）は、その欄そのものを塗る
    // （2026-12-14・システム設定の検索欄で実測：名札の 25×28 だけ塗れて、打った文字が残った）。
    const around = elements.filter((other) => isField(other) && encloses(other, el));
    around.forEach(push);
    if (around.length > 0) return;
    const field = elements.slice(index + 1).find(isField);
    if (field !== undefined) push(field);
  });
  return found;
}
