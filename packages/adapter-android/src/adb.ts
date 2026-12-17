import { AdapterError } from '@git-qa/core';
import type { ElementKind } from '@git-qa/core';

/**
 * adb へ渡す引数の組み立てと、adb の出力の読み取り。
 *
 * **プロセスを起動しない純粋な部分をここへ集める。**端末が手元に無くても検査できるのは
 * この層で、実際に繋ぐ部分（`adapter.ts`）は薄くしておく。
 */

const KIND = 'android';

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface AdbDevice {
  readonly serial: string;
  /** `device` 以外（`offline` / `unauthorized`）はそのまま持つ。捨てると理由が消える。 */
  readonly state: string;
}

/** `adb devices` の出力から端末を拾う。1 行目の見出しと空行は落とす。 */
export function parseDeviceList(stdout: string): AdbDevice[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('List of devices'))
    .map((line) => line.split(/\s+/))
    .filter((parts): parts is [string, string, ...string[]] => parts.length >= 2)
    .map(([serial, state]) => ({ serial, state }));
}

/** `-s <serial>` を前置きする。serial が無いときは付けない（端末が 1 台なら adb が選ぶ）。 */
export function withSerial(serial: string | undefined, args: readonly string[]): string[] {
  return serial === undefined ? [...args] : ['-s', serial, ...args];
}

/**
 * `input text` へ渡す文字列を、**端末側の sh** に食わせても壊れない形にする。
 *
 * adb は引数を空白で繋いで端末の sh へ渡すので、こちら側でクォートしても意味がない。
 * 空白は `input text` の仕様どおり `%s` に置き換え、sh に解釈される文字は escape する。
 */
