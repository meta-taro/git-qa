import type { Action, ElementKind, Box } from '../adapter/types.js';

/**
 * 検証シートの日本語の手順・期待結果を、機械が扱える形へ落とす。
 *
 * **ここは意図的に賢くしない。**落とせない文は推測で操作へ変えず、判断保留として人へ渡す。
 * 推測して別の要素を触ると、画面は動くので通ったように見え、**間違いに気づけない**
 * （`adapter-android` で要素の指定を完全一致だけにしたのと同じ理由）。
 */

/** 操作へ落ちた 1 手順。 */
export interface PlannedAction {
  readonly kind: 'action';
  /** 番号を剥がした原文。証跡の足跡（`RunStep.label`）にそのまま出す。 */
  readonly text: string;
  readonly action: Action;
  /**
   * **値を外から入れた手順**（C113）。`action.text` に本物の値が入っているので、
   * 走らせる側は相手の報告（打ったあとの値を言う相手がいる）を足跡に書かない。
   */
  readonly secret?: true;
}

/**
 * **シートに書けない値の取り口**（C113・§14）。`$NAME` の `NAME` を渡すと値を返す。
 * 無ければ `undefined`。**コアは環境変数を直に読まない**（どこから取るかは宿主が決める）。
 */
export type ValueSource = (name: string) => string | undefined;

/** 落とせなかった 1 手順。**AI はここで止まって人へ渡す。** */
export interface PlannedHold {
  readonly kind: 'hold';
  readonly text: string;
  readonly reason: string;
}

/**
 * **見えるまで送る**（C109）。1 つの操作ではなく「送っては読む」の繰り返しなので、
 * `Action` にはしない。走らせる側（`case-runner`）が読みながら送る。
 */
export interface PlannedSeek {
  readonly kind: 'seek';
  readonly text: string;
  /** 画面に出たら止まる文字。 */
  readonly target: string;
  readonly direction: 'down' | 'up';
}

/**
 * **コマンドを流す**（C146・画面の無い相手）。`「cargo test」を流す`。
 * `Action` にはしない —— 画面のある相手の操作ではなく、流せると名乗った相手（`runCommand`）だけが受ける。
 */
export interface PlannedCommand {
  readonly kind: 'command';
  readonly text: string;
  /** 鉤括弧の中そのまま。**流す前に、この全文を人に見せる。** */
  readonly command: string;
}

/**
 * **人がやる手順**（C147）。`（人）ログインする`。
 * 機械はこの行で人へ渡し、人が済ませたら次の行から続ける。**機械は何も操作しない。**
 */
export interface PlannedHuman {
  readonly kind: 'human';
  readonly text: string;
  /** 印を剥がした、人がやること。人の画面にそのまま出す。 */
  readonly task: string;
}

export type PlannedStep = PlannedAction | PlannedSeek | PlannedCommand | PlannedHuman | PlannedHold;

export interface PlanOptions {
  /**
   * シートの見出し（`# 対象:`）が宣言した対象の識別子。
   * Android ならパッケージ名、ウェブなら URL。
   * **無ければ「アプリを起動する」「ページを開く」は保留になる。**
   */
  readonly app?: string;
  /**
   * 文字をそのまま送れるか。
   *
   * Android の `input text` は IME を通らないので ASCII しか送れない（既定）。
   * ブラウザはそのまま入るので `'any'`。**Android の事情を全部の相手に押し付けない。**
   */
  readonly textInput?: 'none' | 'ascii-only' | 'any';
  /**
   * キーを送れるか（`AdapterCapabilities.keyInput`・外部レビュー #6）。
   * **送れない相手には回さない** —— 走らせて落ちるより、人へ回すほうが読める。
   */
  readonly keyInput?: boolean;
  /** **種類で絞れるか**（`AdapterCapabilities.elementKinds`・#42）。無ければ絞れない。 */
  readonly elementKinds?: boolean;
  /** **ダブルクリックを送れるか**（`AdapterCapabilities.doubleClick`・#42）。 */
  readonly doubleClick?: boolean;
  /** **位置を偽れるか**（`AdapterCapabilities.geolocation`）。無ければ `位置を「…」にする` は人へ回る。 */
  readonly geolocation?: boolean;
  /** **題で窓を選べるか**（`AdapterCapabilities.windows`・2026-12-16）。無ければ `「設定」の窓を前に出す` は人へ回る。 */
  readonly windows?: boolean;
  /** **長押しを送れるか**（`AdapterCapabilities.longPress`）。無ければ `「X」を長押しする` は人へ回る。 */
  readonly longPress?: boolean;
  /**
   * 行き先の書き方。
   *
   * Android はパッケージ名、ウェブは URL（既定の `'package-or-url'`）。
   * **デスクトップはアプリ名そのもの**なので `'name'`。
   *
   * 表示名を通さないという決めごと（C40）は Android の話で、
   * どのパッケージかが端末と地域で変わるのが理由。**その問題が無い相手にまで押し付けない。**
   */
  readonly appId?: 'package-or-url' | 'name';
  /**
   * **コマンドを流せるか**（C146）。画面の無い相手の入口だけが名乗る。
   * 名乗らない相手で `「…」を流す` は人へ回す（流す前に人が全文を見る口が無い）。
   */
  readonly commands?: boolean;
  /**
   * **人へ渡す口があるか**（C147）。人が見ている実行だけが持つ。
   * 無ければ `（人）…` の行は保留になる（自動の実行で、誰も居ない所へ渡さない）。
   */
  readonly humanHand?: boolean;
  /**
   * **シートに書けない値を外から取る**（C113・§14）。手順の値が `$NAME` のとき、ここに聞く。
   * **無ければ `$NAME` は使えない**（保留になる）。値は足跡に出ない（原文の `$NAME` が残る）。
   */
  readonly values?: ValueSource;
}

/**
 * **外から入れる値の書き方**（C113）。`$LICENSE_KEY` のように、`$` と大文字の名前。
 * **小文字・数字始まりは取らない**（`$5` のような、ただの文字と区別するため）。
 */
const PLACEHOLDER = /^\$(?<name>[A-Z][A-Z0-9_]*)$/;

/** `$NAME` なら `NAME`。そうでなければ `undefined`。 */
export function placeholderName(text: string): string | undefined {
  return PLACEHOLDER.exec(text)?.groups?.['name'];
}

/** 行頭の番号・箇条書き記号。書式は書き手によって揺れるので、まとめて剥がす。 */
const NUMBERING = /^\s*(?:\d+\s*[.)．、]|[-・*])\s*/;

/** `「X」に「Y」と入力する` / `X に「Y」と入力する` */
const TYPE_INTO = /^(?:「(?<target>[^」]+)」|(?<bare>.+?))に「(?<text>[^」]*)」と入力する$/;
/** 入力先を書かない形。直前にどこかを触っている前提。 */
const TYPE_ONLY = /^「(?<text>[^」]*)」と入力する$/;
/**
 * `「開く」ボタンをクリックする` / `「開く」ボタンを押す`（meta-taro/git-qa#42）。
 * **種類の語は閉じた一覧だけ。**知らない語を種類として読むと、名前の一部を捨てることになる。
 */
const TAP_KIND =
  /^「(?<target>[^」]+)」(?<kind>ボタン|リンク|メニュー|タブ|チェックボックス|セル)を(?:(?:タップ|クリック)する?|押(?:す|下する))$/;

