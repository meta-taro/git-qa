import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AdapterError,
  kindLabel,
  manyByPrefixMessage,
  noneByKindMessage,
  noneByPrefixMessage,
  outsideBoxMessage,
  pickByPrefix,
  pointWithin,
} from '@git-qa/core';
import type {
  Action,
  ActReport,
  AdapterCapabilities,
  Box,
  ElementKind,
  FieldBoxes,
  LiveView,
  Observation,
  RecordingControl,
  Screenshot,
  TargetAdapter,
  TargetBuild,
  TargetSession,
} from '@git-qa/core';

import { framesFrom, iosArgs, parseIosToolDevices, type IosDevice } from './tool.js';
import {
  countByText,
  createWdaClient,
  pickByText,
  toPoints,
  uncovered,
  type Rect,
  type WdaClient,
} from './wda.js';
import { encodeFrames, mjpegFrames } from './frames.js';

/**
 * iPhone / iPad を **USB 越しに映して見る**アダプタ（2026-09-19・人の指示）。
 *
 * Android と同じく、iPhone / iPad でも検証を録画できるようにする。
 *
 * ## 持っているもの・持っていないもの
 *
 * | | |
 * |---|---|
 * | **見る** | ✅ USB で映す（端末に何も入れない） |
 * | **読む** | ✅ 絵から文字を読む（`git-qa-ocr`・C55 の段 2） |
 * | **押す・打つ** | **WebDriverAgent の口を渡したときだけ**（`GIT_QA_IOS_WDA`・C99）。署名して端末へ入れ、起こすのは人の作業。**実機では未確認** |
 * | **録る** | ✅ 流れてくる絵をそのまま残せる（Android と違い、OS の録画を借りない） |
 *
 * **押せないことを黙らない。**`act` は理由を言って止まる ——
 * 「操作できるつもりで planning が回る」と、**人にも機械にも何が起きたか分からない。**
 *
 * ## 実機で測った（2026-09-25・人が iPhone を繋いだ）
 *
 * | | |
 * |---|---|
 * | 一覧 | ✅ 1 台 |
 * | 1 枚撮る | ✅ 1206x2622・110 KB・**2.7 秒** |
 * | 読む（OCR） | ✅ 8 行・位置と大きさ付き・**1.45 秒** |
 * | 流す | ✅ **5.5 枚/秒・0.54 MB/秒**・取りこぼし 0 |
 *
 * **踏んだ穴はカメラの許可。**iPhone / iPad は「撮影機器」として現れるので、
 * `NSCameraUsageDescription` が無いと **OS は許可を聞く画面すら出さず、
 * 一覧が黙って 0 台になる。**USB でも `devicectl` でも見えていて、
 * QuickTime では映っていたのに、git-qa からだけ「端末が無い」に見えていた。
 * 道具は**許可が無いならそう言って止まる**ようにした（0 台を黙って返さない）。
 *
 * **絞りも実機で決めた。**絞らずに流すと **49.7 枚/秒・毎秒およそ 5 MB** 出ていた。
 * 人が見て判断するのに 50 枚/秒は要らない（`IOS_FRAME_INTERVAL_MS`）。
 *
 * ## 人が先にやること（iOS だけ）
 *
 * - **自動ロックを「なし」に**（設定 → 画面表示と明るさ）。映している最中に画面が落ちると切れる
 * - 端末側で「このコンピュータを信頼」
 * - **他のアプリが掴んでいないこと**（QuickTime の「ムービー収録」は閉じる）
 */

/** ホーム画面のアプリ（WDA の activeAppInfo がホームで返す Bundle ID）。 */
const IOS_HOME_APP = 'com.apple.springboard';
const KIND = 'ios' as const;
/** 長押しの既定の長さ。iOS の文脈メニューは 500 ms ほどで開くので、少し余らせる（2026-12-14）。 */
const DEFAULT_LONG_PRESS_MS = 800;

/**
 * 端末の識別子を、**同じか違うかだけ分かる形**に潰す。
 *
 * **証跡は人に渡る。**端末を特定できる値をそのまま残さない（§25）。
 * 入れ替わりを見るのに要るのは「同じか違うか」だけ。
 */