export function escapeInputText(text: string): string {
  if (/[^\x20-\x7e]/.test(text)) {
    // 非 ASCII は `input text` では送れない（端末の IME を経由しないため）。
    // 黙って化けた文字を打つより、送れないと言うほうがよい。
    throw new AdapterError(
      KIND,
      `input text で送れない文字が含まれている（ASCII の印字可能文字のみ）: ${JSON.stringify(text)}`,
    );
  }
  return text.replace(/([\\"'`$&|;<>()*?[\]{}~#!])/g, '\\$1').replace(/ /g, '%s');
}

/** `key` の呼び名を Android のキーコードへ寄せる。既に KEYCODE_ で始まるならそのまま。 */
export function keycode(key: string): string {
  const upper = key.toUpperCase();
  return upper.startsWith('KEYCODE_') ? upper : `KEYCODE_${upper}`;
}

/** 解決済みの操作。座標が確定しているので、ここから先は組み立てるだけ。 */
export type ResolvedAction =
  | { readonly kind: 'tap'; readonly at: Point }
  | {
      readonly kind: 'swipe';
      readonly from: Point;
      readonly to: Point;
      readonly durationMs: number;
    }
  | { readonly kind: 'type'; readonly text: string; readonly at?: Point }
  | { readonly kind: 'key'; readonly key: string }
  /**
   * 起動先は端末に聞いて解決済み。`component` は `com.example.app/.MainActivity` の形。
   * `app` はいったん止めるために要る（**起動は必ず同じ所から始まる**）。
   */
  | { readonly kind: 'launch'; readonly app: string; readonly component: string };

/**
 * 1 つの操作を `adb shell` の引数列へ。**複数になることがある**
 * （入力欄を選んでから打つ場合は tap と text の 2 本）ので、必ず配列の配列で返す。
 */
/**
 * 欄に入っている文字を消す命令（**`input text` は差し込みであって置き換えではない**）。
 *
 * 2026-12-08、主指標の計測（エミュレータ）で「Gitqa Taro」の入った欄に送ったら "G itqa Taro" になった。
 * シートの「X に Y と入力する」は値を置き換える約束（docs/sheet-writing.md）なので、
 * 終わりへ動かしてから、入っている文字数ぶん DEL を送る。select-all はキーボードや欄の作りで効かないことがある。
 */
export function clearFieldCommands(length: number): string[][] {
  if (length <= 0) return [];
  return [
    ['shell', 'input', 'keyevent', 'KEYCODE_MOVE_END'],
    ['shell', 'input', 'keyevent', ...Array.from({ length }, () => 'KEYCODE_DEL')],
  ];
}

export function inputCommands(action: ResolvedAction): string[][] {
  switch (action.kind) {
    case 'tap':
      return [['shell', 'input', 'tap', String(action.at.x), String(action.at.y)]];
    case 'swipe':
      return [
        [
          'shell',
          'input',
          'swipe',
          String(action.from.x),
          String(action.from.y),
          String(action.to.x),
          String(action.to.y),
          String(action.durationMs),
        ],
      ];
    case 'type': {
      const type = ['shell', 'input', 'text', escapeInputText(action.text)];
      if (action.at === undefined) return [type];
      return [['shell', 'input', 'tap', String(action.at.x), String(action.at.y)], type];
    }
    case 'key':
      return [['shell', 'input', 'keyevent', keycode(action.key)]];
    case 'launch':
      // **いったん止めてから起動する。**`am start` だけだと、前に開いていた画面を
      // 再開する端末がある（ASUS Zenfone / Android 15 で実測）。同じシートが端末によって
      // 違う所から始まると、通ったり落ちたりする理由が分からなくなる。
      return [
        ['shell', 'am', 'force-stop', action.app],
        ['shell', 'am', 'start', '-n', action.component],
      ];
  }
}

/** `bounds="[0,63][1080,192]"` の中心。読めなければ undefined。 */
export function boundsCenter(bounds: string): Point | undefined {
  const m = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(bounds.trim());
  if (m === null) return undefined;
  const [x1, y1, x2, y2] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return { x: Math.round((x1 + x2) / 2), y: Math.round((y1 + y2) / 2) };
}

const ATTR = (node: string, name: string): string => {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(node);
  return m?.[1] ?? '';
};

/**
 * uiautomator の dump から、指し示された要素の中心を出す。
 *
 * 参照は `resource-id` → `text` → `content-desc` の順に見る。**完全一致のみ。**
 * 部分一致にすると、画面が変わったときに別の要素を掴んで、しかも気づけない。
 */
/**
 * **名前の頭で探す**（2026-12-14）。text / content-desc / resource-id のどれかがその頭で始まるノードの名前を、
 * 重ねずに並べる（場所の取れないものは数えない）。1 つに決まれば `findElementCenter` にその名前で聞く。
 */
export function namesByPrefix(xml: string, prefix: string, kind?: ElementKind): string[] {
  if (prefix === '') return [];
  const found: string[] = [];
  for (const { node, ancestors } of nodesWithAncestors(xml)) {
    if (boundsCenter(ATTR(node, 'bounds')) === undefined) continue;
    if (kind !== undefined && !isKind(node, ancestors, kind)) continue;
    for (const name of ['text', 'content-desc', 'resource-id']) {
      const value = unescapeXml(ATTR(node, name));
      if (value.startsWith(prefix) && !found.includes(value)) found.push(value);
    }
  }
  return found;
}

/** 木の 1 つと、その上に重なる親のクラス名（近い順）。 */
interface NodeInTree {
  readonly node: string;
  readonly ancestors: readonly string[];
}

/**
 * **入れ子を保ったまま、ノードを上から順に並べる**（2026-12-15）。
 * 種類（#42）のうち「セル」は、一覧の中に在るかで決まる —— ノードだけ見ても分からない。
 * uiautomator の dump は `<node …/>`（子なし）と `<node …>…</node>`（子あり）の 2 つの形。
 */
function nodesWithAncestors(xml: string): NodeInTree[] {
  const out: NodeInTree[] = [];
  const stack: string[] = [];
  for (const token of xml.match(/<node\b[^>]*>|<\/node>/g) ?? []) {
    if (token === '</node>') {
      stack.pop();
      continue;
    }
    out.push({ node: token, ancestors: [...stack].reverse() });
    if (!token.endsWith('/>')) stack.push(ATTR(token, 'class'));
  }
  return out;
}

/** 一覧として扱うクラス。この中に在るものが「セル」。 */
const LIST_CLASS = /(RecyclerView|ListView|GridView|ViewPager|ExpandableListView)$/;

/**
 * **種類で見分ける**（2026-12-15・#42 を Android にも）。uiautomator の `class` と `checkable` と入れ子で決める。
 *
 * - ボタン：クラスが Button で終わる（`Button`・`ImageButton`・`MaterialButton`）。`RadioButton` は除く
 * - チェックボックス：`checkable="true"`（`CheckBox`・`Switch`・`CheckedTextView` が名乗る）
 * - タブ：クラス名に `Tab` が入る（`TabLayout$TabView`・`TabWidget` の子）
 * - メニュー：クラス名が `MenuItemView` で終わる（`ListMenuItemView`・`ActionMenuItemView`）
 * - セル：一覧（`RecyclerView`・`ListView`・`GridView`・`ViewPager`）の中に在るもの
 * - リンク：**Android の部品の木には無い**（文字の中のリンクは dump に出ない）。絞ると見つからない
 */
function isKind(node: string, ancestors: readonly string[], kind: ElementKind): boolean {
  const cls = ATTR(node, 'class');
  switch (kind) {
    case 'button':
      // **ボタンの中の字も、ボタンの字**（2026-12-17）。`ImageButton` の中の TextView など。
      return [cls, ...ancestors].some((c) => /Button$/.test(c) && !/RadioButton$/.test(c));
    case 'checkbox':
      return ATTR(node, 'checkable') === 'true';
    case 'tab':
      return [cls, ...ancestors].some((c) => /Tab/.test(c));
    case 'menuitem':
      return [cls, ...ancestors].some((c) => /MenuItemView$/.test(c));
    case 'cell':
      return ancestors.some((a) => LIST_CLASS.test(a));
    case 'link':
      return false;
    default:
      return false;
  }
}

export function findElementBounds(
  xml: string,
  ref: string,
  kind?: ElementKind,
): Bounds | undefined {
  // 空の参照を許すと、resource-id や content-desc が空のノード（画面上に多数ある）に
  // 当たってしまう。しかも「最初に見つかった何か」を掴むので、間違いに気づけない。
  if (ref === '') return undefined;

  /**
   * **押せるものを先に**（外部レビュー meta-taro/git-qa#41・ウェブ側で報告された同じ穴）。
   *
   * 前は**最初に当たったもの**を取っていた。**`TextView` が `Button` より先に
   * 出てくれば、押せないほうを押す** —— 押しても何も起きないのに、
   * **手順は成功として記録される。**
   *
   * uiautomator は `clickable` を持っているので、そこを見る。
   * **持たない dump（古い端末）でも動くように、押せるものが無ければ今までどおり。**
   */
  let fallback: Bounds | undefined;
  for (const { node, ancestors } of nodesWithAncestors(xml)) {
    const hit =
      ATTR(node, 'resource-id') === ref ||
      ATTR(node, 'text') === ref ||
      ATTR(node, 'content-desc') === ref;
    if (!hit) continue;
    // **種類が書かれていれば、その種類のものだけ**（#42）。名前だけで押すと、地の文の「開く」を押しかねない
    if (kind !== undefined && !isKind(node, ancestors, kind)) continue;
    const bounds = parseBounds(ATTR(node, 'bounds') ?? '');
    if (bounds === undefined) continue;
    if (ATTR(node, 'clickable') === 'true') return bounds;
    fallback ??= bounds;
  }
  return fallback;
}

/** 名前で見つけた要素の真ん中。**押す所。**枠ごと要るなら `findElementBounds`。 */
export function findElementCenter(xml: string, ref: string, kind?: ElementKind): Point | undefined {
  const bounds = findElementBounds(xml, ref, kind);
  if (bounds === undefined) return undefined;
  return {
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2),
  };
}

/**
 * **押せる名前を並べる**（2026-09-19・MCP 拡充）。
 *
 * `element_tap` は名前で押せるのに、**どんな名前が在るかを知る口が無かった。**
 * AI は画面の文字を読んで推し量るしかなく、外れると「押したのに何も起きない」になる。
 *
 * **契約は 1 つ。ここに並んだものは、そのまま `element_tap` に渡せる。**
 * だから `findElementCenter` が当てにいく属性と**同じものだけ**を並べ、
 * **場所が取れないものは並べない**（列挙できても押せないなら、嘘になる）。
 */
/** 絵の中の枠（画素）。core の `Box` と同じ形。 */
export interface Bounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function parseBounds(bounds: string): Bounds | undefined {
  const m = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(bounds.trim());
  if (m === null) return undefined;
  const [x1, y1, x2, y2] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  return { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
}

/**
 * **その名前の欄が、画面のどこに在るか**（2026-12-13・`# 伏せる:`）。
 *
 * 名前（text / content-desc / resource-id）が一致したノードの枠を全部返す。
 * 一致したのが入力欄でなければ（名札だけなら）、**そのあとに続く最初の入力欄（EditText）も枠に入れる**
 * —— 名札だけ塗っても、値は隠れない。uiautomator の bounds は端末の画素なので、screencap の絵とそのまま合う。
 * 無ければ空（画面にその名前が無い＝秘密は写っていない）。
 */
export function findFieldBounds(xml: string, ref: string): Bounds[] {
  if (ref === '') return [];
  const nodes = xml.match(/<node\b[^>]*\/?>/g) ?? [];
  const found: Bounds[] = [];
  const push = (bounds: Bounds | undefined): void => {
    if (bounds === undefined || bounds.width <= 0 || bounds.height <= 0) return;
    if (
      found.some(
        (b) =>
          b.x === bounds.x &&
          b.y === bounds.y &&
          b.width === bounds.width &&
          b.height === bounds.height,
      )
    )
      return;
    found.push(bounds);
  };
  const isField = (node: string): boolean =>
    /EditText|AutoCompleteTextView/.test(ATTR(node, 'class'));
  nodes.forEach((node, index) => {
    const hit = ['text', 'content-desc', 'resource-id'].some(
      (name) => unescapeXml(ATTR(node, name)) === ref,
    );
    if (!hit) return;
    push(parseBounds(ATTR(node, 'bounds')));
    if (isField(node)) return;
    const field = nodes.slice(index + 1).find(isField);
    if (field !== undefined) push(parseBounds(ATTR(field, 'bounds')));
  });
  return found;
}

/**
 * **その文字を含む部品の枠**（2026-12-16・束 C「この欄の中に出る」）。
 *
 * `text` か `content-desc` にその文字を含む node の bounds を、`screencap` の絵の画素で返す
 * （換算なし・`findFieldBounds` と同じ座標）。大きさの無い node は返さない。
 */
export function findTextBounds(xml: string, text: string): Bounds[] {
  if (text === '') return [];
  const found: Bounds[] = [];
  for (const node of xml.match(/<node\b[^>]*\/?>/g) ?? []) {
    const hit = ['text', 'content-desc'].some((name) =>
      unescapeXml(ATTR(node, name)).includes(text),
    );
    if (!hit) continue;
    const bounds = parseBounds(ATTR(node, 'bounds'));
    if (bounds === undefined || bounds.width <= 0 || bounds.height <= 0) continue;
    if (
      found.some(
        (b) =>
          b.x === bounds.x &&
          b.y === bounds.y &&
          b.width === bounds.width &&
          b.height === bounds.height,
      )
    )
      continue;
    found.push(bounds);
  }
  return found;
}

export function listElementNames(xml: string): string[] {
  const found: string[] = [];
  for (const node of xml.match(/<node\b[^>]*\/?>/g) ?? []) {
    // **押せない所は並べない。**位置が取れないものは、名前が在っても届かない。
    if (boundsCenter(ATTR(node, 'bounds')) === undefined) continue;
    for (const name of ['text', 'content-desc', 'resource-id']) {
      const value = unescapeXml(ATTR(node, name)).trim();
      if (value !== '' && !found.includes(value)) found.push(value);
    }
  }
  return found;
}

/** XML の実体参照を戻す。そのままだと、シートの期待結果と突き合わない。 */
function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#10;/g, '\n')
    .replace(/&amp;/g, '&');
}

/**
 * uiautomator の dump から、**画面で読める文字**を集める。
 *
 * 期待結果（「〜と表示される」）との突き合わせに使う。`text` と `content-desc` の両方を見る。
 * 読み上げ用の説明しか持たない要素（アイコンだけのボタン）があるので、片方では足りない。
 */
export function screenText(xml: string, except?: ElementKind): string {
  const found: string[] = [];
  for (const { node, ancestors } of nodesWithAncestors(xml)) {
    // **その種類の部品（と、その中の字）は数に入れない**（2026-12-17・束 C「ボタンの字は除く」）。
    if (except !== undefined && isKind(node, ancestors, except)) continue;
    for (const name of ['text', 'content-desc']) {
      const value = unescapeXml(ATTR(node, name)).trim();
      if (value !== '') found.push(value);
    }
  }
  return found.join('\n');
}

/**
 * `wm size` の出力から実寸を読む。
 *
 * `Physical size: 1080x2220`（`Override size:` があればそちらが実際に使われる）。
 */
export function parseScreenSize(stdout: string): Point | undefined {
  const override = /Override size:\s*(\d+)x(\d+)/.exec(stdout);
  const physical = /Physical size:\s*(\d+)x(\d+)/.exec(stdout);
  const found = override ?? physical;
  if (found === null) return undefined;
  return { x: Number(found[1]), y: Number(found[2]) };
}

/** 端末の画面の状態。**消えていると映像が 1 枚も出ない。** */
export type Wakefulness = 'awake' | 'asleep' | 'unknown';

/**
 * `dumpsys power` から画面の状態を読む。
 *
 * **画面が消えていると `screenrecord` は 1 枚も返さない**（実機でヘッダの 61 バイトだけ出た）。
 * 黙って真っ黒になるので、理由を言えるようにする。
 */
export function parseWakefulness(stdout: string): Wakefulness {
  const found = /mWakefulness=(\w+)/.exec(stdout);
  if (found === null) return 'unknown';
  const value = (found[1] ?? '').toLowerCase();
  if (value === 'awake') return 'awake';
  // Dozing（うとうと）も、映像が出ない側として扱う。
  if (value === 'asleep' || value === 'dozing' || value === 'dreaming') return 'asleep';
  return 'unknown';
}

/**
 * `dumpsys window` から、**前面に居るアプリのパッケージ**を読む（C121）。
 *
 * 共有の実機を別の人が使い始めていないかを、操作の前後で見比べるのに要る。
 * `mCurrentFocus=Window{… u0 パッケージ/アクティビティ}` を先に見る。ダイアログや IME が焦点を
 * 持っていて `null` のときは `mFocusedApp=ActivityRecord{… u0 パッケージ/…}` で補う。
 * **読めなければ `undefined`**（どこかのアプリと決めつけて「替わっていない」と言わない）。
 */
export function parseForegroundPackage(stdout: string): string | undefined {
  const focus = /mCurrentFocus=Window\{\S+ u\d+ ([\w.]+)\//.exec(stdout);
  if (focus?.[1] !== undefined) return focus[1];
  const app = /mFocusedApp=ActivityRecord\{\S+ u\d+ ([\w.]+)\//.exec(stdout);
  return app?.[1];
}

/** 画面に出ているキーボードの枠（画面の座標）。 */
export interface KeyboardFrame {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/**
 * **出ているキーボードの枠**を `dumpsys window` から読む。
 *
 * uiautomator の dump にはキーボードが出ない（アプリの窓だけ）。2026-12-08、エミュレータで
 * キーボードの下に隠れた行の中心を押したら、キーボードの字が押されて欄に "x" が入った。
 * `InsetsSource … type=ime frame=[l,t][r,b] … visible=true` の行（Android 12 以降。11 は `ITYPE_IME`）で、
 * 出ているか・どこまでかが分かる。**行が無い・隠れている・読めないときは `undefined`**（古い Android では
 * 出ないので、無いことを「キーボードは無い」と決めつけない。隠れているかの判定だけが効かなくなる）。
 */
export function parseKeyboardFrame(stdout: string): KeyboardFrame | undefined {
  const m =
    /type=(?:ime|ITYPE_IME)\b[^\n]*?\bframe=\[(\d+),(\d+)\]\[(\d+),(\d+)\][^\n]*?\bvisible=(true|false)/.exec(
      stdout,
    );
  if (m === null || m[5] !== 'true') return undefined;
  return { left: Number(m[1]), top: Number(m[2]), right: Number(m[3]), bottom: Number(m[4]) };
}

/** 点が枠の中にあるか（キーボードに隠れているか）。 */
export function coveredBy(frame: KeyboardFrame, point: Point): boolean {
  return (
    point.x >= frame.left && point.x < frame.right && point.y >= frame.top && point.y < frame.bottom
  );
}

/**
 * **焦点のある窓**のパッケージ。`mCurrentFocus` だけを見て、`mFocusedApp` で補わない。
 *
 * 起動の直後は Splash Screen の窓（NOT_TOUCHABLE）が前に居て `mCurrentFocus=null` のまま、
 * その間に送ったタップは落ちる（Android 14 のエミュレータで実測：焦点が付くのは約 1.0 秒後）。
 * `mFocusedApp` は起動した瞬間からアプリを指すので、「触れる状態か」の目安にならない。
 */
export function parseFocusedWindowPackage(stdout: string): string | undefined {
  const focus = /mCurrentFocus=Window\{\S+ u\d+ ([\w.]+)\//.exec(stdout);
  return focus?.[1];
}

/**
 * **撮影を禁じている、見えている窓**のパッケージ（`dumpsys window` の `fl=… SECURE …`）。
 *
 * FLAG_SECURE の窓が見えていると `screencap` は何も返さない（exit 1・言い分も無い）。
 * 2026-12-08、社内アプリの履歴タブ・詳細画面で証跡の絵が毎回空になり、道具の不具合に見えた。
 * 見えていない窓（isVisible=false）は撮影を止めないので数えない。無ければ `undefined`。
 */
export function secureWindowPackage(stdout: string): string | undefined {
  const blocks = stdout.split(/(?=^\s*Window #\d+ Window\{)/m);
  for (const block of blocks) {
    const head = /^\s*Window #\d+ Window\{\S+ u\d+ ([\w.]+)\//.exec(block);
    if (head?.[1] === undefined) continue;
    if (!/^\s*fl=[^\n]*\bSECURE\b/m.test(block)) continue;
    if (!/\bisVisible=true\b/.test(block)) continue;
    return head[1];
  }
  return undefined;
}

/**
 * `cmd package resolve-activity --brief <パッケージ>` の出力から起動先を取る。
 *
 * 最後の行が `com.example.app/.MainActivity`。**端末に無ければ `No activity found`。**
 * 読めないときに既定を返さない — 見当違いのアプリを起動して、通ったように見えるため。
 */
export function parseResolvedActivity(stdout: string): string | undefined {
  const last = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .at(-1);
  if (last === undefined) return undefined;
  return /^[a-zA-Z][\w.]*\/[\w.$]+$/.test(last) ? last : undefined;
}

/** 焦点のある入力欄。**送った文字がそのまま入ったかを見るために要る。** */
export interface FocusedField {
  readonly text: string;
  /** 伏せ字の欄。**中身が見えないのは当たり前**なので、入っていなくても責めない。 */
  readonly password: boolean;
}

/**
 * いま焦点のある欄を読む。
 *
 * 実機（ASUS Zenfone / Android 15・日本語）で `input text wifi` を送ったところ、
 * 端末には「うぃふぃ」が入った。**日本語 IME を通っている。**
 * 変換されたことに気づかずに送り直すと、人の端末へ二重に打ち込むことになる。
 */
export function focusedField(xml: string): FocusedField | undefined {
  for (const node of xml.matchAll(/<node\b[^>]*>/g)) {
    const tag = node[0];
    if (!/\bfocused="true"/.test(tag)) continue;
    const text = /\btext="([^"]*)"/.exec(tag);
    if (text === null) continue;
    return { text: text[1] ?? '', password: /\bpassword="true"/.test(tag) };
  }
  return undefined;
}