const KIND_WORDS: Readonly<Record<string, ElementKind>> = {
  ボタン: 'button',
  リンク: 'link',
  メニュー: 'menuitem',
  タブ: 'tab',
  チェックボックス: 'checkbox',
  セル: 'cell',
};

/**
 * **頭の文字で押す先を絞る**（2026-12-14・束 C）。`「テスト用」で始まるボタンを押す` / `「山田」で始まる行をタップする`。
 * 同じ語がボタンと行の両方に在る・名前の後ろが日付や番号で毎回変わる、というときの書き方。
 * 種類の語（ボタン等）は #42 と同じで、名乗る相手でだけ効く。行・項目・もの・文字・名前は絞らない語。
 */
const PREFIX_TAP =
  /^「(?<prefix>[^」]+)」で始まる(?<kind>ボタン|リンク|メニュー|タブ|チェックボックス|セル|行|項目|もの|文字|名前)?を(?:(?:タップ|クリック)する?|押(?:す|下する))$/;

/**
 * **位置を偽る**（2026-12-14）。`位置を「35.68,139.76」にする`（緯度,経度）／ `位置を「測れない」にする`。
 * 現在地で変わる画面（地図・周りの店）を、別の街に居るつもりで確かめる。
 */
const GEOLOCATION = /^(?:現在地|位置|位置情報)を「(?<where>[^」]+)」にする$/;
const LAT_LNG = /^\s*(-?\d+(?:\.\d+)?)\s*[,、]\s*(-?\d+(?:\.\d+)?)\s*$/;
const UNAVAILABLE = /^(?:測れない|取れない|不明|無し|なし|取得できない)$/;