function shortenId(id: string): string {
  let hash = 0;
  for (const code of id) hash = (hash * 31 + code.charCodeAt(0)) | 0;
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const IOS_CAPABILITIES: AdapterCapabilities = {
  // **AX 木は取れない**（WebDriverAgent が要る）。絵から文字を読む。
  observation: 'none',
  /**
   * **この旗は「アダプタ自身が録れるか」**（ウェブも同じ仕組みで `false` と名乗っている）。
   *
   * iOS の録画は**流れてくる絵から宿主が作る**（`frame-recording.ts`・`image-frames` の道）。
   * **アダプタは録らない。**ここで `true` と名乗ると、**録れないものを録れると言うことになる。**
   */
  recording: false,
  // **押す口が無いので、文字も送れない。**`ascii-only` と名乗らせない（C20 の考え方）。
  textInput: 'none',
  keyInput: false,
  // 行き先はアプリ名でもパッケージ名でもなく、**人が端末で開く。**
  // いまは「何を見たか」を名前で書いてもらう。
  appId: 'name',
};

export interface IosAdapterOptions {
  /**
   * `git-qa-ios`（USB で映す道具・macOS だけ）の場所。
   * **無くても、押す口（`wdaUrl`）があれば WebDriverAgent だけで動く**（Windows など・2026-10-07）。
   */
  readonly toolPath?: string;
  readonly build: TargetBuild;
  /** 端末の識別子。**省くと、最初に見つかったもの。** */
  readonly device?: string;
  /** 絵から文字を読む道具（`git-qa-ocr`）。**無ければ文字は読めない。** */
  readonly ocrPath?: string;
  /** 何を見に行ったか（シートの `行き先`・#22）。 */
  readonly destination?: string;
  readonly now?: () => Date;
  /**
   * **押す口**（WebDriverAgent の URL・例 `http://127.0.0.1:8100`・C99）。
   * 署名して端末へ入れ、起こすのは人の作業。**無ければ、今までどおり見る・読むだけ。**
   */
  readonly wdaUrl?: string;
  /** 映像の口（WDA の MJPEG）。省くと `wdaUrl` と同じ宛先の 9100 番。 */
  readonly wdaMjpegUrl?: string;
  /** 試験で差し替える：WDA との話し方。 */
  readonly wda?: WdaClient;
  /** 試験で差し替える：映像の口を開く。 */
  readonly openStream?: (url: string) => AsyncIterable<Uint8Array>;
}

/** WDA の映像の口（MJPEG）の既定の宛先。**同じ宛先の 9100 番**（WebDriverAgent の既定）。 */
export function wdaMjpegUrl(wdaUrl: string): string {
  const url = new URL(wdaUrl);
  url.port = '9100';
  url.pathname = '/';
  return url.toString();
}

/** 映像の口を開いて、届くバイト列をそのまま流す。`stop` で切る。 */
async function* openHttpStream(url: string, stop: AbortSignal): AsyncIterable<Uint8Array> {
  const res = await fetch(url, { signal: stop });
  if (!res.ok || res.body === null) {
    throw new AdapterError(
      KIND,
      `WebDriverAgent の映像の口が開かない（${String(res.status)} ${url}）`,
    );
  }
  const reader: ReadableStreamDefaultReader<Uint8Array> = res.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** 識別子（Bundle ID）の形。**名前（「設定」）は通さない。** */
const BUNDLE_ID = /^[a-zA-Z][a-zA-Z0-9-]*(?:\.[a-zA-Z0-9-]+)+$/;

/**
 * 名乗る能力。**押す口（WDA）があるときだけ、打てると名乗る**（C99）。
 * 口が無いのに名乗ると、planning が「操作できる」つもりで回る（C20）。
 */
export function iosCapabilities(canPress: boolean): AdapterCapabilities {
  // 口があれば、打てる・キー（Enter / Home / Back）を送れる・**識別子（Bundle ID）で開ける**。
  return canPress
    ? {
        ...IOS_CAPABILITIES,
        textInput: 'any',
        keyInput: true,
        appId: 'package-or-url',
        // **長押しも口（W3C actions の pause）で送れる**（2026-12-14）。
        longPress: true,
        // **種類（ボタン・セル等）で絞れる**（2026-12-15）。口の部品の木の型から。絵からは読めない。
        elementKinds: true,
      }
    : IOS_CAPABILITIES;
}

/** `iosAct` が要るもの。**試験で差し替えられるように、撮る・読むを 1 つにまとめてある。** */
export interface IosActDeps {
  readonly wda: WdaClient | undefined;
  /** いまの画面を撮って、絵から読んだ文字（`文字 \t x \t y \t 幅 \t 高さ`）を返す。 */
  readonly look: () => Promise<string>;
  /** 戻ったあと、画面が落ち着くまで待つ。**試験では待たない。** */
  readonly settle?: () => Promise<void>;
}

/** 押した所を証跡の手順に添える形（ポイント）。 */
/** ドラッグ（押したまま動かす）にかける時間。Android の `DRAG_MS` と同じ。 */
const DRAG_MS = 1200;
const at = (pt: { x: number; y: number }): string =>
  `（${String(Math.round(pt.x))}, ${String(Math.round(pt.y))}）`;

/** ホーム画面の識別子。 */
const HOME_SCREEN = 'com.apple.springboard';

/** 戻る動き（画面が横へ流れる）が終わるまでの間。 */
const SETTLE_MS = 700;
/** 押す前に画面が落ち着くのを待つ 1 回ぶん（キーボードの出入りは 0.3 秒ほど）。 */
const AIM_SETTLE_MS = 350;

/**
 * **iPhone で戻る**（2026-10-15）。物の戻るキーが無いので、
 * 画面左上の「<」を押し、効かなければ（または無ければ）左端から右へなぞる。
 *
 * **画面が変わったかで、戻れたかを決める。**どちらでも変わらなければ、戻れたことにしない（C20）。
 */
async function goBack(wda: WdaClient, deps: IosActDeps): Promise<ActReport> {
  const settle =
    deps.settle ?? (() => new Promise<void>((resolve) => setTimeout(resolve, SETTLE_MS)));
  const nav = await wda.navigation();
  // **ホーム画面で左端からなぞると、ウィジェットの画面が開く**（2026-10-15・実機の Xs で踏んだ）。
  // 画面は変わるので「戻れた」に見えてしまう。戻る先が無いと言って止まる。
  if (nav.app === HOME_SCREEN) {
    throw new AdapterError(
      KIND,
      '戻れなかった（いまはホーム画面で、戻る先が無い）。アプリを開く手順を先に入れてください',
    );
  }
  const before = await deps.look();

  if (nav.back !== undefined) {
    await wda.tap(nav.back);
    await settle();
    if ((await deps.look()) !== before) {
      return { detail: `画面左上の戻るボタンを WebDriverAgent で押した${at(nav.back)}` };
    }
  }

  // 左端の数ポイントから、画面の 7 割まで横へ。**縦は真ん中**（上下の部品に掛からないように）。
  const y = Math.round(nav.height / 2);
  const from = { x: 2, y };
  const to = { x: Math.round(nav.width * 0.7), y };
  await wda.swipe(from, to, 300);
  await settle();
  if ((await deps.look()) !== before) {
    return { detail: `画面の左端から右へなぞって戻った${at(from)}→${at(to)}` };
  }

  throw new AdapterError(
    KIND,
    '戻れなかった（画面左上の戻るボタンも、左端から右へなぞる操作も、画面を変えなかった）。' +
      'この画面に戻る手段が無いなら、シートは「ホーム」か、アプリの起動からやり直す手順にしてください',
  );
}

/**
 * **棒に隠れた部品を、棒から離れる向きへ 1 回だけ送る**（2026-11-11）。
 * 下の棒（タブバー）なら中身を上へ、上の棒（ナビゲーションバー）なら中身を下へ。
 * 送る量は棒と部品の高さぶん（画面の 3 割を上限）。真ん中の列をなぞる。
 */
async function nudgeAwayFrom(
  wda: WdaClient,
  nav: { width: number; height: number; bars?: readonly Rect[] },
  bar: 'above' | 'below',
  itemHeight: number,
): Promise<void> {
  const barHeight = Math.max(0, ...(nav.bars ?? []).map((one) => one.height));
  const delta = Math.round(Math.min(nav.height * 0.3, barHeight + itemHeight));
  const x = Math.round(nav.width / 2);
  if (bar === 'below') {
    const from = Math.round(nav.height * 0.6);
    await wda.swipe({ x, y: from }, { x, y: from - delta }, 300);
  } else {
    const from = Math.round(nav.height * 0.4);
    await wda.swipe({ x, y: from }, { x, y: from + delta }, 300);
  }
}

/**
 * **押す・打つを WebDriverAgent に頼む**（C99）。何をどう押したかを返す（証跡の手順に付く）。
 *
 * **口が無ければ、理由を言って止まる**（C20）。見つからない文字は押さない。
 */
export async function iosAct(action: Action, deps: IosActDeps): Promise<ActReport> {
  const { wda } = deps;
  if (wda === undefined) {
    throw new AdapterError(
      KIND,
      `iPhone / iPad を操作する口が無い（${action.kind}）。WebDriverAgent を端末で起こし、` +
        'GIT_QA_IOS_WDA にその URL を渡すと押せます。無いあいだは、人が端末を触り、git-qa が見て、人が判定を置いてください',
    );
  }

  const settle =
    deps.settle ?? (() => new Promise<void>((resolve) => setTimeout(resolve, AIM_SETTLE_MS)));

  /**
   * **画面が落ち着いてから読む**（2026-11-10・iPhone 17 の席で踏んだ）。
   *
   * 欄に打つとキーボードが出て、画面が上へ動く。動いている最中に読むと**動く前の位置**を押し、
   * キーボードのすぐ上の空いた所を叩いていた。画面の文字が 2 回続けて同じになるまで読み直す
   * （上限 3 回。動き続けていても、最後に読んだものを使う）。
   */
  const stableLook = async (): Promise<string> => {
    let text = await deps.look();
    for (let again = 0; again < 2; again += 1) {
      await settle();
      const next = await deps.look();
      if (next === text) return next;
      text = next;
    }
    return text;
  };

  /** 押す点を、画素からポイントへ。文字なら絵から探す。 */
  const aim = async (
    target: Extract<Action, { kind: 'tap' }>['target'],
  ): Promise<{ pt: { x: number; y: number }; label: string; note: string }> => {
    const scale = await wda.scale();
    if (target.at === 'point') {
      return { pt: toPoints(target, scale), label: '座標', note: '' };
    }
    const by = scale > 0 ? scale : 1;
    const kind = target.kind;
    const find = async (): Promise<{
      text: string;
      found: NonNullable<ReturnType<typeof pickByText>>;
    }> => {
      // **種類を書いたときは、口の部品の木からその種類だけ**（2026-12-15）。絵から読んだ文字に種類は無い。
      const text = kind === undefined ? await stableLook() : await wda.kindTexts(kind);
      // **名前の頭で探す**（2026-12-14）。画面の文字の行のうち、その頭で始まるものが 1 つに決まるときだけ押す。
      let ref = target.ref;
      if ('match' in target && target.match === 'prefix') {
        const picked = pickByPrefix(linesOf(text), target.ref);
        if (picked.state === 'many') {
          throw new AdapterError(KIND, manyByPrefixMessage(target.ref, picked.names));
        }
        if (picked.state === 'none') {
          throw new AdapterError(
            KIND,
            kind === undefined
              ? noneByPrefixMessage(target.ref)
              : noneByKindMessage(target.ref, kind),
          );
        }
        ref = picked.name;
      }
      const found = pickByText(text, ref);
      if (found === undefined) {
        throw new AdapterError(
          KIND,
          kind === undefined
            ? `画面に「${target.ref}」が見つからない（画面の文字で探した）`
            : noneByKindMessage(target.ref, kind),
        );
      }
      return { text, found };
    };
    const asRectPt = (found: { x: number; y: number; width: number; height: number }): Rect => ({
      x: (found.x - found.width / 2) / by,
      y: (found.y - found.height / 2) / by,
      width: found.width / by,
      height: found.height / by,
    });

    /**
     * **キーボードの下に隠れた欄は、キーボードを閉じてから探す**（2026-12-15・iPhone 17 の実機で踏んだ）。
     * 「名前」に打ったあと「ID」を探すと、キーボードが下半分を覆っていて見つからず、その件が止まった。
     * 見つからないときにキーボードが出ていれば、閉じて（完了・Done・次へ…のキーを押して）1 回だけ探し直す。
     * 閉じられなければ、元の「見つからない」にその旨を添えて止まる。
     */
    let closedKeyboard = false;
    const findOrCloseKeyboard = async (): ReturnType<typeof find> => {
      try {
        return await find();
      } catch (error) {
        if (!(error instanceof AdapterError) || !(await wda.keyboardShown().catch(() => false))) {
          throw error;
        }
        try {
          await wda.dismissKeyboard();
        } catch {
          throw new AdapterError(
            KIND,
            `${error.message}。キーボードが出ていて、その下に隠れているかもしれない（閉じるキーが見つからなかった）。` +
              'シートで、先に「「X」が見えるまで送る」を入れるか、キーボードを閉じる手順を入れてください',
          );
        }
        await settle();
        closedKeyboard = true;
        return find();
      }
    };
    let { text, found } = await findOrCloseKeyboard();
    /**
     * **部品の左上からの座標**（2026-12-17・12 月の改善案 D）。枠をポイントにしてから足す。
     * 棒との重なりは見ない（キャンバスの中の点は、部品の真ん中ではないので）。枠の外は押さずに止まる。
     */
    if (target.at === 'within') {
      const rect = asRectPt(found);
      const inside = pointWithin(rect, target);
      if (inside === undefined)
        throw new AdapterError(KIND, outsideBoxMessage(target.ref, target, rect));
      const pt = { x: Math.round(inside.x), y: Math.round(inside.y) };
      return {
        pt,
        label: `「${target.ref}」の中 (${String(target.x)},${String(target.y)})`,
        note: `（枠 幅 ${String(Math.round(rect.width))} × 高さ ${String(Math.round(rect.height))} pt の左上から）`,
      };
    }
    /**
     * **文字が読めても、棒と重なった所は押せる場所ではない**（C118・2026-11-11・iPhone 17 の席）。
     * タブバーの裏に半分隠れた行の真ん中を押して、タブバーに当たっていた。
     * 隠れていない側の真ん中を押す。全部隠れていれば、棒から離れる向きに 1 回だけ送って読み直す。
     */
    const nav = await wda.navigation();
    const bars = nav.bars ?? [];
    const barItems = nav.barItems ?? [];
    // **棒の中の部品（タブバーの項目など）は、棒に隠れているのではなく棒そのもの**（2026-11-12・iPhone 17 の席）。
    // 直前の直し（C118）が、タブバーの「設定」を「タブバーに隠れている」と見て押せなくなっていた。
    // **絵から読んだ文字には印が付かない**（2026-11-19・mac の席で、同じ止まり方が続いていた）ので、
    // 見つけた文字の真ん中が棒の中の部品の矩形に入っているかでも見分ける。
    const isBarItem = (one: typeof found): boolean => {
      if (one.inBar) return true;
      const at = { x: one.x / by, y: one.y / by };
      return barItems.some(
        (item) =>
          at.x >= item.x &&
          at.x <= item.x + item.width &&
          at.y >= item.y &&
          at.y <= item.y + item.height,
      );
    };
    const shownOf = (one: typeof found): ReturnType<typeof uncovered> =>
      isBarItem(one) ? { kind: 'clear' } : uncovered(asRectPt(one), bars);
    let shown = shownOf(found);
    let moved = '';
    if (shown.kind === 'hidden') {
      const where = shown.bar === 'below' ? '下' : '上';
      await nudgeAwayFrom(wda, nav, shown.bar, asRectPt(found).height);
      await settle();
      ({ text, found } = await find());
      shown = shownOf(found);
      if (shown.kind === 'hidden') {
        throw new AdapterError(
          KIND,
          `「${target.ref}」は画面の${where}の棒（タブバーなど）に隠れていて押せない（1 回送っても出てこなかった）。` +
            'シートで、先にもう 1 回「下へスクロールする」を入れてください',
        );
      }
      moved = `${where}の棒に隠れていたので、1 回送ってから押した`;
    }
    // **足跡から原因を追える形で残す**：見つけた部品の大きさ（ポイント）と、同じ文字が何件あったか。
    const size = `幅 ${String(Math.round(found.width / by))} × 高さ ${String(Math.round(found.height / by))} pt`;
    const reasons = [
      kind === undefined ? `画面の文字から` : `部品の木の${kindLabel(kind)}から`,
      size,
      `同じ文字 ${String(countByText(text, target.ref))} 件`,
    ];
    if (moved !== '') reasons.push(moved);
    if (closedKeyboard) reasons.push('出ていたキーボードを閉じてから押した');
    let pt = toPoints(found, scale);
    if (shown.kind === 'partial') {
      const seen = shown.rect;
      pt = { x: Math.round(seen.x + seen.width / 2), y: Math.round(seen.y + seen.height / 2) };
      if (moved === '') {
        reasons.push(
          shown.bar === 'below'
            ? '下の棒と重なっていたので、見えている上側を押した'
            : '上の棒と重なっていたので、見えている下側を押した',
        );
      }
    }
    return { pt, label: `「${target.ref}」`, note: `（${reasons.join('・')}）` };
  };
  if (action.kind === 'tap') {
    const { pt, label, note } = await aim(action.target);
    await wda.tap(pt);
    return { detail: `${label}を WebDriverAgent で押した${at(pt)}${note}` };
  }

  if (action.kind === 'type') {
    if (action.target !== undefined) {
      const { pt } = await aim(action.target);
      await wda.tap(pt);
    }
    await wda.type(action.text);
    return { detail: '焦点の欄へ WebDriverAgent で打った' };
  }

  /**
   * **識別子（Bundle ID）で起動する**（例 `com.apple.Preferences`）。
   * 名前（「設定」）から当てにいかない —— 端末と地域で名前が変わり、別のアプリを起こしかねない（C40）。
   */
  if (action.kind === 'launch') {
    if (!BUNDLE_ID.test(action.app)) {
      throw new AdapterError(
        KIND,
        `「${action.app}」は識別子（Bundle ID・例 com.apple.Preferences）ではないので起動しない。` +
          'シートの「# 行き先:」に識別子を書いてください',
      );
    }
    await wda.launch(action.app);
    return { detail: `${action.app} を WebDriverAgent で起動した` };
  }

  /**
   * キー。**iOS には物のキーが無い**ので、Enter は改行として打ち、Home はホーム画面へ戻り、
   * Back は画面の上で戻る（`goBack`）。
   */
  if (action.kind === 'key') {
    const key = action.key.trim().toLowerCase();
    if (key === 'back' || key === '戻る') return goBack(wda, deps);
    if (key === 'enter' || key === 'return') {
      await wda.type('\n');
      return { detail: 'Enter を改行として WebDriverAgent で打った' };
    }
    if (key === 'home' || key === 'ホーム') {
      await wda.home();
      return { detail: 'WebDriverAgent でホーム画面へ戻った' };
    }
    throw new AdapterError(
      KIND,
      `iPhone / iPad には送れないキー（${action.key}）。送れるのは Enter・Home・Back だけ`,
    );
  }

  /**
   * **ドラッグ**（2026-12-17）。iPhone にドラッグの命令は無いので、Android と同じく**ゆっくりなぞる**
   * （押したまま動かして離す）。並べ替えの掴みにも、キャンバスの線にも、この形で届く。
   */
  if (action.kind === 'drag') {
    const from = await aim(action.from);
    const to = await aim(action.to);
    await wda.swipe(from.pt, to.pt, DRAG_MS);
    return {
      detail: `${from.label}から${to.label}へ WebDriverAgent で押したまま動かした${at(from.pt)}→${at(to.pt)}${from.note}`,
    };
  }

  if (action.kind === 'longPress') {
    const { pt, label, note } = await aim(action.target);
    const ms = action.durationMs ?? DEFAULT_LONG_PRESS_MS;
    await wda.longPress(pt, ms);
    return { detail: `${label}を WebDriverAgent で ${String(ms)} ms 長押しした${at(pt)}${note}` };
  }

  if (action.kind === 'swipe') {
    const from = await aim(action.from);
    const to = await aim(action.to);
    const ms = action.durationMs ?? 300;
    await wda.swipe(from.pt, to.pt, ms);
    return { detail: `WebDriverAgent でなぞった${at(from.pt)}→${at(to.pt)}` };
  }

  throw new AdapterError(KIND, `iPhone / iPad には、まだ送れない操作（${action.kind}）`);
}

/** 画面の文字（`名前 \t x \t y …`）から名前だけを並べる（頭で探すときの候補）。 */
const linesOf = (ocr: string): string[] =>
  ocr
    .split('\n')
    .map((line) => line.split('\t')[0] ?? '')
    .filter((name) => name !== '');

const runTool = (toolPath: string, args: readonly string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = spawn(toolPath, [...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(out);
      // **道具の言い分をそのまま通す。**言い換えると、人が次に何をすればよいか分からなくなる。
      else
        reject(
          new Error(err.trim() === '' ? `git-qa-ios が ${String(code)} で終わった` : err.trim()),
        );
    });
  });

/** つながっている端末を並べる。**0 台は「無い」であって「測れなかった」ではない。** */
/**
 * 映せる端末の一覧。**空なら、間を置いて道具を起こし直す**（2026-10-07・実機で測った）。
 *
 * 前のプロセスが端末を手放した直後は、新しいプロセスから **10 秒以上**見えなくなる。
 * その最中に始まったプロセスは待ち続けても見つけられないので、**起こし直す**しかない。
 * 既定は 3 秒おきに 10 回（最長 30 秒ほど）。見えればすぐ返す。
 */
export async function listIosDevices(
  toolPath: string,
  options: {
    readonly attempts?: number;
    readonly gapMs?: number;
    readonly run?: (args: readonly string[]) => Promise<string>;
  } = {},
): Promise<IosDevice[]> {
  const attempts = options.attempts ?? 10;
  const gapMs = options.gapMs ?? 3_000;
  const run = options.run ?? ((args: readonly string[]) => runTool(toolPath, args));
  for (let i = 0; i < attempts; i++) {
    const found = parseIosToolDevices(await run(iosArgs.devices()));
    if (found.length > 0 || i === attempts - 1) return found;
    await new Promise((resolve) => setTimeout(resolve, gapMs));
  }
  return [];
}

export function createIosAdapter(options: IosAdapterOptions): TargetAdapter {
  const now = options.now ?? ((): Date => new Date());

  return {
    kind: KIND,
    capabilities: iosCapabilities(options.wdaUrl !== undefined),
    async connect(): Promise<TargetSession> {
      /**
       * **USB の道具が無ければ、WebDriverAgent だけで繋ぐ**（2026-10-07・Windows から iPhone を扱うため）。
       * 一覧は取らず、口に端末の情報を聞く。**名前は残さない**（人が付けるので個人名が入る）。
       */
      if (options.toolPath === undefined) {
        if (options.wdaUrl === undefined) {
          throw new AdapterError(
            KIND,
            'iPhone / iPad に繋ぐ道が無い。macOS なら git-qa-ios（pnpm build で建つ）、' +
              'ほかの OS なら WebDriverAgent を起こして GIT_QA_IOS_WDA にその URL を渡してください（docs/ios-press.md）',
          );
        }
        const client = options.wda ?? createWdaClient(options.wdaUrl);
        if (!(await client.ready())) {
          throw new AdapterError(
            KIND,
            `WebDriverAgent に届かない（${options.wdaUrl}）。端末で起きているか、同じ網にいるかを見てください`,
          );
        }
        const info = await client.info();
        const device: IosDevice = {
          id: info.id,
          name: info.model,
          model: `${info.model}（iOS ${info.osVersion}）`,
        };
        return createIosSession({ ...options, device, now, wdaClient: client });
      }
      const toolPath = options.toolPath;
      const devices = await listIosDevices(toolPath);
      const device =
        options.device === undefined
          ? devices[0]
          : devices.find((d) => d.id === options.device || d.name === options.device);
      if (device === undefined) {
        throw new AdapterError(
          KIND,
          devices.length === 0
            ? '映せる端末が無い（USB で繋ぎ、端末側で「このコンピュータを信頼」を済ませてください）'
            : `その端末が見つからない: ${String(options.device)}`,
        );
      }
      return createIosSession({ ...options, device, now, wdaClient: options.wda });
    },
  };
}

interface SessionDeps extends Omit<IosAdapterOptions, 'device'> {
  readonly device: IosDevice;
  readonly now: () => Date;
  readonly wdaClient?: WdaClient | undefined;
}

function createIosSession(deps: SessionDeps): TargetSession {
  const wda =
    deps.wdaClient ?? (deps.wdaUrl === undefined ? undefined : createWdaClient(deps.wdaUrl));
  /** 映像の口を切るため（WDA だけで動くとき）。 */
  let streamStop: AbortController | undefined;
  let closed = false;
  let cachedScreen: { width: number; height: number } | undefined;
  let liveOpen = false;
  let streaming: ChildProcess | undefined;

  const ensureOpen = (): void => {
    if (closed) throw new AdapterError(KIND, '端末との接続はもう閉じている');
  };

  const shoot = async (): Promise<Screenshot> => {
    ensureOpen();
    /**
     * **押す口（WDA）があるなら、絵も WDA から取る**（2026-10-07・実機で踏んだ）。
     * USB で映す道具は、前のプロセスが端末を手放した直後に 10 秒以上見えなくなる。
     * 手順ごとに撮ると**必ずその隙間に落ちて「映せる端末が無い」**になった。
     * 人が見る映像（ライブビュー）は、長く動く 1 本なので、これまでどおり USB で映す。
     */
    if (wda !== undefined) {
      return { format: 'png', bytes: await wda.screenshot(), capturedAt: deps.now().toISOString() };
    }
    if (deps.toolPath === undefined) {
      // 繋ぐときに口が要るので、ふつうはここへ来ない。来たら、来た理由を言う。
      throw new AdapterError(KIND, '画面を撮る道が無い（USB の道具も WebDriverAgent も無い）');
    }
    const dir = await mkdtemp(join(tmpdir(), 'git-qa-ios-'));
    const path = join(dir, 'screen.jpg');
    try {
      await runTool(deps.toolPath, iosArgs.shoot(deps.device.id, path));
      const { readFile } = await import('node:fs/promises');
      return {
        format: 'jpg',
        bytes: new Uint8Array(await readFile(path)),
        capturedAt: deps.now().toISOString(),
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  /**
   * 画面の文字を読む。**絵から読む道具（段 2・C55）を先に**、無ければ**口（WDA）の部品の名前**から。
   *
   * 絵から読む道具は macOS でしか建たない（2026-10-13・Windows の席で踏んだ）。
   * 無いまま空を返すと、判定は「文字が現れなかった」になり、押す所も探せなかった。
   * **どちらも無ければ空**（黙って空にしない側は呼び出し元）。
   */
  const readText = async (bytes: Uint8Array): Promise<string> => {
    if (deps.ocrPath === undefined) {
      // **読めないことは、見られないことではない。**口が答えなくても映像は出る。
      return wda === undefined ? '' : wda.texts().catch(() => '');
    }
    const dir = await mkdtemp(join(tmpdir(), 'git-qa-ios-ocr-'));
    // **名前を中身に合わせる**（WDA の絵は PNG・USB の絵は JPEG）。
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
    const path = join(dir, isPng ? 'frame.png' : 'frame.jpg');
    try {
      await writeFile(path, bytes);
      return await runTool(deps.ocrPath, [path]);
    } catch {
      // **読めないことは、見られないことではない。**映像は出る。
      return '';
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  const liveView: LiveView = {
    get isOpen() {
      return liveOpen;
    },
    // **ウェブと同じ道に乗せる**（C54）。画面側は既に JPEG の並びを描ける。
    transport: {
      kind: 'image-frames',
      label: deps.toolPath === undefined ? 'ios webdriveragent mjpeg' : 'ios usb capture',
      mimeType: 'image/jpeg',
    },
    open() {
      ensureOpen();
      liveOpen = true;
      return Promise.resolve();
    },
    close() {
      liveOpen = false;
      streaming?.kill('SIGTERM');
      streaming = undefined;
      streamStop?.abort();
      streamStop = undefined;
      return Promise.resolve();
    },
    frames() {
      if (!liveOpen) {
        // 開く前に読もうとしている。**空を返すと「映像が来ない」に化ける。**
        throw new AdapterError(KIND, '映像を出す準備ができていない（ライブビューを開く前）');
      }
      /**
       * **画面が読める形（長さで包む）で流す**（2026-10-07）。
       * 前は JPEG をそのまま流していて、**アプリの画面では映らなかった**。
       */
      if (deps.toolPath === undefined) {
        // **WebDriverAgent だけで動くとき**は、映像の口（MJPEG・網越し）から読む。
        const url = deps.wdaMjpegUrl ?? wdaMjpegUrl(deps.wdaUrl ?? '');
        streamStop = new AbortController();
        const source = deps.openStream?.(url) ?? openHttpStream(url, streamStop.signal);
        return encodeFrames(mjpegFrames(source));
      }
      const child = spawn(deps.toolPath, iosArgs.stream(deps.device.id), {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      streaming = child;
      // **道具の言い分は捨てない。**映らない理由がここに出る。
      child.stderr?.on('data', (chunk: Buffer) => {
        process.stderr.write(`[git-qa-ios] ${chunk.toString()}`);
      });
      return encodeFrames(framesFrom(child.stdout as AsyncIterable<Uint8Array>));
    },
  };

  /**
   * **アダプタは録らない**（ウェブと同じ）。
   *
   * 録るのは宿主で、**流れてくる絵から作る**（`frame-recording.ts`）。
   * ここは**持っていないと言う**（C20・できないことを `failed` にしない）。
   */
  const recording: RecordingControl = {
    requested: false,
    start: () => Promise.resolve(),
    stop: () =>
      Promise.resolve({
        state: 'unsupported' as const,
        reason: 'iOS の録画はアダプタ側では持っていない（流れてくる絵から宿主が作る）',
      }),
  };

  return {
    target: {
      kind: KIND,
      // **機種は残す。名前は残さない**（人が付けるので、個人名が入る・§25）。
      device: deps.device.model,
      build: deps.build,
      ...(deps.destination === undefined ? {} : { destination: deps.destination }),
    },
    liveView,
    recording,
    get isClosed() {
      return closed;
    },

    /**
     * **押す・打つは WebDriverAgent に頼む**（C99）。口が無ければ理由を言って止まる（C20）。
     * 押す口を持つまでは、ここで止めて planning を「人が操作する」に倒していた。
     */
    act(action: Action): Promise<ActReport> {
      ensureOpen();
      return iosAct(action, {
        wda,
        look: async () => readText((await shoot()).bytes),
      });
    },

    async observe(): Promise<Observation> {
      const shot = await shoot();
      const text = await readText(shot.bytes);
      return {
        kind: KIND,
        capturedAt: shot.capturedAt,
        // 絵から読んだ文字。絵から読む道具が無ければ、口（WDA）の部品の名前。
        raw: { screenText: text },
      };
    },

    screenshot: shoot,

    /**
     * **画面の大きさ（画素）**（2026-11-10・iPhone 17 の席で踏んだ）。
     *
     * `「X」が見えるまで送る` は、ここからなぞる所を決める。無いと「この相手は画面の大きさが
     * 分からない」で止まっていた。口（WDA）はポイントで返すので、画面の文字・押す座標と同じく
     * 倍率を掛けて画素にする。**口が無ければ持たない**（勝手な大きさでなぞらない）。
     */
    ...(wda === undefined
      ? {}
      : {
          async screenSize(): Promise<{ width: number; height: number }> {
            ensureOpen();
            if (cachedScreen !== undefined) return cachedScreen;
            const [size, scale] = await Promise.all([wda.windowSize(), wda.scale()]);
            const by = scale > 0 ? scale : 1;
            cachedScreen = {
              width: Math.round(size.width * by),
              height: Math.round(size.height * by),
            };
            return cachedScreen;
          },

          /**
           * **その名前の欄が、絵のどこに在るか**（2026-12-14・`# 伏せる:`）。
           * 部品の木（ポイント）に倍率を掛けた画素なので、`/screenshot` の絵（png）とそのまま合う。
           * 名札の次の入力欄も入れる（`findFieldRects`）。
           */
          async fieldBoxes(ref: string): Promise<FieldBoxes> {
            ensureOpen();
            const boxes = await wda.fieldRects(ref);
            return boxes.length === 0 ? { state: 'absent' } : { state: 'found', boxes };
          },

          /** **その文字の枠**（束 C「この欄の中に出る」）。`fieldBoxes` と同じ画素（部品の木 × 倍率）。 */
          async textBoxes(text: string): Promise<readonly Box[]> {
            ensureOpen();
            return wda.textRects(text);
          },

          /** **その種類の字を除いた画面の文字**（束 C「ボタンの字は除く」）。部品の木から（絵には種類が無い）。 */
          async textExcept(kind: ElementKind): Promise<string> {
            ensureOpen();
            return wda.textExcept(kind);
          },

          /**
           * **前面に居るアプリ**（C121）。共有の実機を別の人が使い始めていないかを、
           * コアが操作の前後で見比べる。2026-11-12、別の席が使っている iPhone で
           * アプリを何度も前面へ出してしまった件の守り。聞けなければ `undefined`。
           */
          foreground(): Promise<string | undefined> {
            ensureOpen();
            return wda.activeApp();
          },

          /** ホーム画面は SpringBoard。始める前に「空いているか」を見分けるのに要る（C121）。 */
          homeApp(): Promise<string | undefined> {
            return Promise.resolve(IOS_HOME_APP);
          },
        }),

    /**
     * **相手が入れ替わっていないかを測る**（#3）。
     *
     * **識別子そのものは残さない。**端末を特定できる値で、証跡は人に渡るもの（§25）。
     * **短く潰したものを残す** —— 入れ替わったかどうかは、これで分かる。
     *
     * **画面の中で何が動いたかは測れない**（端末側に口が無い）。
     */
    fingerprint: () => Promise.resolve(`${deps.device.model}\t${shortenId(deps.device.id)}`),

    async close(): Promise<void> {
      closed = true;
      await liveView.close();
    },
  };
}

/**
 * 画面の文字を読む（**判定はこれを見る**・C64）。
 *
 * 出どころは、絵から読む道具（`git-qa-ocr`）か、それが無ければ口（WebDriverAgent）の部品の名前。
 * **どちらも無ければ空**で、
 * **空は「文字が無い」ではなく「読めない」**として扱われる（呼ぶ側が言う）。
 */
export async function readIosScreenText(session: TargetSession): Promise<string> {
  const seen = await session.observe();
  const raw = seen.raw;
  if (typeof raw !== 'object' || raw === null) return '';
  const said = (raw as { screenText?: unknown }).screenText;
  return typeof said === 'string' ? said : '';
}

/**
 * **押せる名前を並べる**（2026-10-20・C102）。
 *
 * 押す口（WebDriverAgent）があれば、`element_tap` は画面の文字で探して押せる。
 * 名前を知る口だけが断っていたので、AI は座標で押す 3 往復に流れていた。
 *
 * **並べるのは、押すときに探すのと同じ画面の文字**（`look` と同じ読み方）。
 * だから**ここに出た名前は、そのまま押す側で見つかる**（他の相手と同じ契約）。
 * 上から順に、同じ名前は 1 度だけ。
 *
 * **空を返さない。**口が無いとき・文字が読めないときは、理由を言って断る
 * —— 空は「画面に何も無い」と受け取られる。
 */
export async function listIosElements(
  session: TargetSession,
  options: { readonly canPress: boolean },
): Promise<string[]> {
  if (!options.canPress) {
    throw new AdapterError(
      KIND,
      'iPhone / iPad で名前で押す口（WebDriverAgent）が無いので、押せる名前は並べない。' +
        '端末で WebDriverAgent を起こし、GIT_QA_IOS_WDA にその URL を渡すと押せます（docs/ios-press.md）',
    );
  }
  const lines = (await readIosScreenText(session))
    .split('\n')
    .map((line) => line.split('\t'))
    .filter((cells) => cells.length >= 5 && (cells[0] ?? '').trim() !== '')
    .map(([name = '', , y]) => ({ name: name.trim(), y: Number(y) }))
    .sort((a, b) => a.y - b.y);
  const names = [...new Set(lines.map((one) => one.name))];
  if (names.length === 0) {
    throw new AdapterError(
      KIND,
      '画面の文字が 1 つも読めなかった（押せる名前を並べられない）。device_screenshot で画面を見てください',
    );
  }
  return names;
}
