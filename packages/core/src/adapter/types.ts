import type { CaseRecording, Target } from '../run/types.js';

/**
 * 対象アダプタ — git-qa が「見て・触れる」相手の抽象。
 *
 * 何が Adapter に入るかの線引きは C8。**ライブ映像を出せるものだけが入る。**
 * だから {@link TargetSession.liveView} は任意ではなく必須にしてある。
 * 省略できる形にすると、見るものが無い相手（API・CLI・バッチ）が入ってくる。
 * それらは「人が画面を見て保証する」という前提を持たないので、この道具の対象ではない。
 */
export interface TargetAdapter {
  /** run.json の `target.kind` と同じ語彙。別の名前を作らない。 */
  readonly kind: Target['kind'];
  readonly capabilities: AdapterCapabilities;
  connect(): Promise<TargetSession>;
}

export interface AdapterCapabilities {
  /**
   * 画面の状態をどの形で取れるか。**名前だけ持ち、中身は共通の型へ潰さない。**
   * Android のアクセシビリティツリーと Web の DOM は、そもそも同じものではない。
   */
  readonly observation: ObservationKind;
  /** 録画できるか。できないなら {@link CaseRecording} に `unsupported` を返す（C20）。 */
  readonly recording: boolean;
  /**
   * 文字をそのまま送れるか。**相手によって違うので、アダプタが名乗る。**
   *
   * Android の `input text` は IME を通らないので ASCII しか送れない（`'ascii-only'`）。
   * ブラウザはそのまま入る（`'any'`）。
   * **省略できる形にしない。**既定を置くと、送れないのに送ったことになる相手が混ざる。
   */
  /**
   * 文字を送れるか。
   *
   * `'none'` は**送る口を持たない**（2026-09-12・Windows のデスクトップ検証）。
   * **`ascii-only` と名乗らせない** —— 送れないものを送ろうとして、実行時に落ちる。
   * 持たないと言えば、**planning の段で「人が入力する」に倒せる。**
   */
  readonly textInput: 'none' | 'ascii-only' | 'any';
  /**
   * キーを送れるか（外部レビュー meta-taro/git-qa#6）。
   *
   * **「口がある」と「押せる」は別。**`Action` に `key` はずっと在ったが、
   * 実際に押せるのは Android だけだった（macOS は文字を打ち、
   * ウェブは既定の動作が起きず、Windows はそもそも届かない・2026-09-13 に数えた）。
   * **押せない相手に回さない**ために、相手に名乗らせる。
   */
  readonly keyInput: boolean;
  /**
   * **種類で絞れるか**（`「開く」ボタンをクリックする`・#42）。無ければ絞れない。
   * **絞れない相手には回さない** —— 種類を黙って捨てて名前だけで押すと、別のものを押しかねない。
   */
  readonly elementKinds?: boolean;
  /** **ダブルクリックを送れるか**（#42）。無ければ送れない（人へ回す）。 */
  readonly doubleClick?: boolean;
  /** **位置を偽れるか**（2026-12-14）。Chrome 系のウェブだけ。無ければ `位置を「…」にする` は人へ回る。 */
  readonly geolocation?: boolean;
  /** **長押しを送れるか**（2026-12-14）。Android・iPhone（WDA）・Chrome 系。無ければ人へ回る。 */
  readonly longPress?: boolean;
  /**
   * **題で窓を選べるか**（2026-12-16・束 E）。mac のデスクトップだけ。無ければ
   * `「設定」の窓を前に出す` は人へ回る（窓は 1 つしか見られない）。
   */
  readonly windows?: boolean;
  /**
   * 行き先（`# 対象:`）の書き方。**相手によって違うので、アダプタが名乗る。**
   *
   * Android はパッケージ名、ウェブは URL（`'package-or-url'`）。
   * **デスクトップはアプリ名そのもの**（`'name'`）。
   *
   * 表示名を通さないという決めごと（C40）は Android の話で、
   * どのパッケージかが端末と地域で変わるのが理由。**その問題が無い相手にまで押し付けない。**
   */
  readonly appId: 'package-or-url' | 'name';
}

export type ObservationKind = 'accessibility-tree' | 'dom' | 'ui-automation' | 'none';

/** アダプタが言う、何をどう操作したか（#42）。 */
export interface ActReport {
  readonly detail: string;
}