/** `AdapterCapabilities.geolocation` を名乗る相手にだけ回す。 */
function planGeolocation(text: string, where: string, geolocation: boolean): PlannedStep {
  if (!geolocation) {
    return {
      kind: 'hold',
      text,
      reason:
        'この相手は位置を偽れない（偽れるのは Chrome 系のウェブだけ）。人が端末の位置を設定してください',
    };
  }
  if (UNAVAILABLE.test(where.trim())) {
    return { kind: 'action', text, action: { kind: 'geolocation' } };
  }
  const hit = LAT_LNG.exec(where);
  if (hit === null) {
    return {
      kind: 'hold',
      text,
      reason: `位置は「緯度,経度」（例 35.68,139.76）か「測れない」で書く: 「${where}」`,
    };
  }
  const lat = Number(hit[1]);
  const lng = Number(hit[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return {
      kind: 'hold',
      text,
      reason: `位置の範囲が外れている（緯度は -90〜90・経度は -180〜180）: 「${where}」`,
    };
  }
  return { kind: 'action', text, action: { kind: 'geolocation', at: { lat, lng } } };
}

/**
 * **2 つ目の窓を見る**（2026-12-16・束 E）。`「設定」の窓を前に出す` / `「設定」の窓に切り替える` /
 * `「設定」の窓を見る`。題は「含む」で探す（mac の窓の題は「設定 — メモ」のように後ろが付く）。
 */
const WINDOW =
  /^「(?<title>[^」]+)」の(?:窓|ウィンドウ)(?:を(?:前に出す|前面に出す|手前に出す|見る|選ぶ)|に(?:切り替える|切り換える|移る))$/;

/** `AdapterCapabilities.windows` を名乗る相手にだけ回す（mac のデスクトップ）。 */
function planWindow(text: string, title: string, windows: boolean): PlannedStep {
  if (!windows) {
    return {
      kind: 'hold',
      text,
      reason: `この相手は窓を選べない（選べるのは mac のデスクトップだけ）。人が「${title}」の窓を前に出してください`,
    };
  }
  return { kind: 'action', text, action: { kind: 'window', title } };
}

/** **長押し**（2026-12-14）。`「X」を長押しする` / `「X」を 2 秒長押しする`。**鉤括弧が要る**（キーの話と分ける）。 */
const LONG_PRESS =
  /^「(?<target>[^」]+)」を\s*(?:(?<secs>\d+(?:\.\d+)?)\s*秒)?\s*(?:長押し|ロングタップ|ロングプレス)(?:する)?$/;

/** `AdapterCapabilities.longPress` を名乗る相手にだけ回す。長さの上限は 10 秒（打ち間違いで止まり続けない）。 */
function planLongPress(
  text: string,
  groups: Record<string, string | undefined>,
  longPress: boolean,
): PlannedStep {
  const ref = groups['target'] ?? '';
  if (!longPress) {
    return {
      kind: 'hold',
      text,
      reason: `この相手は長押しを送れない（送れるのは Android・iPhone・Chrome 系のウェブ）: 「${ref}」`,
    };
  }
  const secs = groups['secs'];
  if (secs === undefined) {
    return { kind: 'action', text, action: { kind: 'longPress', target: { at: 'element', ref } } };
  }
  const ms = Math.round(Number(secs) * 1000);
  if (!Number.isFinite(ms) || ms <= 0 || ms > 10_000) {
    return { kind: 'hold', text, reason: `長押しの長さは 0 より大きく 10 秒まで: ${secs} 秒` };
  }
  return {
    kind: 'action',
    text,
    action: { kind: 'longPress', target: { at: 'element', ref }, durationMs: ms },
  };
}

/** `「X」をダブルクリックする` / `「X」セルをダブルクリックする`（#42）。**鉤括弧が要る。** */
const DOUBLE_TAP =
  /^「(?<target>[^」]+)」(?<kind>ボタン|リンク|メニュー|タブ|チェックボックス|セル)?をダブルクリックする$/;

/** `「X」をタップする` / `X をタップする`（クリックも同じ扱い） */
const TAP = /^(?:「(?<target>[^」]+)」|(?<bare>.+?))を(?:タップ|クリック)する?$/;
/**
 * `「X」を押す` / `「X」を押下する`。**日本語の button は「押す」と書かれる。**
 *
 * 2026-09-07、実物の検証シート 55 行（あるデスクトップアプリのもの）を通したら、
 * 「「⚙ 管理」を押す」のような行がすべて落ちた。
 *
 * **鉤括弧を必須にしている。**「Win+← を押す」「Enter を押す」は**キーの話**で、
 * 画面に見えている文字ではない。「クリック」なら括弧が無くても要素だと決まるが、
 * 「押す」は決まらない。**決まらないものを当てにいかない。**
 */
const PRESS = /^「(?<target>[^」]+)」を押(?:す|下する)$/;

/**
 * `Enter キーを押す` / `Ctrl+Enter キーを押す`（外部レビュー meta-taro/git-qa#6）。
 *
 * > 同じクエリがキーボードでは通り、ボタンでは通らないなら、不具合はボタンの配線にある。
 * > No.5 は飾りではなく、どちらが壊れているかを分ける 1 行。
 *
 * **鉤括弧＝画面の要素、という決まりは崩さない。****「キー」の 1 語で決める。**
 * **`「Enter」キーを押す` も同じ**（#42・括弧の有無で意図は変わらない）。
 * 括弧なしの「Enter を押す」は、いまも決められない —— ただし
 * **決められないと言うだけでなく、どう書けばよいかを言う**（下の `HOLD_PRESS`）。
 */
const KEY_PRESS = /^(?:「(?<quoted>[^」\s]+)」|(?<key>[^\s「」]+))\s*キーを押(?:す|下する)$/;

/** 括弧なしで「押す」と書かれたもの。**書き方を教えるためだけに見る。** */
const BARE_PRESS = /^(?<what>[^「」]+?)を押(?:す|下する)$/;

/** `「X」を起動する` / `X を起動する` */
const LAUNCH = /^(?:「(?<target>[^」]+)」|(?<bare>.+?))\s*を(?:(?:起動|開始)する|開く)$/;
/** シートの見出しが宣言したアプリを指す言い方。**特定のアプリ名は含めない。** */
/**
 * `「X」が見えるまで送る` / `「X」が見えるまで上へ送る` / `「X」が表示されるまでスクロールする`（C109）。
 *
 * キーを決まった回数押す書き方は、**画面が長くなると同じ所に来なくなる。**
 * 止まる所を「何が見えたか」で書けば、長さに左右されない。**向きを書かなければ下。**
 */
const SEEK =
  /^「(?<target>[^」]+)」が(?:見える|表示される|出る)まで(?:(?<dir>下|上)[へに])?(?:送る|スクロールする)$/;
/** 括弧なしの「見えるまで送る」。**書き方を教えるためだけに見る。** */
const BARE_SEEK =
  /^(?<what>[^「」]+?)が(?:見える|表示される|出る)まで(?:(?:下|上)[へに])?(?:送る|スクロールする)$/;

/**
 * `「キャンバス」の中を (10,10) から (200,120) へなぞる`（2026-12-17・12 月の改善案 D）。
 *
 * 押す所に名前が無い相手（キャンバス・署名欄・地図）を、**名前のある部品の左上からの座標**で指す。
 * 画面全体の座標ではないので、窓の位置や大きさが変わっても同じ所を指す。
 * 押したまま動かして離す（線を引く）ので、`drag` にする。見えるまで送る「なぞり」（スクロール）とは別。
 */
const NUM = String.raw`\s*(-?\d+)\s*`;
const PAIR = String.raw`[(（]${NUM}[,、，]${NUM}[)）]`;
const STROKE_WITHIN = new RegExp(
  String.raw`^「(?<target>[^」]+)」の中を\s*${PAIR}\s*から\s*${PAIR}\s*[へに]\s*なぞる$`,
);
/** 座標の無い「の中をなぞる」。**書き方を教えるためだけに見る。** */
const BARE_STROKE_WITHIN = /^「(?<target>[^」]+)」の中を.*なぞる$/;

/** `「A」を「B」へドラッグする`。**なぞる（スクロール）とは別物。** */
const DRAG =
  /^(?:「(?<from>[^」]+)」|(?<fromBare>.+?))を(?:「(?<to>[^」]+)」|(?<toBare>.+?))[へに](?:ドラッグ(?:＆|&|アンド)?(?:ドロップ)?)する$/;
const THE_APP = /^(?:対象)?アプリ(?:ケーション)?$/;
/**
 * ウェブの言い方。**実物のシートは「ページを開く」と書く。**
 *
 * 2026-09-06、見本のシートが 1 行目「ページを起動する」で止まった。
 * Android のパッケージ名しか通していなかったのが理由（C40 と同じ形）。
 */
const THE_PAGE = /^(?:対象)?(?:ページ|画面|サイト)$/;
/** そのまま書かれた行き先。**`# 対象:` が無くてもここだけは決まる。** */
const URL_ID = /^https?:\/\/\S+$/;
/**
 * 対象側の識別子として通す形。Android のパッケージ名（`com.example.app`）。
 * **表示名（「設定」）は通さない。**どのパッケージかは端末と地域で変わるので、
 * 当てにいくと別のアプリを起動したまま画面が動き、通ったように見える。
 */
const APP_ID = /^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

/** 端末の `input text` は IME を経由しないので、ASCII の範囲しか送れない。 */
const ASCII_ONLY = /^[\x20-\x7e]*$/;

function planType(
  text: string,
  target: string | undefined,
  textInput: 'none' | 'ascii-only' | 'any',
  values: ValueSource | undefined,
): PlannedStep {
  // **足跡に出る文。**`$NAME` のときも、ここには `$NAME` のまま残る（値は書かない）。
  const label = target === undefined ? `「${text}」と入力する` : `${target}に「${text}」と入力する`;
  const typeAction = (value: string): Action =>
    target === undefined
      ? { kind: 'type', text: value }
      : { kind: 'type', text: value, target: { at: 'element', ref: target } };

  // **送る口を持たない相手。**送ろうとして実行時に落ちるより、人へ回すほうがよい。
  if (textInput === 'none') {
    return {
      kind: 'hold',
      text: label,
      reason: `この相手には文字を送れない。人が入力する必要がある`,
    };
  }

  // **シートに書けない値を外から入れる**（C113）。理由にも足跡にも、値は書かない。
  const name = placeholderName(text);
  if (name !== undefined) {
    if (values === undefined) {
      return {
        kind: 'hold',
        text: label,
        reason: `値 $${name} を外から渡す口が、この入口には無い。人が入力する必要がある`,
      };
    }
    const value = values(name);
    if (value === undefined || value === '') {
      return {
        kind: 'hold',
        text: label,
        reason: `値 $${name} が渡されていない（git-qa を起こす環境に ${name} を置く）。人が入力する必要がある`,
      };
    }
    if (textInput === 'ascii-only' && !ASCII_ONLY.test(value)) {
      return {
        kind: 'hold',
        text: label,
        reason: `端末の入力は IME を通らないので $${name} の値を送れない（値は書かない）。人が入力する必要がある`,
      };
    }
    return { kind: 'action', text: label, action: typeAction(value), secret: true };
  }

  if (textInput === 'ascii-only' && !ASCII_ONLY.test(text)) {
    // 黙って化けた文字を打つより、送れないと言うほうがよい（adapter-android と同じ判断）。
    return {
      kind: 'hold',
      text: label,
      reason: `端末の入力は IME を通らないので「${text}」を送れない。人が入力する必要がある`,
    };
  }
  return { kind: 'action', text: label, action: typeAction(text) };
}

/**
 * 起動先を決める。**書いてあるものだけを使う。**
 *
 * 実物の検証シートは、ほぼ必ず 1 行目が「アプリを起動する」で始まる。
 * ここを落とせないと、どのシートも 1 件目で止まる（2026-09-02 の実行記録がその形だった）。
 */
function planLaunch(
  rawName: string,
  app: string | undefined,
  text: string,
  appId: 'package-or-url' | 'name',
): PlannedStep {
  // 書き手は「URL を開く」と空けて書く。**前後の空白で行き先を見失わない。**
  const named = rawName.trim();

  // 名前で指す相手なら、書いてあるものをそのまま使う。
  const usable = (value: string): boolean =>
    appId === 'name' ? value.trim() !== '' : APP_ID.test(value) || URL_ID.test(value);

  // 行き先がそのまま書いてある。
  if (appId !== 'name' && (APP_ID.test(named) || URL_ID.test(named))) {
    return { kind: 'action', text, action: { kind: 'launch', app: named } };
  }

  // 「アプリ」「ページ」のように**対象そのもの**を指している。見出しが宣言した先へ行く（C40）。
  const theTarget = THE_APP.test(named) || THE_PAGE.test(named);
  if (!theTarget) {
    return {
      kind: 'hold',
      text,
      reason:
        `どこを開くか決められない: ${named}。` +
        'パッケージ名（例 com.example.app）か URL（例 http://localhost:3000/）で書く',
    };
  }
  if (app === undefined) {
    return {
      kind: 'hold',
      text,
      reason:
        '開く先が分からない。シートの見出し「# 対象:」に' +
        'パッケージ名（例 com.example.app）か URL（例 http://localhost:3000/）を書く',
    };
  }
  if (usable(app)) {
    return { kind: 'action', text, action: { kind: 'launch', app } };
  }
  /**
   * **どの見出しを見たかを出す**（外部レビュー meta-taro/git-qa#37）。
   *
   * > `行き先` を書いた側としては、**書いたものが効いていないのか、書き方が違うのか**が
   * > 切り分けられませんでした
   *
   * ここへ渡ってくる `app` は **`行き先` が在ればそちら、無ければ `対象`**
   * （`sheetDestination`）。**どちらを見たかを言わないと、
   * `行き先` を書いた人の視界に、自分の書いたものが入らない。**
   */
  return {
    kind: 'hold',
    text,
    reason:
      `シートの見出し（「# 行き先:」が在ればそちら、無ければ「# 対象:」）が、` +
      `パッケージ名でも URL でもない: ${app}`,
  };
}

function planOneStep(
  text: string,
  app: string | undefined,
  textInput: 'none' | 'ascii-only' | 'any',
  appId: 'package-or-url' | 'name',
  keyInput: boolean,
  can: Can,
  values: ValueSource | undefined,
): PlannedStep {
  const command = COMMAND.exec(text);
  if (command?.groups) return planCommand(text, command.groups['command'] ?? '', can.commands);

  const double = DOUBLE_TAP.exec(text);
  if (double?.groups) return planDoubleTap(text, double.groups, can);

  const seek = SEEK.exec(text);
  if (seek?.groups) {
    const direction = seek.groups['dir'] === '上' ? 'up' : 'down';
    return { kind: 'seek', text, target: seek.groups['target'] ?? '', direction };
  }
  const bareSeek = BARE_SEEK.exec(text);
  if (bareSeek?.groups) {
    // **鉤括弧＝画面の文字、の決まりは崩さない。**どう書けばよいかを言う。
    const what = (bareSeek.groups['what'] ?? '').trim();
    return {
      kind: 'hold',
      text,
      reason: `何が見えたら止まるかを鉤括弧で囲んでください（例: 「${what}」が見えるまで送る）`,
    };
  }

  const long = LONG_PRESS.exec(text);
  if (long?.groups) return planLongPress(text, long.groups, can.longPress);

  const geo = GEOLOCATION.exec(text);
  if (geo?.groups) return planGeolocation(text, geo.groups['where'] ?? '', can.geolocation);

  const win = WINDOW.exec(text);
  if (win?.groups) return planWindow(text, (win.groups['title'] ?? '').trim(), can.windows);

  const prefixed = PREFIX_TAP.exec(text);
  if (prefixed?.groups) return planPrefixTap(text, prefixed.groups, can.elementKinds);

  const kinded = TAP_KIND.exec(text);
  if (kinded?.groups) return planKindTap(text, kinded.groups, can.elementKinds);

  const into = TYPE_INTO.exec(text);
  if (into?.groups) {
    const target = into.groups['target'] ?? into.groups['bare'];
    return { ...planType(into.groups['text'] ?? '', target, textInput, values), text };
  }

  const only = TYPE_ONLY.exec(text);
  if (only?.groups) {
    return { ...planType(only.groups['text'] ?? '', undefined, textInput, values), text };
  }

  const launch = LAUNCH.exec(text);
  if (launch?.groups) {
    const named = launch.groups['target'] ?? launch.groups['bare'] ?? '';
    return planLaunch(named, app, text, appId);
  }

  const stroke = STROKE_WITHIN.exec(text);
  if (stroke?.groups) {
    const ref = stroke.groups['target'] ?? '';
    const [x1, y1, x2, y2] = stroke.slice(2, 6).map(Number);
    return {
      kind: 'action',
      text,
      action: {
        kind: 'drag',
        from: { at: 'within', ref, x: x1 ?? 0, y: y1 ?? 0 },
        to: { at: 'within', ref, x: x2 ?? 0, y: y2 ?? 0 },
      },
    };
  }
  const bareStroke = BARE_STROKE_WITHIN.exec(text);
  if (bareStroke?.groups) {
    const ref = bareStroke.groups['target'] ?? '';
    return {
      kind: 'hold',
      text,
      reason: `部品の中をなぞるときは、左上からの座標を 2 つ書いてください（例: 「${ref}」の中を (10,10) から (200,120) へなぞる）`,
    };
  }

  const drag = DRAG.exec(text);
  if (drag?.groups) {
    const from = drag.groups['from'] ?? drag.groups['fromBare'] ?? '';
    const to = drag.groups['to'] ?? drag.groups['toBare'] ?? '';
    return {
      kind: 'action',
      text,
      action: {
        kind: 'drag',
        from: { at: 'element', ref: from.trim() },
        to: { at: 'element', ref: to.trim() },
      },
    };
  }

  const tap = TAP.exec(text);
  if (tap?.groups) {
    const ref = tap.groups['target'] ?? tap.groups['bare'] ?? '';
    return { kind: 'action', text, action: { kind: 'tap', target: { at: 'element', ref } } };
  }

  const press = PRESS.exec(text);
  if (press?.groups) {
    const ref = press.groups['target'] ?? '';
    return { kind: 'action', text, action: { kind: 'tap', target: { at: 'element', ref } } };
  }

  const key = KEY_PRESS.exec(text);
  if (key?.groups) {
    // `「Enter」キーを押す` とも書ける（#42）。**「キー」の 1 語で決める**ので、括弧は意図を変えない。
    const named = key.groups['quoted'] ?? key.groups['key'] ?? '';
    // **送れない相手には回さない**（C20）。走らせて落ちるより、人へ回すほうが読める。
    if (!keyInput) {
      return {
        kind: 'hold',
        text,
        reason: `この相手にはキー（${named}）を送れない。人が押す必要がある`,
      };
    }
    return { kind: 'action', text, action: { kind: 'key', key: named } };
  }

  const bare = BARE_PRESS.exec(text);
  if (bare?.groups) {
    // **決められないと言うだけで終わらせない。**どう書けば動くかを、その場で言う。
    const what = (bare.groups['what'] ?? '').trim();
    return {
      kind: 'hold',
      text,
      reason:
        `「${what}」が画面の文字なのかキーなのか決められない。` +
        `画面の要素なら「${what}」を押す、キーなら ${what} キーを押す、と書いてください`,
    };
  }

  return {
    kind: 'hold',
    text,
    reason: `この手順を操作へ落とせない: ${text}`,
  };
}

/**
 * 手順の欄を 1 手順ずつに割って、操作へ落とす。
 *
 * **空の操作列は返さない。**「やることが無い」と「読めなかった」が区別できなくなる。
 *
 * `app` は、シートの見出しが宣言した対象アプリの識別子。「アプリを起動する」の行き先になる。
 */
export function planSteps(stepsText: string, options: PlanOptions = {}): PlannedStep[] {
  const lines = stepsText
    .split(/\r?\n/)
    .map((line) => line.replace(NUMBERING, '').trim())
    .filter((line) => line !== '');

  if (lines.length === 0) {
    return [{ kind: 'hold', text: stepsText.trim(), reason: '手順が空' }];
  }
  const textInput = options.textInput ?? 'ascii-only';
  const appId = options.appId ?? 'package-or-url';
  // **キーを送れるかは相手が名乗る**（外部レビュー #6）。ここで推し量らない。
  const keyInput = options.keyInput ?? true;
  const can: Can = {
    elementKinds: options.elementKinds ?? false,
    doubleClick: options.doubleClick ?? false,
    geolocation: options.geolocation ?? false,
    longPress: options.longPress ?? false,
    windows: options.windows ?? false,
    commands: options.commands ?? false,
  };
  return lines.map((line) => {
    const human = HUMAN.exec(line);
    if (human !== null) return planHuman(line, human.groups?.['task'] ?? '', options.humanHand);
    return planOneStep(line, options.app, textInput, appId, keyInput, can, options.values);
  });
}

/** `（人）ログインする`・`(人) …`・`人: …`・`人：…`（C147）。 */
const HUMAN = /^(?:[（(]人[）)]|人\s*[:：])\s*(?<task>.*)$/;

function planHuman(text: string, task: string, humanHand = false): PlannedStep {
  const what = task.trim();
  if (what === '') {
    return { kind: 'hold', text, reason: '人がやることが書かれていない（（人）のあとに書く）' };
  }
  if (!humanHand) {
    return {
      kind: 'hold',
      text,
      reason: `人がやる行（${what}）。人が見ている実行で流す（自動の実行には渡す相手が居ない）`,
    };
  }
  return { kind: 'human', text, task: what };
}

/** `「cargo test」を流す`・`「ls」を実行する`（C146）。 */
const COMMAND = /^「(?<command>[^」]+)」を(?:流す|実行する)$/;

function planCommand(text: string, command: string, commands: boolean): PlannedStep {
  if (!commands) {
    return {
      kind: 'hold',
      text,
      reason:
        'コマンドを流せるのは、画面の無い相手の入口（pnpm run:sheet:cli）だけ' +
        '（流す前に全文を人に見せて、人が押してから流す）',
    };
  }
  return { kind: 'command', text, command: command.trim() };
}

/** 画面に在るかどうかで決まる期待結果。 */
export interface ExpectationContains {
  readonly kind: 'contains';
  readonly text: string;
  /**
   * **何を読んで見るか**（C123）。無ければ画面の文字（`innerText`）。
   * `html` はブラウザが持つ DOM を文字にしたもの —— 画面に出ない head の中身を見るため。ウェブだけ。
   * `output` は、その件で流したコマンドの出力（C146・画面の無い相手だけ）。
   */
  readonly source?: ExpectationSource;
  /**
   * **この種類の部品の字は数に入れない**（2026-12-17・束 C）。`（ボタンの字は除く）`。
   * 相手が部品の木からその種類を除いた文字（`textExcept`）を言えるときだけ見られる。
   */
  readonly except?: ElementKind;
}

/**
 * **無いこと**（2026-11-27・C123）。
 *
 * 「在る」の逆ではない。**待つ長さいっぱい読み続けて、一度も出なければ通す。**
 * 一瞬を見て「無い」と言うと、まだ描かれていないだけのものが通る。
 */
export interface ExpectationAbsent {
  readonly kind: 'absent';
  readonly text: string;
  readonly source?: ExpectationSource;
  readonly except?: ElementKind;
}

/**
 * **新しく出る**（2026-12-14・12 月の改善案の束 C）。`「未読」が新しく出る`。
 *
 * 「在る」は、押す前から在る文字だと何も確かめていない（`wasAlreadyThere` が止める）。
 * **同じ文字が 1 つ増える**こと（一覧に 1 行増えた・通知が 1 つ足された）は、
 * 押す前の数と押したあとの数を比べて言える。
 */
export interface ExpectationMore {
  readonly kind: 'more';
  readonly text: string;
  readonly except?: ElementKind;
}

/** 何を読んで見るか。無ければ画面の文字。 */
export type ExpectationSource = 'html' | 'output';

/** **終了コード**（C146）。`終了コードが 0`。その件で最後に流したコマンドの終わり方。 */
export interface ExpectationExit {
  readonly kind: 'exit';
  readonly code: number;
}

/**
 * **ファイルの末尾**（C146）。`ファイル「out.log」の末尾に「完了」が出る`。
 * 場所はシートの置き場所から数える。末尾は最後の 20 行。
 */
export interface ExpectationFileTail {
  readonly kind: 'fileTail';
  readonly path: string;
  readonly text: string;
}

/** 数の比べ方。 */
export type NumberOp = '>=' | '<=' | '>' | '<' | '==';

/**
 * **数で比べる**（2026-12-14・束 C）。`「N 件」の N が 3 以上`。
 *
 * 鉤括弧の中の `N` が数の置き場。画面の文字からその形を探し、N を `value` と比べる。
 */
export interface ExpectationNumber {
  readonly kind: 'number';
  /** `N` を含む形（`N 件`）。 */
  readonly text: string;
  readonly op: NumberOp;
  readonly value: number;
}

/**
 * **この欄の中に出る**（2026-12-16・束 C）。`「保存しました」が「メッセージ」の中に表示される`。
 *
 * 在るかだけでは、画面のどこに出たかを見ていない（別の欄のエラー・前から在る同じ語）。
 * **文字の枠が、その欄の枠の中に在るか**を、相手が言う絵の画素の枠で比べる（`textBoxes` と `fieldBoxes`）。
 */
export interface ExpectationWithin {
  readonly kind: 'within';
  readonly text: string;
  /** 欄の名前（名札）。`fieldBoxes` で枠を聞く。 */
  readonly field: string;
}

/** 機械では決められない期待結果。**人が見るしかない。** */
export interface ExpectationHold {
  readonly kind: 'hold';
  readonly reason: string;
}

export type ExpectationCheck =
  | ExpectationContains
  | ExpectationAbsent
  | ExpectationMore
  | ExpectationNumber
  | ExpectationWithin
  | ExpectationExit
  | ExpectationFileTail
  | ExpectationHold;

/** 機械で見られる期待結果（判断保留でないもの）。 */
export type ExpectationLookup =
  ExpectationContains | ExpectationAbsent | ExpectationMore | ExpectationNumber | ExpectationWithin;

const QUOTED = /「([^」]*)」/g;

/**
 * **画面に出る文字を指している**と読める言い方（外部レビュー meta-taro/git-qa#27）。
 *
 * 鉤括弧の**すぐ後ろ**を見る。**文末ではない** ——
 * 「「…」と表示され、保存されない」のように、
 * **画面の文字を指したうえで別のことも言う**書き方が普通にあるため。
 */
const SHOWN_AFTER: readonly string[] = [
  'と表示され',
  'が表示され',
  'は表示され',
  'も表示され',
  'と出',
  'が出',
  'は出',
  'と書かれ',
  'が書かれ',
  'と見え',
  'が見え',
  'と現れ',
  'が現れ',
];

/**
 * 打ち消し。**「出ない」は、待ち時間いっぱい見て現れなければ無い、と見る**（C123）。
 * 見落とすと**言っていることの逆**（在れば合格）を判定することになるので、ここで必ず拾う。
 */
const NOT_SHOWN = /^(?:ない|ず|ません|なくなる|なくなっている|ていない)/;

/**
 * **打ち消しが混じっていないか**（文のどこにあっても見る・2026-09-24）。
 *
 * 前は「鉤括弧の直後が `と表示される` か」だけを見ていた。
 * **人が読んで分かる文を書けるようにした**ので、**否定は文全体から探す。**
 *
 * `「保存しました」と表示されない` / `「定休日」の日は押せない` / `「送信」が押せません`
 */
const DENIES = /(?:ない|ず(?:に)?$|ません|なくなる|なくなっている|ていない|不可|できず)/;

/**
 * **鉤括弧の中を機械が見て、前後の文はそのまま人に見せる**（2026-09-24・人の指示）。
 *
 * 期待結果が `「日本語」と表示される` だけでは**「どこに」が無い。**
 * **プルダウンが開き、2 番目で「日本語」を選べる**、のように書きたい、という指摘。
 *
 * 前は**鉤括弧の直後が「と表示される」などのときだけ**受け取っていた。
 * そのため **「どこに」「どうなったか」「何ができるか」が 1 文字も書けず**、
 * **判定する人は、画面のどこを見ればよいか分からなかった**（4〜5 回指摘された）。
 *
 * **機械が見るのは、いまも鉤括弧の中の文字が在るかだけ。**そこは変えない。
 * **変えたのは、人が読む分を書けるようにしたこと。**
 *
 * **否定だけは弾く**（#27）。**言っていることの逆**を判定させない ——
 * 「「定休日」の日は押せない」が**文字探しに化ける**と、**押せることを確かめずに合格が付く。**
 */
function screenReading(whole: string, after: string): 'contains' | 'absent' | undefined {
  /**
   * **1. 鉤括弧の直後が「と表示される」なら、今までどおり。**
   *
   * その言い方のときだけ、**打ち消しはその直後**を見る ——
   * `「本文を入力してください」と表示され、保存されない` は
   * **「表示される」ことを言っている。**後ろの「保存されない」は別の話なので通す。
   *
   * **直後が打ち消しなら「無いこと」の検査**（C123）。`「ヘッダー」が表示されない`。
   * 待ち切ってから言うので、「在る」の逆を一瞬で判定することにはならない。
   */
  const rest = after.trimStart();
  for (const word of SHOWN_AFTER) {
    if (!rest.startsWith(word)) continue;
    return NOT_SHOWN.test(rest.slice(word.length)) ? 'absent' : 'contains';
  }

  /**
   * **2. それ以外は、人が読む文として受け取る**（2026-09-24・人の指示）。
   *
   * `プルダウンが開閉し、2 番目に「日本語」が選択できる`
   *
   * **打ち消しが文のどこかに在れば受け取らない** ——
   * 「「定休日」の日は押せない」が**文字探しに化ける**と、
   * **押せることを確かめずに合格が付く**（#27）。
   */
  return DENIES.test(whole) ? undefined : 'contains';
}

/**
 * **新しく出る言い方**（2026-12-14・束 C）。鉤括弧の直後だけを見る。打ち消しが続けば採らない
 * （「新しく出ない」は、言っていることの逆を判定しないために人へ渡す）。
 */
const NEW_AFTER: readonly string[] = [
  'が新しく表示され',
  'が新たに表示され',
  'が新しく出',
  'が新たに出',
  'が新しく現れ',
  'が新たに現れ',
  'が増え',
  'も増え',
];

function newReading(after: string): 'more' | undefined {
  const rest = after.trimStart();
  for (const word of NEW_AFTER) {
    if (!rest.startsWith(word)) continue;
    return NOT_SHOWN.test(rest.slice(word.length)) ? undefined : 'more';
  }
  return undefined;
}

/**
 * **数で比べる言い方**（2026-12-14・束 C）。`「N 件」の N が 3 以上`。
 * 鉤括弧の中に `N` が**ちょうど 1 つ**。無ければ数の置き場が無く、2 つ以上ならどれを比べるか決められない。
 */
const NUMBER_AFTER =
  /^\s*の\s*N\s*(?:が|は)\s*(\d+(?:\.\d+)?)\s*(以上|以下|より多い|より大きい|を超える|より少ない|より小さい|未満|と等しい|と同じ|に等しい)/;

const NUMBER_OPS: Readonly<Record<string, NumberOp>> = {
  以上: '>=',
  以下: '<=',
  より多い: '>',
  より大きい: '>',
  を超える: '>',
  より少ない: '<',
  より小さい: '<',
  未満: '<',
  と等しい: '==',
  と同じ: '==',
  に等しい: '==',
};

function numberReading(
  text: string,
  after: string,
): ExpectationNumber | ExpectationHold | undefined {
  const hit = NUMBER_AFTER.exec(after);
  if (hit === null) return undefined;
  const op = NUMBER_OPS[hit[2] ?? ''];
  if (op === undefined) return undefined;
  const places = (text.match(/N/g) ?? []).length;
  // **数を比べると言っているのに、数の置き場が決まらない**なら、文字探しに化けさせず人へ渡す。
  if (places !== 1) {
    return {
      kind: 'hold',
      reason:
        places === 0
          ? `数で比べるには、鉤括弧の中に数の置き場 N を 1 つ書く（例 「N 件」の N が 3 以上）: 「${text}」`
          : `鉤括弧の中に N が ${String(places)} つあり、どれを比べるか決められない: 「${text}」`,
    };
  }
  return { kind: 'number', text, op, value: Number(hit[1]) };
}

/**
 * **HTML を見る言い方**（2026-11-27・C123）。`HTML に「…」が含まれる` / `ページの HTML に「…」が在る`。
 *
 * 画面に出ない head の中身（`<meta name="robots" content="noindex">`）は、画面の文字では見えない。
 * **「HTML に」と書いたときだけ**、ブラウザが持つ DOM の文字を見る。書かなければ今までどおり画面の文字。
 */
const HTML_BEFORE = /(?:ページの)?\s*HTML\s*(?:に|の中に)\s*$/i;
const HTML_AFTER = /^(?:が|は|も)?\s*(?:含まれ|入っ|在|あ|書かれ)/;

function htmlReading(before: string, after: string): 'contains' | 'absent' | undefined {
  if (!HTML_BEFORE.test(before)) return undefined;
  const rest = after.trimStart();
  if (!HTML_AFTER.test(rest)) return undefined;
  return DENIES.test(rest) ? 'absent' : 'contains';
}

/**
 * 期待結果を、機械で見られる形に落とす。
 *
 * **落とせるのは 2 つとも満たすときだけ。**
 *
 * 1. 鉤括弧が 1 組（2 つ以上あるとどちらを見ればよいか決められない）
 * 2. **その後ろが「画面に出る文字を指す言い方」**（外部レビュー meta-taro/git-qa#27）
 *
 * 2 を見ていなかったので、**判定として成立しない行が「機械で判定できた行」として
 * 結果に並んでいた。**
 *
 * ```text
 * contains("選択できない")  <= 今日から 2 日後までが「選択できない」状態になっている
 * contains("定休日")       <= 「定休日」の日は押せない
 * ```
 *
 * 前者は**実装が正しくても必ず落ちる。**後者は**押せることを一度も確かめずに合格が付く。**
 * **曖昧なら人へ渡す。**
 */
export function planExpectation(expectedText: string): ExpectationCheck {
  const except = exceptReading(expectedText);
  if (except === undefined) return planExpectationBody(expectedText);
  if (except.kind === undefined) {
    return {
      kind: 'hold',
      reason:
        `「${except.word}」の字は除けない。除けるのは ${Object.keys(KIND_WORDS).join('・')} ` +
        `（例 「保存」が表示される（ボタンの字は除く））: ${expectedText.trim()}`,
    };
  }
  const planned = planExpectationBody(except.rest);
  if (planned.kind === 'hold') return planned;
  // **除けるのは、在る・無い・新しく出る だけ。**数の比べ・欄の中・HTML には種類の字の区別が無い。
  if (
    planned.kind === 'number' ||
    planned.kind === 'within' ||
    planned.kind === 'exit' ||
    planned.kind === 'fileTail' ||
    ('source' in planned && planned.source !== undefined)
  ) {
    return {
      kind: 'hold',
      reason:
        `「${except.word}の字は除く」が付けられるのは、在る・無い・新しく出る の言い方だけ: ` +
        expectedText.trim(),
    };
  }
  return { ...planned, except: except.kind };
}

/** 種類の、シートでの呼び名（`KIND_WORDS` の逆引き）。注記に書くのに使う。 */
export function kindWord(kind: ElementKind): string {
  return Object.entries(KIND_WORDS).find(([, k]) => k === kind)?.[0] ?? kind;
}

/**
 * **末尾の「（ボタンの字は除く）」**（2026-12-17・束 C）。`（ボタンは除く）`・`(タブの文字を除く)` も同じ。
 * 種類の語は押すときと同じ `KIND_WORDS`。知らない語なら `kind` を空にして返す（黙って文字探しにしない）。
 */
const EXCEPT_SUFFIX =
  /[（(]\s*(?<word>[^（）()]+?)\s*(?:の(?:字|文字))?\s*(?:は|を)?\s*除く\s*[）)]\s*$/;

function exceptReading(
  expectedText: string,
):
  | { readonly rest: string; readonly word: string; readonly kind: ElementKind | undefined }
  | undefined {
  const hit = EXCEPT_SUFFIX.exec(expectedText);
  if (hit?.groups === undefined || hit.index === undefined) return undefined;
  const word = (hit.groups['word'] ?? '').trim();
  return { rest: expectedText.slice(0, hit.index), word, kind: KIND_WORDS[word] };
}

/** `終了コードが 0`・`終了コードが 2 になる`（C146）。 */
const EXIT = /^\s*終了コードが\s*(?<code>\d+)\s*(?:になる|である|で終わる)?\s*[。.]?\s*$/;
/** `ファイル「out.log」の末尾に「完了」が出る`（C146）。 */
const FILE_TAIL =
  /^\s*ファイル「(?<path>[^」]+)」の末尾に「(?<text>[^」]+)」(?:が|は)?\s*(?:出る|在る|ある|書かれ(?:る|ている)|入る|含まれる)\s*[。.]?\s*$/;
const OUTPUT_BEFORE = /(?:コマンドの)?\s*出力\s*(?:に|の中に)\s*$/;
const OUTPUT_AFTER = /^(?:が|は|も)?\s*(?:出|含まれ|入っ|在|あ|表示され)/;

function outputReading(before: string, after: string): 'contains' | 'absent' | undefined {
  if (!OUTPUT_BEFORE.test(before)) return undefined;
  const rest = after.trimStart();
  if (!OUTPUT_AFTER.test(rest)) return undefined;
  return DENIES.test(rest) ? 'absent' : 'contains';
}

function planExpectationBody(expectedText: string): ExpectationCheck {
  const exit = EXIT.exec(expectedText);
  if (exit?.groups) return { kind: 'exit', code: Number(exit.groups['code']) };
  const tail = FILE_TAIL.exec(expectedText);
  if (tail?.groups) {
    return { kind: 'fileTail', path: tail.groups['path'] ?? '', text: tail.groups['text'] ?? '' };
  }

  const matches = [...expectedText.matchAll(QUOTED)].filter((m) => (m[1] ?? '') !== '');

  // **この欄の中に出る**（束 C）。鉤括弧 2 つのうち、この言い方だけは機械で見られる。
  const within = matches.length === 2 ? withinReading(expectedText) : undefined;
  if (within !== undefined) return within;

  if (matches.length === 1) {
    const hit = matches[0] as RegExpMatchArray;
    const at = hit.index ?? 0;
    const before = expectedText.slice(0, at);
    const after = expectedText.slice(at + hit[0].length);
    const text = hit[1] as string;

    // **HTML を見ると書いてあれば、HTML**（C123）。ウェブだけの口で、無い相手では実行側が判断保留にする。
    const html = htmlReading(before, after);
    if (html !== undefined) return { kind: html, text, source: 'html' };
    // **コマンドの出力に**（C146）。画面の無い相手だけの口で、無い相手では実行側が判断保留にする。
    const output = outputReading(before, after);
    if (output !== undefined) return { kind: output, text, source: 'output' };

    // **新しく出る・数で比べる**（束 C）。どちらも鉤括弧の直後の言い方で決まる。
    const more = newReading(after);
    if (more !== undefined) return { kind: more, text };
    const number = numberReading(text, after);
    if (number !== undefined) return number;

    const screen = screenReading(expectedText, after);
    if (screen !== undefined) return { kind: screen, text };
    /**
     * **言い換えを勧めない**（#27 のいちばん効いている指摘）。
     *
     * > **但し書きに従うほど、判定が間違った方向に確定します。**
     *
     * 「書き換えれば通る」と読ませると、**hold（正直に放棄した状態）から、
     * 言っていることの逆を判定する状態へ移る。**
     */
    return {
      kind: 'hold',
      reason:
        '期待結果に打ち消し（〜ない／〜ません）が入っているので人が見る。' +
        'この道具が言い切れるのは**画面に出る文字が在る／無い**だけなので、' +
        `**できないこと・押せないこと**は確かめられない: ${expectedText.trim()}`,
    };
  }

  const reason =
    matches.length === 0
      ? '期待結果を機械で判定できないので人が見る' +
        `（**画面に出る文字**を「…」で囲むと、そこだけを機械が見る。前後は人が読む文でよい）: ${expectedText.trim()}`
      : `期待結果に鉤括弧が ${String(matches.length)} 個あり、どれを見るか決められない: ${expectedText.trim()}`;
  return { kind: 'hold', reason };
}

/**
 * **この欄の中に出る言い方**（2026-12-16・束 C）。
 * `「X」が「欄」の中に表示される` / `「X」が「欄」の欄の中に出る` / `「X」が「欄」の枠の中に見える`。
 * 打ち消しが付けば採らない（逆を判定しない）。
 */
const WITHIN =
  /^\s*「(?<text>[^」]+)」(?:が|は|も)「(?<field>[^」]+)」の(?:欄の|枠の|欄の枠の)?(?:中|内|なか)に\s*(?<after>.*)$/;
const WITHIN_AFTER = /^(?:表示され|出|書かれ|見え|現れ|在|あ|入)/;

function withinReading(whole: string): ExpectationWithin | undefined {
  const hit = WITHIN.exec(whole);
  if (hit?.groups === undefined) return undefined;
  const after = hit.groups['after'] ?? '';
  if (!WITHIN_AFTER.test(after)) return undefined;
  if (DENIES.test(after)) return undefined;
  return {
    kind: 'within',
    text: (hit.groups['text'] ?? '').trim(),
    field: (hit.groups['field'] ?? '').trim(),
  };
}

/** `judgeWithin` の返り。通れば、どの文字の枠がどの欄の枠に入っていたかを添える。 */
export interface WithinVerdict {
  readonly result: 'PASS' | 'FAIL';
  /** 比べた文字の枠（無ければ、文字が画面に無かった）。 */
  readonly text?: Box;
  /** 入っていた欄の枠（通ったときだけ）。 */
  readonly field?: Box;
}

/**
 * **文字の枠の中心が、欄の枠の中に在るか**（束 C）。
 *
 * 中心で見るのは、文字の枠が欄の縁に少し掛かる（下線・パディング）のを「外」と言わないため。
 * 欄の枠は数画素ふくらませる（枠線と字の間）。
 */
export function judgeWithin(
  textBoxes: readonly Box[],
  fieldBoxes: readonly Box[],
  slack = 4,
): WithinVerdict {
  const centerIn = (text: Box, field: Box): boolean => {
    const cx = text.x + text.width / 2;
    const cy = text.y + text.height / 2;
    return (
      cx >= field.x - slack &&
      cx <= field.x + field.width + slack &&
      cy >= field.y - slack &&
      cy <= field.y + field.height + slack
    );
  };
  for (const text of textBoxes) {
    const field = fieldBoxes.find((f) => centerIn(text, f));
    if (field !== undefined) return { result: 'PASS', text, field };
  }
  const [first] = textBoxes;
  return first === undefined ? { result: 'FAIL' } : { result: 'FAIL', text: first };
}

/**
 * 画面から取れた文字と突き合わせる。
 *
 * **見ているのは「在るか」だけ。**「〜だけが残る」のような排他は確かめられないので、
 * 呼び出し側が証跡へその旨を残す。
 */
export function judgeExpectation(
  check: ExpectationLookup,
  text: string,
  /** 押す前の画面の文字。**「新しく出る」の比べる元**（読めなければ呼び側が止める）。 */
  before = '',
): 'PASS' | 'FAIL' {
  if (check.kind === 'more')
    return countOf(text, check.text) > countOf(before, check.text) ? 'PASS' : 'FAIL';
  if (check.kind === 'number') {
    const n = readNumber(check, text);
    return n !== undefined && compare(n, check.op, check.value) ? 'PASS' : 'FAIL';
  }
  // `within` は、ここでは文字が在るかだけ（枠の比べは、枠を取れる実行側 `judgeWithin`）。
  const found = text.includes(check.text);
  if (check.kind === 'absent') return found ? 'FAIL' : 'PASS';
  return found ? 'PASS' : 'FAIL';
}

/** その文字が何回出ているか（重ならずに数える）。 */
export function countOf(text: string, needle: string): number {
  if (needle === '') return 0;
  let count = 0;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + needle.length)) {
    count += 1;
  }
  return count;
}

