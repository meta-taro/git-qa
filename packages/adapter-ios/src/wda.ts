/**
 * **iPhone / iPad を押す口**（WebDriverAgent・2026-10-06 に作ると決めた・C99）。
 *
 * WebDriverAgent（WDA）は端末の中で動く HTTP の口で、押す・打つをここへ頼む。
 * **署名して端末へ入れるのは人の作業**（Apple の開発者アカウント・秘密情報を扱うので AI はしない）。
 * git-qa は、人が起こした口（例 `http://127.0.0.1:8100`）を使うだけ。
 *
 * **映像は画素、WDA はポイント**を受け取る。押す前に倍率で割る（iPhone はふつう 3 倍）。
 */

import type { Box, ElementKind } from '@git-qa/core';

/** 試験で差し替えるための、`fetch` の要るところだけ。 */
export type WdaFetch = (
  url: string,
  init?: { method?: string; body?: string; headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface WdaClient {
  /** 口が生きているか。**聞けなければ false**（押せるつもりで進めない）。 */
  ready(): Promise<boolean>;
  /** 画素とポイントの倍率。 */
  scale(): Promise<number>;
  /** ポイントの座標を押す（指を置いて離す）。 */
  tap(at: { x: number; y: number }): Promise<void>;
  /** いま焦点のある欄へ打つ。 */
  type(text: string): Promise<void>;
  /**
   * 画面の絵（PNG）。**USB で映す口を使わない**（2026-10-07）。映す口は前のプロセスが手放した直後に
   * 10 秒以上見えなくなり、手順ごとに撮ると必ず落ちた。
   */
  screenshot(): Promise<Uint8Array>;
  /** 端末の機種・iOS の版・識別子。**名前は返さない**（人が付けるので個人名が入る）。 */
  info(): Promise<{ model: string; osVersion: string; id: string }>;
  /** 識別子（Bundle ID）でアプリを起動する。 */
  launch(bundleId: string): Promise<void>;
  /** ホーム画面へ戻る。 */
  home(): Promise<void>;
  /**
   * **前面に居るアプリの Bundle ID**（C121）。ホーム画面は `com.apple.springboard`。
   * 共有の実機を別の人が使い始めていないかを、操作の前後で見比べるのに要る。**聞けなければ `undefined`。**
   */
  activeApp(): Promise<string | undefined>;
  /**
   * 画面の部品の名前と位置を、**絵から読んだ文字と同じ形**で返す（`sourceToLines`）。
   * 絵から読む道具（macOS だけ）が無いときに使う（2026-10-13）。
   */
  texts(): Promise<string>;
  /**
   * 戻るための手がかり（2026-10-15）。画面左上の「<」の真ん中（**無ければ `back` は無い**）と、
   * 画面の大きさ（左端からなぞるのに要る）。どちらもポイント。
   */
  navigation(): Promise<Navigation>;
  /**
   * 画面の大きさ（ポイント）。**読めなければ投げる**（当てずっぽうの大きさでなぞらない）。
   * `「X」が見えるまで送る` が、なぞる所を決めるのに要る（2026-11-10・iPhone 17 の席で踏んだ）。
   */
  windowSize(): Promise<{ width: number; height: number }>;
  /**
   * **その名前の欄が、絵のどこに在るか**（2026-12-14・`# 伏せる:`）。部品の木から名札と
   * 入力欄の枠を読み、倍率を掛けて**画素**で返す（`findFieldRects`）。無ければ空。
   */
  fieldRects(ref: string): Promise<Box[]>;
  /**
   * **その文字が、絵のどこに在るか**（2026-12-16・束 C「この欄の中に出る」）。部品の木の
   * label・value・案内文にその文字を含む部品の枠を、倍率を掛けて画素で返す（`findTextRects`）。無ければ空。
   */
  textRects(text: string): Promise<Box[]>;
  /**
   * **その種類の部品だけ**を、`texts()` と同じ形で返す（2026-12-15・`「開く」ボタンをタップする`）。
   * 絵から読んだ文字には種類が無いので、種類を書いたときは部品の木から探す。
   */
  kindTexts(kind: ElementKind): Promise<string>;
  /**
   * **その種類の部品（と、その中の字）を除いた**文字を、`texts()` と同じ形で返す（2026-12-17・束 C
   * 「ボタンの字は除く」）。絵から読んだ文字には種類が無いので、部品の木から。
   */
  textExcept(kind: ElementKind): Promise<string>;
  /** **キーボードが出ているか**（部品の木に見えている `Keyboard` が在るか・2026-12-15）。 */
  keyboardShown(): Promise<boolean>;
  /**
   * **キーボードを閉じる**（2026-12-15）。iPhone には閉じるキーが無いので、返すキー（完了・Done・次へ…）を
   * 順に押してもらう（`/wda/keyboard/dismiss` の `keyNames`）。閉じられなければ投げる。
   */
  dismissKeyboard(): Promise<void>;
  /** **長押し**（ポイントの座標で・`durationMs` 押したまま止めてから離す・2026-12-14）。 */
  longPress(at: { x: number; y: number }, durationMs: number): Promise<void>;
  /** なぞる（ポイントの座標で・`durationMs` かけて動かす）。 */
  swipe(
    from: { x: number; y: number },
    to: { x: number; y: number },
    durationMs: number,
  ): Promise<void>;
}

/** 矩形（左上と大きさ）。 */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 戻るための手がかり。座標はポイント。 */
export interface Navigation {
  readonly back?: { x: number; y: number };
  /** 前に出ているアプリの識別子。ホーム画面は `com.apple.springboard`。**聞けなければ無い。** */
  readonly app?: string;
  readonly width: number;
  readonly height: number;
  /**
   * 画面に浮いている棒（タブバー・ツールバー・ナビゲーションバー）の矩形（2026-11-11）。
   * 見つけた部品がこれらの裏に隠れていないかを、押す前に見る。**読めなければ無い。**
   */
  readonly bars?: readonly Rect[];
  /**
   * 棒の中の、名前のある部品（タブバーの項目など）の矩形（2026-11-19）。
   * 絵から読んだ文字には「棒の中」の印が付かないので、押す前に矩形で見分ける。**読めなければ無い。**
   */
  readonly barItems?: readonly Rect[];
}

/** 断られた理由ごと持ち運ぶ（セッションの作り直しの判断に要る）。 */
class WdaRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function createWdaClient(baseUrl: string, fetchImpl: WdaFetch = fetch): WdaClient {
  const base = baseUrl.replace(/\/+$/, '');
  let sessionId: string | undefined;

  const call = async (method: string, path: string, body?: unknown): Promise<unknown> => {
    let res: Awaited<ReturnType<WdaFetch>>;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error: unknown) {
      // **口が居ないことを、押せたことにしない。**次に何を見ればよいかを添える。
      throw new Error(
        `WebDriverAgent に届かない（${base}）: ${error instanceof Error ? error.message : String(error)}。` +
          '端末で WebDriverAgent が起きているか、口（ポート）が繋がっているかを見てください',
      );
    }
    const said = await res.json().catch(() => undefined);
    if (!res.ok) {
      throw new WdaRefused(
        `WebDriverAgent が断った（${String(res.status)} ${method} ${path}）`,
        res.status,
      );
    }
    return said;
  };

  const session = async (): Promise<string> => {
    if (sessionId !== undefined) return sessionId;
    const said = (await call('POST', '/session', { capabilities: {} })) as {
      sessionId?: string;
      value?: { sessionId?: string };
    };
    const id = said.sessionId ?? said.value?.sessionId;
    if (id === undefined) throw new Error('WebDriverAgent がセッションを返さなかった');
    sessionId = id;
    return id;
  };

  /**
   * セッションを使う呼び出し。**セッションが消えていたら（404）、作り直して 1 回だけやり直す**
   * （2026-10-07・実機で踏んだ）。WDA はセッションを 1 つしか持てず、別の誰かが作ると前のものは消える。
   */
  const inSession = async (method: string, tail: string, body?: unknown): Promise<unknown> => {
    try {
      return await call(method, `/session/${await session()}${tail}`, body);
    } catch (error: unknown) {
      if (!(error instanceof WdaRefused) || error.status !== 404) throw error;
      sessionId = undefined;
      return call(method, `/session/${await session()}${tail}`, body);
    }
  };

  const fingerMoves = (moves: readonly Record<string, unknown>[]): unknown => ({
    actions: [
      { type: 'pointer', id: 'finger', parameters: { pointerType: 'touch' }, actions: moves },
    ],
  });

  return {
    async ready() {
      try {
        const said = (await call('GET', '/status')) as { value?: { ready?: boolean } };
        return said.value?.ready !== false;
      } catch {
        return false;
      }
    },

    async scale() {
      const said = (await inSession('GET', '/wda/screen')) as {
        value?: { scale?: number };
      };
      return said.value?.scale ?? 1;
    },

    async windowSize() {
      const said = (await inSession('GET', '/window/size')) as {
        value?: { width?: unknown; height?: unknown };
      };
      const width = said.value?.width;
      const height = said.value?.height;
      if (typeof width !== 'number' || typeof height !== 'number' || width <= 0 || height <= 0) {
        throw new Error('WebDriverAgent が画面の大きさを返さなかった（/window/size）');
      }
      return { width, height };
    },

    async tap(at) {
      await inSession(
        'POST',
        '/actions',
        fingerMoves([
          { type: 'pointerMove', duration: 0, x: Math.round(at.x), y: Math.round(at.y) },
          { type: 'pointerDown', button: 0 },
          { type: 'pause', duration: 80 },
          { type: 'pointerUp', button: 0 },
        ]),
      );
    },

    async longPress(at, durationMs) {
      await inSession(
        'POST',
        '/actions',
        fingerMoves([
          { type: 'pointerMove', duration: 0, x: Math.round(at.x), y: Math.round(at.y) },
          { type: 'pointerDown', button: 0 },
          { type: 'pause', duration: Math.round(durationMs) },
          { type: 'pointerUp', button: 0 },
        ]),
      );
    },

    async type(text) {
      await inSession('POST', '/wda/keys', { value: [...text] });
    },

    async info() {
      const device = (await call('GET', '/wda/device/info')) as {
        value?: { model?: string; uuid?: string };
      };
      const status = (await call('GET', '/status')) as { value?: { os?: { version?: string } } };
      return {
        model: device.value?.model ?? 'iPhone',
        osVersion: status.value?.os?.version ?? '?',
        id: device.value?.uuid ?? '',
      };
    },

    /**
     * **いったん止めてから起動する。**`launch` だけだと、前の回で開いたままの画面から再開し、
     * 「起動すると〇〇が表示される」が「押す前から在った」で止まる（iPad のシミュレータで実測）。
     * Android 側（`am force-stop` → `am start`）と同じ理由・同じ形。止める相手が居なくても WDA は怒らない。
     */
    async launch(bundleId) {
      await inSession('POST', '/wda/apps/terminate', { bundleId });
      await inSession('POST', '/wda/apps/launch', { bundleId });
    },

    async home() {
      await call('POST', '/wda/homescreen');
    },

    async activeApp() {
      const front = (await call('GET', '/wda/activeAppInfo')) as { value?: { bundleId?: unknown } };
      const app = front.value?.bundleId;
      return typeof app === 'string' && app !== '' ? app : undefined;
    },

    async texts() {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      return sourceToLines(said.value, await this.scale());
    },

    async fieldRects(ref) {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      return findFieldRects(said.value, ref, await this.scale());
    },

    async textRects(text) {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      return findTextRects(said.value, text, await this.scale());
    },

    async kindTexts(kind) {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      return sourceToLines(said.value, await this.scale(), kind);
    },

    async textExcept(kind) {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      return sourceToLines(said.value, await this.scale(), undefined, kind);
    },

    async keyboardShown() {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      return hasKeyboard(said.value);
    },

    async dismissKeyboard() {
      await inSession('POST', '/wda/keyboard/dismiss', { keyNames: [...KEYBOARD_CLOSE_KEYS] });
    },

    async navigation() {
      const said = (await call('GET', '/source?format=json')) as { value?: unknown };
      const front = (await call('GET', '/wda/activeAppInfo')) as { value?: { bundleId?: unknown } };
      const app = front.value?.bundleId;
      return { ...findBack(said.value), ...(typeof app === 'string' ? { app } : {}) };
    },

    async screenshot() {
      const said = (await call('GET', '/screenshot')) as { value?: string };
      if (typeof said.value !== 'string')
        throw new Error('WebDriverAgent が画面の絵を返さなかった');
      return new Uint8Array(Buffer.from(said.value, 'base64'));
    },

    async swipe(from, to, durationMs) {
      await inSession(
        'POST',
        '/actions',
        fingerMoves([
          { type: 'pointerMove', duration: 0, x: Math.round(from.x), y: Math.round(from.y) },
          { type: 'pointerDown', button: 0 },
          { type: 'pause', duration: 100 },
          { type: 'pointerMove', duration: durationMs, x: Math.round(to.x), y: Math.round(to.y) },
          { type: 'pointerUp', button: 0 },
        ]),
      );
    },
  };
}

/** WDA の部品の木の 1 つ（`/source?format=json`）。使う所だけ。 */
interface SourceNode {
  readonly type?: string;
  readonly label?: string | null;
  readonly value?: unknown;
  /** 空の欄に薄く出ている案内文。iOS 27 の `TextField` / `SecureField` は名前が無く、ここにしか文字が無い。 */
  readonly placeholderValue?: unknown;
  readonly isVisible?: string | boolean;
  readonly rect?: { x: number; y: number; width: number; height: number };
  readonly children?: readonly SourceNode[];
}

/**
 * **部品の木を、絵から読んだ文字と同じ形にする**（2026-10-13・Windows の席で踏んだ）。
 *
 * 1 行 `名前 \t x \t y \t 幅 \t 高さ`（**画素**・x / y は真ん中）。そうすれば、押す所を探す
 * （`pickByText`）のも、判定で画面の文字を見るのも、絵から読んだときと同じ道で動く。
 *
 * - **見えていない部品は入れない**（画面の外の行を「在る」と言わない）
 * - **アプリそのもの（画面全体）は入れない**（アプリ名が画面に出ていなくても「在る」になる）
 * - 同じ名前が親子で重なっても入れる。押す所はいちばん小さいもの（文字そのもの）が選ばれる
 * - `kind` を渡すと、**その種類の部品（と、その中の文字）だけ**（2026-12-15・`isKind`）
 * - `except` を渡すと、**その種類の部品（と、その中の文字）を除く**（2026-12-17・「ボタンの字は除く」）
 */
export function sourceToLines(
  root: unknown,
  scale: number,
  kind?: ElementKind,
  except?: ElementKind,
): string {
  const by = scale > 0 ? scale : 1;
  const out: string[] = [];
  // **棒（タブバー等）の中の部品は、棒に隠れているのではなく棒そのもの**（2026-11-12・iPhone 17 の席）。
  // C118 の判定に使えるよう、6 つ目の欄に印を付ける。
  const walk = (node: SourceNode, inBar: boolean, ancestors: readonly string[]): void => {
    const { rect } = node;
    const bar = inBar || (node.type !== undefined && BARS.has(node.type) && isShown(node));
    const placed =
      isShown(node) &&
      node.type !== 'Application' &&
      rect !== undefined &&
      rect.width > 0 &&
      rect.height > 0 &&
      (kind === undefined || isKind(node, ancestors, kind)) &&
      (except === undefined || !isKind(node, ancestors, except));
    if (placed) {
      const label = typeof node.label === 'string' ? node.label.trim() : '';
      // **欄に打たれた文字は名前ではなく値に在る**（2026-10-20・実機の iPhone 17）。
      // 空の欄は案内文が値に入るので、名前と同じなら重ねない。伏せ字の欄は読まない。
      const typed =
        node.type !== undefined && TYPED_INTO.has(node.type) && typeof node.value === 'string'
          ? node.value.trim()
          : '';
      // **名前の無い空の欄は、案内文（placeholderValue）が画面に見えている文字**（2026-11-10・iOS 27）。
      // 打ったあとは案内文が消えるので、値があるときは入れない。伏せ字の欄も案内文は読んでよい。
      const hint =
        label === '' &&
        typed === '' &&
        node.type !== undefined &&
        FIELDS.has(node.type) &&
        typeof node.placeholderValue === 'string'
          ? node.placeholderValue.trim()
          : '';
      for (const said of typed === label ? [label, hint] : [label, typed, hint]) {
        if (said === '') continue;
        out.push(
          [
            said.replace(/[\t\n]+/g, ' '),
            (rect.x + rect.width / 2) * by,
            (rect.y + rect.height / 2) * by,
            rect.width * by,
            rect.height * by,
            ...(bar ? [IN_BAR] : []),
          ].join('\t'),
        );
      }
    }
    const below = node.type === undefined ? ancestors : [node.type, ...ancestors];
    for (const child of node.children ?? []) walk(child, bar, below);
  };
  if (typeof root === 'object' && root !== null) walk(root, false, []);
  return out.join('\n');
}

/**
 * **キーボードを閉じるのに押すキーの名前**（2026-12-15）。iPhone のキーボードには閉じるキーが無く、
 * 欄の種類で右下のキーの名前が変わる。閉じる意味のものを先に、次の欄へ移るものをあとに。
 * **改行は入れない**（複数行の欄では文字が増える）。
 */
export const KEYBOARD_CLOSE_KEYS: readonly string[] = [
  '完了',
  'Done',
  'done',
  '閉じる',
  'Hide keyboard',
  '次へ',
  'Next',
  'next',
  '開く',
  'Go',
  'go',
  '検索',
  'Search',
  'search',
];

/** 部品の木に、見えているキーボードが在るか。 */
export function hasKeyboard(root: unknown): boolean {
  const walk = (node: SourceNode): boolean =>
    (node.type === 'Keyboard' && isShown(node)) || (node.children ?? []).some(walk);
  return typeof root === 'object' && root !== null && walk(root);
}

/** 種類ごとの、WDA の部品の `type`（`XCUIElementType` の名前から頭を取ったもの）。 */
const KIND_TYPES: Readonly<Record<ElementKind, ReadonlySet<string>>> = {
  button: new Set(['Button']),
  link: new Set(['Link']),
  // 文脈メニューの項目は `MenuItem`。`Menu` の中の `Button` もメニューの項目として扱う。
  menuitem: new Set(['MenuItem', 'Menu']),
  // タブバーの項目は `Button` で来る（`Tab` は iPad のタブ）。`TabBar` の中なら「タブ」。
  tab: new Set(['Tab', 'TabBar']),
  // iPhone の「チェックボックス」はスイッチ（`Switch`・SwiftUI の `Toggle`）。
  checkbox: new Set(['Switch', 'Toggle', 'CheckBox']),
  cell: new Set(['Cell']),
};

/**
 * **その部品が、その種類か**（2026-12-15）。部品そのものの型か、**先祖の型**で見る —— 名前（label）は
 * ボタンの子の `StaticText` に在ることが多く、セルの中の文字はセルの種類で拾いたい。
 */
function isKind(node: SourceNode, ancestors: readonly string[], kind: ElementKind): boolean {
  const types = KIND_TYPES[kind];
  if (node.type !== undefined && types.has(node.type)) return true;
  return ancestors.some((type) => types.has(type));
}

/**
 * **その名前の欄が、絵のどこに在るか**（2026-12-14・`# 伏せる:`）。
 *
 * 名前（label）か案内文（placeholderValue）が一致した、見えている部品の枠を全部返す。
 * 一致したのが入力欄でなければ（名札だけなら）、**そのあとに続く最初の入力欄も枠に入れる**
 * —— 名札だけ塗っても、値は隠れない（Android の `findFieldBounds` と同じ決め）。
 * 木はポイントなので、倍率を掛けて**画素**にする（WDA の `/screenshot` の絵と合う）。
 * 無ければ空（画面にその名前が無い＝秘密は写っていない）。
 */
/**
 * **その文字を含む部品の枠**（2026-12-16・束 C「この欄の中に出る」）。
 * 見えている部品のうち label・value・案内文（placeholderValue）にその文字を含むものを、
 * `findFieldRects` と同じく倍率を掛けた画素で返す。大きさの無いものは返さない。
 */
export function findTextRects(root: unknown, text: string, scale: number): Box[] {
  if (text === '' || typeof root !== 'object' || root === null) return [];
  const by = scale > 0 ? scale : 1;
  const found: Box[] = [];
  const has = (value: unknown): boolean => typeof value === 'string' && value.includes(text);
  const walk = (node: SourceNode): void => {
    const { rect } = node;
    if (
      isShown(node) &&
      node.type !== 'Application' &&
      rect !== undefined &&
      rect.width > 0 &&
      rect.height > 0 &&
      (has(node.label) || has(node.value) || has(node.placeholderValue))
    ) {
      const x = Math.round(rect.x * by);
      const y = Math.round(rect.y * by);
      const box = {
        x,
        y,
        width: Math.round((rect.x + rect.width) * by) - x,
        height: Math.round((rect.y + rect.height) * by) - y,
      };
      if (
        !found.some(
          (b) => b.x === box.x && b.y === box.y && b.width === box.width && b.height === box.height,
        )
      )
        found.push(box);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);
  return found;
}

export function findFieldRects(root: unknown, ref: string, scale: number): Box[] {
  if (ref === '' || typeof root !== 'object' || root === null) return [];
  const by = scale > 0 ? scale : 1;
  const shown: SourceNode[] = [];
  const walk = (node: SourceNode): void => {
    const { rect } = node;
    if (
      isShown(node) &&
      node.type !== 'Application' &&
      rect !== undefined &&
      rect.width > 0 &&
      rect.height > 0
    ) {
      shown.push(node);
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(root);

  const said = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
  const isField = (node: SourceNode): boolean => node.type !== undefined && FIELDS.has(node.type);
  const toBox = (rect: NonNullable<SourceNode['rect']>): Box => {
    const x = Math.round(rect.x * by);
    const y = Math.round(rect.y * by);
    return {
      x,
      y,
      width: Math.round((rect.x + rect.width) * by) - x,
      height: Math.round((rect.y + rect.height) * by) - y,
    };
  };
  const found: Box[] = [];
  const push = (node: SourceNode): void => {
    if (node.rect === undefined) return;
    const box = toBox(node.rect);
    if (
      found.some(
        (b) => b.x === box.x && b.y === box.y && b.width === box.width && b.height === box.height,
      )
    )
      return;
    found.push(box);
  };
  shown.forEach((node, index) => {
    if (said(node.label) !== ref && said(node.placeholderValue) !== ref) return;
    push(node);
    if (isField(node)) return;
    const field = shown.slice(index + 1).find(isField);
    if (field !== undefined) push(field);
  });
  return found;
}

/** 人が文字を打ち込む部品。**伏せ字の欄（SecureTextField）は入れない。** */
const TYPED_INTO: ReadonlySet<string> = new Set(['TextField', 'SearchField', 'TextView']);
/** 案内文を読んでよい欄（伏せ字の欄も、案内文は秘密ではない）。 */
const FIELDS: ReadonlySet<string> = new Set([...TYPED_INTO, 'SecureTextField']);

const isShown = (node: SourceNode): boolean =>
  node.isVisible === undefined || node.isVisible === true || node.isVisible === '1';

/**
 * **画面左上の「<」を、部品の木から探す**（2026-10-15）。
 *
 * ナビゲーションバーの中の、見えているボタンのうち、**画面の左 3 分の 1 に在るもの**の
 * いちばん左。右寄りのボタン（「編集」など）は戻るボタンではないので採らない。
 * 画面の大きさはアプリそのもの（いちばん外の部品）の大きさ。座標はポイント。
 */
export function findBack(root: unknown): Navigation {
  if (typeof root !== 'object' || root === null) return { width: 0, height: 0 };
  const top = root as SourceNode;
  const width = top.rect?.width ?? 0;
  const height = top.rect?.height ?? 0;

  const buttons: NonNullable<SourceNode['rect']>[] = [];
  const bars: Rect[] = [];
  const barItems: Rect[] = [];
  const walk = (node: SourceNode, inNav: boolean, inBar: boolean): void => {
    // **浮いている棒は、裏の部品を隠す**（2026-11-11・iPhone 17 の席）。見えているものだけ数える。
    const isBar =
      node.type !== undefined &&
      BARS.has(node.type) &&
      isShown(node) &&
      node.rect !== undefined &&
      !coversScreen(node.rect, height);
    if (isBar && node.rect !== undefined) bars.push(node.rect);
    const nav = inNav || (isBar && node.type === 'NavigationBar');
    if (inNav && node.type === 'Button' && isShown(node) && node.rect !== undefined) {
      buttons.push(node.rect);
    }
    // **棒の中の、名前のある部品**（2026-11-19）。絵から読んだ文字を、押す前に棒の項目と見分けるのに要る。
    if (
      inBar &&
      isShown(node) &&
      node.rect !== undefined &&
      node.rect.width > 0 &&
      node.rect.height > 0 &&
      typeof node.label === 'string' &&
      node.label.trim() !== ''
    ) {
      barItems.push(node.rect);
    }
    for (const child of node.children ?? []) walk(child, nav, inBar || isBar);
  };
  walk(top, false, false);

  const left = buttons
    .filter((rect) => rect.width > 0 && rect.x + rect.width / 2 < width / 3)
    .sort((a, b) => a.x - b.x)[0];
  return left === undefined
    ? { width, height, bars, barItems }
    : {
        back: { x: left.x + left.width / 2, y: left.y + left.height / 2 },
        width,
        height,
        bars,
        barItems,
      };
}

/**
 * **画面と同じ大きさの棒は、何も覆っていない**（2026-11-19・iPhone 17・iOS 27 の席）。
 *
 * iOS 26 以降の SwiftUI は、ナビゲーションのツールバー用に**画面全体の大きさの `Toolbar`**
 * （中身は空）を部品の木に置く。棒と数えると、画面のすべてが「上の棒に隠れている」になり、
 * タブバーの「設定」が押せなくなった。棒は横に長い帯なので、**画面の半分より高いものは棒ではない。**
 * 画面の高さが読めなければ、見分けずに棒と数える（今までどおり）。
 */
const coversScreen = (rect: Rect, screenHeight: number): boolean =>
  screenHeight > 0 && rect.height >= screenHeight / 2;

/** 画面に浮いていて、裏の部品を隠す棒。 */
const BARS: ReadonlySet<string> = new Set(['TabBar', 'Toolbar', 'NavigationBar']);
/** 画面の文字の行で、その部品が棒の中に在ることを示す印（6 つ目の欄）。 */
export const IN_BAR = 'bar';

/** 部品の矩形が棒に隠れていないか。棒は横いっぱいに在るので、**縦にだけ切る。** */
export type Uncovered =
  | { readonly kind: 'clear' }
  | { readonly kind: 'partial'; readonly rect: Rect; readonly bar: 'above' | 'below' }
  | { readonly kind: 'hidden'; readonly bar: 'above' | 'below' };

/** これより低い残りは「見えている」と言わない（指で押せない）。ポイント。 */
const MIN_SHOWN_PT = 6;

/**
 * **文字が読めても、棒と重なった所は押せる場所ではない**（C118・2026-11-11・iPhone 17 の席）。
 *
 * タブバーの裏に半分隠れた行の真ん中を押して、タブバーに当たっていた。
 * 棒に隠れていない部分を返す。全部隠れていれば、棒が上か下かだけ返す（送る向きを決めるのに要る）。
 */
export function uncovered(rect: Rect, bars: readonly Rect[]): Uncovered {
  let top = rect.y;
  let bottom = rect.y + rect.height;
  let side: 'above' | 'below' | undefined;
  for (const bar of bars) {
    const acrossX = bar.x < rect.x + rect.width && bar.x + bar.width > rect.x;
    const barTop = bar.y;
    const barBottom = bar.y + bar.height;
    if (!acrossX || barBottom <= top || barTop >= bottom) continue;
    if (barTop <= top && barBottom >= bottom) {
      // 全部隠れている。棒の真ん中が部品の真ん中より下なら「下の棒」（送る向きを決めるだけ）。
      const barMid = (barTop + barBottom) / 2;
      const mid = (rect.y + rect.y + rect.height) / 2;
      return { kind: 'hidden', bar: barMid >= mid ? 'below' : 'above' };
    }
    if (barTop <= top) {
      top = barBottom;
      side = 'above';
    } else if (barBottom >= bottom) {
      bottom = barTop;
      side = 'below';
    } else {
      // 棒が部品の真ん中を横切る。**広いほうを残す。**
      const upper = barTop - top;
      const lower = bottom - barBottom;
      if (upper >= lower) {
        bottom = barTop;
        side = 'below';
      } else {
        top = barBottom;
        side = 'above';
      }
    }
  }
  if (side === undefined) return { kind: 'clear' };
  if (bottom - top < MIN_SHOWN_PT) return { kind: 'hidden', bar: side };
  return {
    kind: 'partial',
    rect: { x: rect.x, y: top, width: rect.width, height: bottom - top },
    bar: side,
  };
}

/** 画素の座標をポイントへ。 */
export function toPoints(at: { x: number; y: number }, scale: number): { x: number; y: number } {
  const by = scale > 0 ? scale : 1;
  return { x: at.x / by, y: at.y / by };
}

/** 画面の文字の中で、その文字を含む行の数（押した足跡に添える・2026-11-10）。 */
export function countByText(ocr: string, ref: string): number {
  const squeeze = (value: string): string => value.replace(/\s+/g, '');
  const want = squeeze(ref);
  if (want === '') return 0;
  return ocr
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((cells) => cells.length >= 5 && squeeze(cells[0] ?? '').includes(want)).length;
}

/**
 * 絵から読んだ文字（`文字 \t x \t y \t 幅 \t 高さ`・x / y は真ん中）から、押す所を決める。
 * **完全一致を先に、その中でいちばん小さいもの。**無ければ部分一致のいちばん小さいもの。
 * **見つからなければ undefined**（当てずっぽうで押さない）。
 */
export function pickByText(
  ocr: string,
  ref: string,
): { x: number; y: number; width: number; height: number; inBar?: true } | undefined {
  const squeeze = (value: string): string => value.replace(/\s+/g, '');
  const want = squeeze(ref);
  const lines = ocr
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((cells) => cells.length >= 5 && cells[0] !== '')
    .map(([text = '', x, y, w, h, mark]) => ({
      text,
      x: Number(x),
      y: Number(y),
      width: Number(w),
      height: Number(h),
      inBar: mark === IN_BAR,
    }))
    .filter((one) => [one.x, one.y, one.width, one.height].every(Number.isFinite));
  const bySize = (a: { width: number; height: number }, b: { width: number; height: number }) =>
    a.width * a.height - b.width * b.height;
  const exact = lines.filter((one) => squeeze(one.text) === want).sort(bySize);
  const partial = lines.filter((one) => squeeze(one.text).includes(want)).sort(bySize);
  const best = exact[0] ?? partial[0];
  return best === undefined
    ? undefined
    : {
        x: best.x,
        y: best.y,
        width: best.width,
        height: best.height,
        // 印が無い行（絵から読んだ文字・古い形）は、棒の中ではない。
        ...(best.inBar ? { inBar: true as const } : {}),
      };
}