export interface TargetSession {
  /** そのまま run.json の `target` に入る。ここで作り直さない。 */
  readonly target: Target;
  readonly liveView: LiveView;
  readonly recording: RecordingControl;
  readonly isClosed: boolean;
  /**
   * 操作を 1 つ送る。**何をどう操作したかを言えるなら、`detail` で返す**（#42）。
   * 証跡の手順の足跡に、そのまま付く。言えない相手は何も返さない。
   */
  act(action: Action): Promise<ActReport | void>;
  /**
   * 端末の画面の実寸。**映像を縮めて流している場合に、座標を戻すために要る。**
   * 取れない対象（Web など）は持たない。
   */
  screenSize?(): Promise<{ readonly width: number; readonly height: number }>;
  /**
   * **見る場所を、押さずに指す**（2026-09-24・人の指示）。
   *
   * 何の一覧なのか分からない。矢印や赤い枠線で案内できないか、という指摘。
   *
   * 矢印と枠は、いままで**AI が押した所にしか出なかった。**
   * 「画面を見る」だけの行では**何も指さない**ので、**判定する人が目で探すことになる。**
   *
   * **期待結果の文字を画面で探して、そこを指す。****押さない。**
   * **持たない相手もある**ので任意（無ければ、いままでどおり何も指さない）。
   */
  locate?(ref: string): Promise<boolean>;
  /**
   * **コマンドを流す**（C146・画面の無い相手）。`「cargo test」を流す`。
   *
   * **流す前に、全文を人に見せて、人が押してから流す**（毎回）。押されなければ投げる。
   * 人が居ない入口では、この口を持つ相手を作らない。持たない相手では、その手順は人へ回る。
   */
  runCommand?(command: string): Promise<CommandOutcome>;
  /**
   * **ファイルの末尾**（C146）。場所はシートの置き場所から数える（外へは出ない）。
   * 末尾の `lines` 行（既定 20）を返す。無ければ投げる。
   */
  readFileTail?(path: string, lines?: number): Promise<string>;
  observe(): Promise<Observation>;
  /**
   * 判定を置く時点の絵。`options.format` が `'png'` なら、**塗れる形で**撮る
   * （伏せる欄があるとき・2026-12-13）。言われなければ、相手が出しやすい形でよい（ブラウザは webp）。
   */
  screenshot(options?: ScreenshotOptions): Promise<Screenshot>;
  /**
   * **その名前の欄が、絵のどこに在るか**（2026-12-13・伏せる）。
   *
   * `# 伏せる: 氏名` と書かれた欄を、残る絵で黒く塗るために要る。座標は**絵の画素**で言う
   * （CSS 画素や論理座標との換算は、絵を撮る相手が自分で済ませる）。
   * 欄の名札だけでなく、**その欄の値が入る所**（入力欄）も枠に入れる —— 名札だけ塗っても値は隠れない。
   * 画面にその名前が無ければ `absent`（秘密は写っていない）。
   * **持たない相手には伏せる欄のある絵を残させない**（core が断る）。
   */
  fieldBoxes?(ref: string): Promise<FieldBoxes>;
  /**
   * **その文字が、絵のどこに在るか**（2026-12-16・束 C「この欄の中に出る」）。
   *
   * `「保存しました」が「メッセージ」の中に表示される` のため。`fieldBoxes` と同じ**絵の画素**で言う
   * （同じ絵の上で、文字の枠と欄の枠を比べる）。その文字を含む部品・行ごとに 1 枠。無ければ空。
   * **持たない相手では、その期待は判断保留になる**（黙って文字の有無で代用しない）。
   */
  textBoxes?(text: string): Promise<readonly Box[]>;
  /**
   * **その種類の部品の字を除いた、画面の文字**（2026-12-17・束 C「ボタンの字は除く」）。
   * 部品の木を読める相手だけ。木の中で、その種類の部品（と、その中の字）を飛ばして集める。
   * 絵から読んだ文字には種類が無いので、ここには混ぜない。
   */
  textExcept?(kind: ElementKind): Promise<string>;
  /**
   * **相手が走行中に入れ替わっていないかを測る指紋**（外部レビュー meta-taro/git-qa#3）。
   *
   * シートは同一性を持っているのに、**検証対象は持っていない。**
   * 前半は旧ビルド、後半は新ビルド、という証跡ができても、
   * `run.json` を読んだ人には 1 つのビルドに見える。
   *
   * **測り方は相手ごとに違う**（実行ファイル / バージョン番号 / URL）ので、
   * ここは**文字列を 1 本返すだけ**にしてある。同じかどうかは core が決める。
   *
   * **任意にしてある。**測る口を持たない相手に空文字を返させると、
   * 「変わっていない」と「測れなかった」が混ざる。
   * **持たない相手は、持たないことが読めるほうがよい。**
   */
  fingerprint?(): Promise<string | undefined>;
  /**
   * **いま居る場所**（meta-taro/git-qa#40）。ウェブなら URL。
   *
   * 判定を置いた時点のものを証跡に残す。**同じ見た目の別ページ**（認証の戻り・リダイレクト）を、
   * 読んだ人が絵だけで見分けられないため。**言える相手だけが持つ**（端末・デスクトップは持たない）。
   * クエリの値を伏せるのは core の仕事（`case-url.ts`）。ここは有りのままを返す。
   */
  url?(): Promise<string | undefined>;
  /**
   * **いま前面に居るアプリの識別子**（C121）。iPhone なら Bundle ID、Android ならパッケージ名。
   *
   * 共有の実機を、別の人が使い始めていないかを見張るのに使う（`run/foreground-guard.ts`）。
   * 操作の前後で見比べ、替わっていれば触らずに止める。
   * **言える相手だけが持つ**（ウェブ・デスクトップは持たない）。読めなければ `undefined`。
   */
  foreground?(): Promise<string | undefined>;
  /**
   * **ホーム画面のアプリの識別子**（C121）。iPhone は `com.apple.springboard`、Android は既定のランチャー。
   * 始める前に「前面が検証する相手でもホームでもない＝誰かが使っている最中」を見分けるのに要る。
   * 分からなければ `undefined`（そのときは、相手のアプリでなければ始めない）。
   */
  homeApp?(): Promise<string | undefined>;
  /**
   * **映像が、いま本物の画面を映せていない理由**（2026-12-09・主指標の計測で踏んだ）。
   *
   * アプリが撮影を禁じる画面（Android の FLAG_SECURE）では、映像は止まらずに**黒い絵が流れ続ける。**
   * 止まっていないので `liveError` には載らず、人は黒い枠を見て判定を置けずに止まった。
   * 人が読む文を返す（「アプリ（X）がこの画面の撮影を禁じている…」）。映せているなら `undefined`。
   * **言える相手だけが持つ**（ウェブ・デスクトップは持たない）。
   */
  liveBlocker?(): Promise<string | undefined>;
  close(): Promise<void>;
}