/**
 * **その形の数を画面の文字から読む**（`「N 件」` → `12 件` の 12）。無ければ `undefined`。
 * 桁区切り（`1,204`）は読む。形の中の空白は、画面側で詰まっていても離れていてもよい。
 */
export function readNumber(check: ExpectationNumber, text: string): number | undefined {
  const [head = '', tail = ''] = check.text.split('N');
  const literal = (part: string): string =>
    part
      .trim()
      .split(/\s+/)
      .map((piece) => piece.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('\\s*');
  const pattern = new RegExp(`${literal(head)}\\s*(\\d[\\d,]*(?:\\.\\d+)?)\\s*${literal(tail)}`);
  const hit = pattern.exec(text);
  if (hit === null) return undefined;
  const n = Number((hit[1] ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

function compare(n: number, op: NumberOp, value: number): boolean {
  switch (op) {
    case '>=':
      return n >= value;
    case '<=':
      return n <= value;
    case '>':
      return n > value;
    case '<':
      return n < value;
    case '==':
      return n === value;
  }
}

/**
 * **その判定で読み直しを止めてよいか**（C123）。
 *
 * 「在る」は出た瞬間に決まる（PASS で止める）。**「無い」は出た瞬間にだけ決まる**（FAIL で止める）——
 * 無いまま、は待ち切るまで決まらない。
 */
export function settlesExpectation(check: ExpectationLookup, result: 'PASS' | 'FAIL'): boolean {
  return check.kind === 'absent' ? result === 'FAIL' : result === 'PASS';
}

/**
 * 種類つきで押す（#42）。**種類で絞れない相手には回さない。**
 * 種類を黙って捨てて名前だけで押すと、シートが「ボタン」と言っているのに窓を押しかねない。
 */
function planKindTap(
  text: string,
  groups: Record<string, string | undefined>,
  elementKinds: boolean,
): PlannedStep {
  const ref = groups['target'] ?? '';
  const word = groups['kind'] ?? '';
  const kind = KIND_WORDS[word];
  if (kind === undefined || !elementKinds) {
    return {
      kind: 'hold',
      text,
      reason:
        `この相手は種類（${word}）で絞れない。` +
        `名前だけで探すなら「${ref}」をクリックする、と書いてください`,
    };
  }
  return { kind: 'action', text, action: { kind: 'tap', target: { at: 'element', ref, kind } } };
}

/**
 * **頭の文字で押す**（束 C）。押す先は相手（アダプタ）が自分の部品の名前の中から
 * 「この頭で始まるもの」として探す（`match: 'prefix'`）。画面の文字の行で決めると、
 * ウェブで 1 行に並んだボタン（「受信する 受信履歴」）を 1 つの名前と取り違えた（2026-12-14 実測）。
 * 種類の語は #42 と同じ扱い。
 */
function planPrefixTap(
  text: string,
  groups: Record<string, string | undefined>,
  elementKinds: boolean,
): PlannedStep {
  const prefix = (groups['prefix'] ?? '').trim();
  const word = groups['kind'] ?? '';
  const kind = KIND_WORDS[word];
  if (kind !== undefined && !elementKinds) {
    return {
      kind: 'hold',
      text,
      reason:
        `この相手は種類（${word}）で絞れない。` +
        `名前の頭だけで探すなら「${prefix}」で始まるものを押す、と書いてください`,
    };
  }
  return {
    kind: 'action',
    text,
    action: {
      kind: 'tap',
      target: {
        at: 'element',
        ref: prefix,
        match: 'prefix',
        ...(kind === undefined ? {} : { kind }),
      },
    },
  };
}

/** 相手が名乗った、押し方の能力（#42）。 */
interface Can {
  readonly commands: boolean;
  readonly elementKinds: boolean;
  readonly doubleClick: boolean;
  readonly geolocation: boolean;
  readonly longPress: boolean;
  readonly windows: boolean;
}

/** ダブルクリック（#42）。**送れない相手・種類で絞れない相手には回さない。** */
function planDoubleTap(
  text: string,
  groups: Record<string, string | undefined>,
  can: Can,
): PlannedStep {
  const ref = groups['target'] ?? '';
  const word = groups['kind'];
  if (!can.doubleClick) {
    return {
      kind: 'hold',
      text,
      reason: 'この相手にはダブルクリックを送れない。人が操作する必要がある',
    };
  }
  if (word === undefined) {
    return { kind: 'action', text, action: { kind: 'doubleTap', target: { at: 'element', ref } } };
  }
  const kind = KIND_WORDS[word];
  if (kind === undefined || !can.elementKinds) {
    return {
      kind: 'hold',
      text,
      reason:
        `この相手は種類（${word}）で絞れない。` +
        `名前だけで探すなら「${ref}」をダブルクリックする、と書いてください`,
    };
  }
  return {
    kind: 'action',
    text,
    action: { kind: 'doubleTap', target: { at: 'element', ref, kind } },
  };
}