/**
 * 人が見る窓。**主媒体はこちらで、動画は後から見返すための保管物**（C4）。
 */
export interface LiveView {
  readonly isOpen: boolean;
  readonly transport: LiveViewTransport;
  open(): Promise<void>;
  close(): Promise<void>;
  /**
   * 映像そのものを読む口。**枠の中に描く方式のときだけ持つ**
   * （`'h264-stream'` と `'image-frames'`）。
   *
   * 別窓で出す方式では映像はここを通らないので、無いのが正しい。
   * 「必ずある」ことにすると、別窓の実装が空の口を返すことになり、
   * **映像が来ないのか、そもそも通らない方式なのかが区別できなくなる。**
   */
  frames?(): AsyncIterable<Uint8Array>;
}

/** 映像の出し方。対応する対象を足すときにここへ増やす。 */
export type LiveViewTransport =
  /** 別の窓で出す。人が 2 つの窓を見比べることになるので、C4 とは噛み合わない。 */
  | { readonly kind: 'external-window'; readonly label: string }
  /**
   * 生 H.264（Annex-B）を流す。**アプリの枠の中に描ける**方式（C27 の方式 A）。
   * 受け手は `createAnnexBSplitter` で切って復号する。
   */
  | { readonly kind: 'h264-stream'; readonly label: string }
  /**
   * 画像を 1 枚ずつ流す（ウェブ検証・C54）。**こちらもアプリの枠の中に描ける**（C27 の方式 A）。
   *
   * ブラウザから来るのは `Page.screencastFrame` の画像で、H.264 のような区切りが無い。
   * 受け手は `createFrameSplitter` で切り、`createImageBitmap` で描く。
   */
  | { readonly kind: 'image-frames'; readonly label: string; readonly mimeType: 'image/jpeg' };

export interface Observation {
  readonly kind: Target['kind'];
  readonly capturedAt: string;
  /**
   * 対象ごとの生データ。**コアは解釈しない。**
   * 意味づけは、その形を知っている側（アダプタ、あるいは読む人）でやる。
   */
  readonly raw: unknown;
}

export interface ScreenshotOptions {
  /** 塗るので png で。省けば相手の出しやすい形。 */
  readonly format?: 'png';
}

/** 流したコマンドの終わり方（C146）。 */
export interface CommandOutcome {
  /** 標準出力と標準エラーを、出た順に合わせたもの。 */
  readonly output: string;
  /** 終了コード。合図で終わった・時間切れで止めたなら `null`。 */
  readonly exitCode: number | null;
  /** 時間の上限で止めたか。 */
  readonly timedOut: boolean;
  readonly durationMs: number;
}

/** 絵の中の枠（画素）。 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** 欄の枠の返り。**見つかったのに枠が 0 個、は無い**（無ければ absent と言う）。 */
export type FieldBoxes =
  { readonly state: 'found'; readonly boxes: readonly Box[] } | { readonly state: 'absent' };

export interface Screenshot {
  /**
   * **撮った絵の、本当の形。**
   *
   * 2026-09-11 まで `'png'` しか無く、**デスクトップは JPEG を返しながら
   * png と名乗っていた。**MCP はそれを `image/png` として AI へ渡していた。
   * **名乗りと中身を合わせる**（合わないなら、合わない側を直す）。
   */
  readonly format: 'png' | 'jpg' | 'webp';
  readonly bytes: Uint8Array;
  readonly capturedAt: string;
}

/** 座標で指すか、対象側の識別子で指すか。識別子の中身はアダプタしか知らない。 */
/**
 * **押すものの種類**（meta-taro/git-qa#42）。`「開く」ボタンをクリックする` のように書いたときだけ付く。
 * 名前が同じでも、**書かれた種類のものだけ**を候補にする（窓とボタンが両方「開く」だった）。
 */
export type ElementKind = 'button' | 'link' | 'menuitem' | 'tab' | 'checkbox' | 'cell';

export type PointerRef =
  | { readonly at: 'point'; readonly x: number; readonly y: number }
  | {
      readonly at: 'element';
      readonly ref: string;
      readonly kind?: ElementKind;
      /**
       * **名前の頭で探す**（2026-12-14・12 月の改善案）。`ref` で始まる名前の部品を押す。
       * 後ろが毎回変わる名前（日付・番号）や、同じ語がボタンと行に在るときの書き方。
       * **1 つに決まるときだけ押す**：無ければ「無い」、2 つ以上なら候補を並べて止まる（当てずっぽうで押さない）。
       */
      readonly match?: 'prefix';
    }
  /**
   * **名前のある部品の左上からの座標**（2026-12-17・12 月の改善案 D）。
   * キャンバス・署名欄・地図のように押す所に名前が無い相手を、名前のある枠の中の座標で指す。
   * 単位は相手のもの（ウェブは CSS px・Android は画素・iPhone はポイント・デスクトップは画面の点）。
   * **枠の外は押さない**（別の所を押して通ったように見えるのを避ける・`pointWithin`）。
   */
  | {
      readonly at: 'within';
      readonly ref: string;
      readonly kind?: ElementKind;
      readonly x: number;
      readonly y: number;
    };

export type Action =
  | { readonly kind: 'tap'; readonly target: PointerRef }
  /**
   * **ダブルクリック**（meta-taro/git-qa#42）。表のセルは、これで編集に入るものが多い。
   * 送れる相手だけが `doubleClick` を名乗る。
   */
  | { readonly kind: 'doubleTap'; readonly target: PointerRef }
  /**
   * **長押し**（2026-12-14・12 月の改善案）。押したまま `durationMs`（省けば 800 ms）止めてから離す。
   * 並べ替えの掴み・文脈メニュー・削除の確認に要る。送れる相手だけが `longPress` を名乗る。
   */
  | { readonly kind: 'longPress'; readonly target: PointerRef; readonly durationMs?: number }
  | {
      readonly kind: 'swipe';
      readonly from: PointerRef;
      readonly to: PointerRef;
      readonly durationMs?: number;
    }
  /**
   * 物を掴んで移す。**なぞる（swipe）とは別物。**
   *
   * なぞりはスクロール、ドラッグは並べ替えや投げ込み。
   * 同じ命令にまとめると、**どちらのつもりで書いたのかが読めなくなる。**
   */
  | { readonly kind: 'drag'; readonly from: PointerRef; readonly to: PointerRef }
  | { readonly kind: 'type'; readonly text: string; readonly target?: PointerRef }
  | { readonly kind: 'key'; readonly key: string }
  /**
   * アプリを起動する。**`app` は対象側の識別子そのまま**（Android ならパッケージ名）。
   * 表示名からの推測はしない。どのアプリかは、シートに書いてあるものだけを使う。
   */
  | { readonly kind: 'launch'; readonly app: string }
  /**
   * **位置を偽る**（2026-12-14・12 月の改善案）。地図のサービスを、別の街に居るつもりで確かめる。
   * `at` が無ければ「測れない」（位置情報が取れない状態）。送れる相手（Chrome 系）だけが `geolocation` を名乗る。
   */
  | { readonly kind: 'geolocation'; readonly at?: { readonly lat: number; readonly lng: number } }
  /**
   * **その題の窓を前に出し、以後その窓を見る**（2026-12-16・束 E）。`「設定」の窓を前に出す`。
   * 同じアプリの 2 つ目の窓（設定・ダイアログ）を見るため。mac のデスクトップだけ。
   */
  | { readonly kind: 'window'; readonly title: string };

/**
 * 録画は実行開始時の設定であって、モードには紐づかない（C11）。
 * だから `requested` はセッションが持ち、止めたときの結果は 4 状態で返る（C20）。
 */
export interface RecordingControl {
  readonly requested: boolean;
  start(caseNo: number): Promise<void>;
  stop(): Promise<CaseRecording>;
}
