import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  AdapterError,
  encodeFrame,
  manyByPrefixMessage,
  noBoxMessage,
  noneByKindMessage,
  noneByPrefixMessage,
  pickByPrefix,
  resolveWithinCenter,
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
  PointerRef,
  RecordingControl,
  Screenshot,
  ScreenshotOptions,
  TargetAdapter,
  TargetBuild,
  TargetSession,
} from '@git-qa/core';

import {
  axScript,
  axTreeArgs,
  fieldBoxesIn,
  textBoxesIn,
  findInElements,
  manualAccessibilityScript,
  missingElementMessage,
  ofKind,
  parseElements,
  wasCutOff,
  withoutKind,
} from './ax.js';
import {
  clickScript,
  dragScript,
  inFrontScript,
  NOT_FRONT_MARK,
  restoreFrontScript,
  scrollScript,
} from './click.js';
import type { AxElement } from './ax.js';
import { exePathArgs, fingerprintOf, parseExePath } from './fingerprint.js';
import { keyAction } from './keys.js';
import { oneAtATime } from './one-at-a-time.js';
import { findInOcr, ocrBoxes, parseOcr } from './ocr.js';
import {
  explainToolFailure,
  NO_SCREEN_RECORDING,
  parseScreenRecordingPreflight,
  SCREEN_RECORDING_PREFLIGHT,
} from './permission.js';
import type { OcrLine } from './ocr.js';
import {
  anyWindowScript,
  captureArgs,
  missingTitledWindowMessage,
  missingWindowMessage,
  parseTitles,
  raiseWindowScript,
  tooManyTitledWindowsMessage,
  tooManyWindowsMessage,
  notFrontmost,
  parseWindow,
  windowByTitleScript,
  windowScript,
  windowTitlesScript,
} from './window.js';
import type { WindowRef } from './window.js';

/**
 * 手元のデスクトップアプリを見て触る（C55 / Issue 016）。
 *
 * **アプリの作りで線を引かない。**触れ方を段で持ち、上から順に試す。
 *
 * | 段 | 手 | 実測（2026-09-06・warifu = Tauri） |
 * |---|---|---|
 * | 1 | アクセシビリティ | 8 個 / 1,322 ms |
 * | 2 | 絵から文字を読む | **29 行 / 1,149 ms** |
 *
 * **読むときは両方見る。**Tauri は AX に浅くしか出さないので、AX だけだと取りこぼす。
 * **触るときは AX を先に見る。**名前が取れているなら、そちらのほうが確か（OCR は読み違える）。
 */

const KIND = 'desktop';

/** 1 枚撮るのにかかる時間（実測 118 ms）。**これより短い間隔で回しても意味が無い。** */
const FRAME_INTERVAL_MS = 120;

const capabilities: AdapterCapabilities = {
  // macOS のアクセシビリティ。DOM でもアクセシビリティツリーでもない（C24）。
  observation: 'ui-automation',
  // 録画はまだ持たない。**「できない」を黙って `failed` にしない**（C20）。
  recording: false,
  // `keystroke` は IME を通すので、日本語もそのまま送れる。
  textInput: 'any',
  // `key code` で送るようにした（外部レビュー #6・2026-09-13）。
  // **知らないキーは断る**ので、押したつもりで文字が入ることは無い。
  keyInput: true,
  // 窓の持ち主の名前そのもの。**パッケージ名は無い。**
  appId: 'name',
  // **種類（ボタン・セル等）で絞れる**（2026-12-15）。段 1 の role から。絵から読んだ文字では絞れない。
  elementKinds: true,
  // **題で窓を選べる**（2026-12-16・束 E）。`「設定」の窓を前に出す` で 2 つ目の窓を見る。
  windows: true,
};

export interface DesktopAdapterOptions {
  /** 見るアプリ。**窓の持ち主の名前**（`warifu` / `計算機` など）。 */
  readonly app: string;
  readonly build: TargetBuild;
  /**
   * 何処を見に行ったか（シートの `行き先`）。**「何を検証したか」（`build.source`）と分ける**
   * —— 外部レビュー meta-taro/git-qa#22。無ければ持たない。
   */
  readonly destination?: string;
  /** OCR を呼ぶ実行ファイル。無ければ段 2 は使えない（段 1 だけで動く）。 */
  readonly ocrPath?: string;
  /**
   * **AI がどこを触ったかを知らせる**（要望シート No.1）。
   *
   * それまで、触った場所はここから外へ出ていなかった。人の画面が「ここ」と指せるように、
   * **映像の中の座標**（窓の左上を 0 とする）で渡す。
   */
  readonly onPointed?: (at: {
    x: number;
    y: number;
    width?: number;
    height?: number;
    label?: string;
  }) => void;
  /**
   * 画面を触る実行ファイル（`git-qa-input`）。
   * **無ければ、前面へ出して画面の座標を押す道**へ落ちる（人には相手が前面に出て見える）。
   */
  readonly inputPath?: string;
  readonly now?: () => Date;
}

/** 外の道具を 1 つ呼ぶ。**出た文字をそのまま返す**（言い換えると原因が絞れなくなる）。 */
function run(command: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, [...args]);
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (err += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(out);
        return;
      }
      reject(new AdapterError(KIND, explainToolFailure(command, err)));
    });
  });
}

const osa = (script: string): Promise<string> =>
  run('osascript', ['-l', 'JavaScript', '-e', script]);

export function createDesktopAdapter(options: DesktopAdapterOptions): TargetAdapter {
  const now = options.now ?? (() => new Date());

  return {
    kind: KIND,
    capabilities,

    async connect(): Promise<TargetSession> {
      const window = parseWindow(await osa(windowScript(options.app)));
      /**
       * **同じ名前の窓が 2 つ以上あるなら、黙って選ばない**（2026-09-24・実物で踏んだ）。
       *
       * `CGWindowList` は**前にあるほう**を先に返すので、
       * **前後が入れ替わるたびに、見る窓が変わる。**
       * 実際に起きたのは —— 枠が一瞬で消える、映像の中でアプリが下へずれる、押しても効かない。
       */
      if (window !== undefined && window.sameName > 1) {
        throw new AdapterError(KIND, tooManyWindowsMessage(options.app, window.sameName));
      }
      if (window === undefined) {
        // **黙って空の絵を返さない。**見つからないことと、何も映っていないことは別。
        const elsewhere = Number((await osa(anyWindowScript(options.app)).catch(() => '0')).trim());
        throw new AdapterError(
          KIND,
          missingWindowMessage(options.app, Number.isFinite(elsewhere) ? elsewhere : 0),
        );
      }
      /**
       * **中身を出してもらってから始める。**
       *
       * Electron / Chromium は聞かれるまで木を作らない。作っていない相手には、
       * 段 1 が空になるうえ、押すと `-25211`（補助アクセスは許可されません）が返る。
       * **許可はあるのに、その文言で返るので、原因の見当がまるで違う方へ向く。**
       *
       * **失敗は握り潰す。**この属性を持たないアプリ（普通の Mac アプリ）では
       * 必ず失敗し、そちらは何もしなくても最初から中身が見えている。
       * ここで止めると、Electron でない相手が全部通らなくなる。
       */
      await run('osascript', ['-e', manualAccessibilityScript(options.app)]).catch(() => undefined);

      return createSession({ ...options, now, window });
    },
  };
}

interface SessionDeps extends DesktopAdapterOptions {
  readonly now: () => Date;
  readonly window: WindowRef;
}

/** 画面の見え方。**段 1 と段 2 の両方を持つ**（片方だけだと取りこぼす）。 */
interface Seen {
  readonly elements: readonly AxElement[];
  readonly ocr: readonly OcrLine[];
  /** 深さで打ち切ったか。**「無い」と「届かなかった」を分けるため**（外部レビュー #11）。 */
  readonly cutOff: boolean;
  /** 絵の画素と、画面の座標の比。**Retina では 2 になる。** */
  readonly scale: number;
  readonly window: WindowRef;
}

function createSession(deps: SessionDeps): TargetSession {
  const { app, build, now } = deps;
  let window = deps.window;
  /**
   * **選んだ窓の題**（2026-12-16・束 E）。`「設定」の窓を前に出す` のあとは、
   * 同じアプリの窓が 2 つあっても、この題を含む窓だけを見る。
   */
  let chosenTitle: string | undefined;
  let closed = false;
  let liveOpen = false;

  const ensureOpen = (): void => {
    if (closed) throw new AdapterError(KIND, 'アプリとの接続はもう閉じている');
  };

  /**
   * 押すときに使う窓の位置。**映像が流れている間は、それが取り直している。**
   *
   * osascript は 1 回 250 ms かかる（実測 2026-09-07）。映像は 8 枚/秒で
   * 窓を取り直しているので、**その値を使えば 1 押しぶんの待ちが丸ごと消える。**
   * 古すぎるときだけ取り直す。
   */
  const WINDOW_FRESH_MS = 400;
  /** 映像を撮るときに、窓を取り直す間隔（#34）。**押すときは `WINDOW_FRESH_MS` のまま。** */
  const FRAME_WINDOW_FRESH_MS = 2_000;
  let windowAt = 0;
  const recentWindow = async (): Promise<WindowRef> =>
    Date.now() - windowAt < WINDOW_FRESH_MS ? window : refreshWindow();

  /** 窓の位置は動く。**撮る前に取り直す**（動かしたまま古い場所を撮らない）。 */
  const refreshWindow = async (): Promise<WindowRef> => {
    // **題を選んでいれば、その窓だけを見る**（束 E）。閉じられていれば、残りが 1 つのときだけそれへ戻る
    // （2 つ以上残っていれば、下で今までどおり「決められない」と言う）。
    if (chosenTitle !== undefined) {
      const titled = parseWindow(await osa(windowByTitleScript(app, chosenTitle)).catch(() => ''));
      if (titled !== undefined) {
        if (titled.sameName > 1) {
          throw new AdapterError(
            KIND,
            tooManyTitledWindowsMessage(app, chosenTitle, titled.sameName),
          );
        }
        window = titled;
        windowAt = Date.now();
        return titled;
      }
      chosenTitle = undefined;
    }
    const found = parseWindow(await osa(windowScript(app)));
    if (found === undefined) {
      // **「無い」と「見えていない」を分ける。**別のデスクトップ（Space）へ移しただけで
      // ここは空になる。「閉じられていないか」と言うと、閉じていない窓を探しに行かせる。
      const elsewhere = Number((await osa(anyWindowScript(app)).catch(() => '0')).trim());
      throw new AdapterError(
        KIND,
        missingWindowMessage(app, Number.isFinite(elsewhere) ? elsewhere : 0),
      );
    }
    // **走行中に増えることもある**（人が 2 つ目を開く）。そこでも黙って選ばない。
    if (found.sameName > 1) {
      throw new AdapterError(KIND, tooManyWindowsMessage(app, found.sameName));
    }
    window = found;
    windowAt = Date.now();
    return found;
  };

  /**
   * **題でその窓を選び、前に出す**（2026-12-16・束 E）。`「設定」の窓を前に出す`。
   *
   * 以後の手順と絵は、その窓で取る（`refreshWindow` が題で探す）。**アプリ全体は前面に出さない**
   * （人の作業の上で走る）。無ければ、いま出ている窓の題を並べて止まる。
   */
  const chooseWindow = async (title: string): Promise<ActReport> => {
    /**
     * **出るまで少し待つ。**設定・ダイアログは、前の手順（キー・クリック）の直後にはまだ無い
     * （2026-12-16・辞書の設定で実測：`command+,` の直後に探すと「見つからない」だった）。
     */
    const WAIT_MS = 3_000;
    const EVERY_MS = 200;
    const started = Date.now();
    let titled = parseWindow(await osa(windowByTitleScript(app, title)).catch(() => ''));
    while (titled === undefined && Date.now() - started < WAIT_MS) {
      await new Promise((resolve) => setTimeout(resolve, EVERY_MS));
      titled = parseWindow(await osa(windowByTitleScript(app, title)).catch(() => ''));
    }
    if (titled === undefined) {
      const titles = parseTitles(await osa(windowTitlesScript(app)).catch(() => ''));
      throw new AdapterError(KIND, missingTitledWindowMessage(app, title, titles));
    }
    if (titled.sameName > 1) {
      throw new AdapterError(KIND, tooManyTitledWindowsMessage(app, title, titled.sameName));
    }
    await osa(raiseWindowScript(titled.pid, title));
    chosenTitle = title;
    window = titled;
    windowAt = Date.now();
    return {
      detail: `「${title}」の窓（${String(titled.width)}×${String(titled.height)}）を前に出した。以後この窓を見る`,
    };
  };

  /**
   * **同時に 1 本しか撮らない**（外部レビュー meta-taro/git-qa#34）。
   *
   * 撮る道は外の道具（`osascript` / `screencapture`）なので、頼むたびにプロセスが立つ。
   * **返るより速く頼むと積み上がる** —— 実測で `load averages: 297.98`、
   * `osascript` が常時 28 個。**遅い機械ほど積み上がる**ので、速い機械では出ない。
   */
  const capture = async (
    format: 'jpg' | 'png',
  ): Promise<{ bytes: Uint8Array; scale: number; window: WindowRef }> => {
    /*
     * **撮るのに要るのは窓の番号だけ**（位置は要らない・`screencapture -l`）。
     * 1 枚ごとに取り直すと、判定待ちの間も 1 秒に最大 8 回 `osascript` が立っていた（#34・2026-09-30）。
     * **2 秒に 1 回**にする。大きさが変わった・閉じられたのに気づくのが、最大 2 秒遅れる。
     */
    const target = Date.now() - windowAt < FRAME_WINDOW_FRESH_MS ? window : await refreshWindow();
    const dir = await mkdtemp(join(tmpdir(), 'git-qa-desktop-'));
    const path = join(dir, `frame.${format}`);
    try {
      await run('screencapture', captureArgs(target.id, path, format));
      const bytes = new Uint8Array(await readFile(path));
      const sized = await run('sips', ['-g', 'pixelWidth', path]).catch(() => '');
      const pixels = Number(/pixelWidth:\s*(\d+)/.exec(sized)?.[1] ?? target.width);
      return { bytes, scale: pixels > 0 ? pixels / target.width : 1, window: target };
    } finally {
      // 撮った絵は残さない。**人の temp に溜まり続けるのは、頼まれていない。**
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  };
  const shoot = oneAtATime(() => capture('jpg'));
  /** png は塗るときだけ。**jpg の 1 本に相乗りさせない**（相乗りすると jpg の絵を png と名乗る）。 */
  const shootPng = oneAtATime(() => capture('png'));

  /**
   * 段 1 を読む。**道具が在れば道具で読む**（osascript を通さない）。
   *
   * 実測（2026-09-15・実物 2 つ）:
   *
   * ```text
   * osascript 越し  1702 ms / 3016 ms
   * 道具で直に        130 ms /  130 ms   ← 13〜23 倍
   * ```
   *
   * **見えるものは減らない。**突き合わせたら、JXA が見つけた部品は全部在り、
   * **JXA が取りこぼしていた部品まで見えた**（まとめ取りが黙って空を返す所がある）。
   *
   * 道具が落ちたときだけ osascript へ落とす。**空は失敗ではない** ——
   * 自分で絵を描くアプリは、段 1 が本当に空になる。空で落とすと、
   * そういう相手に毎回 3 秒払うことになる。
   */
  const readAx = async (): Promise<string> => {
    if (deps.inputPath !== undefined) {
      const said = await run(deps.inputPath, [...axTreeArgs(window.pid)]).then(
        (out) => out,
        () => undefined,
      );
      if (said !== undefined) return said;
    }
    return osa(axScript(app)).catch(() => '');
  };

  /** **段 1 と段 2 の両方を読む。**片方が空でも、もう片方で見える。 */
  const look = async (): Promise<Seen> => {
    const shot = await shoot();
    const [axOut, ocrOut] = await Promise.all([
      readAx(),
      readOcr(deps.ocrPath, shot.bytes).catch(() => ''),
    ]);
    return {
      elements: parseElements(axOut),
      ocr: parseOcr(ocrOut),
      cutOff: wasCutOff(axOut),
      scale: shot.scale,
      window: shot.window,
    };
  };

  const liveView: LiveView = {
    get isOpen() {
      return liveOpen;
    },
    transport: { kind: 'image-frames', label: `screencapture ${app}`, mimeType: 'image/jpeg' },
    async open() {
      ensureOpen();
      /**
       * **画面収録の許可が無ければ、映像を始める前に止まる**（meta-taro/git-qa#33・2026-09-30）。
       * 前は「映像が切れました・繋ぎ直します」を繰り返すだけで、許可が無いことが分からなかった。
       * **聞けなかったときは止めない**（許可があるのに使えなくなるほうが悪い）。
       */
      const said = await run('osascript', [
        '-l',
        'JavaScript',
        '-e',
        SCREEN_RECORDING_PREFLIGHT,
      ]).catch(() => '');
      if (parseScreenRecordingPreflight(said) === false) {
        throw new AdapterError(KIND, NO_SCREEN_RECORDING);
      }
      liveOpen = true;
    },
    close() {
      liveOpen = false;
      return Promise.resolve();
    },
    frames(): AsyncIterable<Uint8Array> {
      if (!liveOpen) {
        throw new AdapterError(KIND, '映像を出す準備ができていない（ライブビューを開く前）');
      }
      return {
        async *[Symbol.asyncIterator]() {
          while (liveOpen && !closed) {
            const started = Date.now();
            // 撮れない 1 枚で映像を終わらせない（窓が一瞬隠れた等）。
            const shot = await shoot().catch(() => undefined);
            if (shot !== undefined) yield encodeFrame(shot.bytes);

            const rest = FRAME_INTERVAL_MS - (Date.now() - started);
            if (rest > 0) await new Promise((resolve) => setTimeout(resolve, rest));
          }
        },
      };
    },
  };

  const recording: RecordingControl = {
    requested: false,
    start: () => Promise.resolve(),
    stop: () =>
      Promise.resolve({
        state: 'unsupported' as const,
        reason: 'デスクトップの録画はまだ持っていない',
      }),
  };

  return {
    target: {
      kind: KIND,
      device: app,
      build,
      // **何処を見に行ったか**（シートの `行き先`・外部レビュー #22）。
      ...(deps.destination === undefined ? {} : { destination: deps.destination }),
    },
    liveView,
    recording,
    get isClosed() {
      return closed;
    },
    /**
     * **映像の実寸。**取り直してから答える（2026-09-25・人が実物で見つけた）。
     *
     * デスクトップアプリの窓を拡大すると、クリック位置がずれた。
     *
     * **窓は走っている間に大きさが変わる。**覚えた値を返すと、
     * 赤い枠と矢印だけが古い大きさで置かれる。
     * `recentWindow` は 400 ms 以内なら撮り直さないので、映像が流れている間はただ同然。
     */
    async screenSize(): Promise<{ width: number; height: number }> {
      const target = await recentWindow();
      return { width: target.width, height: target.height };
    },

    async act(action: Action): Promise<ActReport | void> {
      ensureOpen();
      if (action.kind === 'window') return chooseWindow(action.title);
      await dispatch(app, action, look, recentWindow, deps.inputPath, deps.onPointed);
    },

    /**
     * **見る場所を、押さずに指す**（2026-09-24・人の指示）。
     *
     * 探し方は押すときと**同じ道**（`resolvePoint`）。別の探し方を作ると、
     * **指した所と押す所がずれる。**
     *
     * **見つからなくても落ちない** —— 指せないだけで、判定はできる。
     */
    async locate(ref: string): Promise<boolean> {
      ensureOpen();
      try {
        await resolvePoint({ at: 'element', ref }, look, recentWindow, deps.onPointed);
        return true;
      } catch {
        return false;
      }
    },

    async observe(): Promise<Observation> {
      ensureOpen();
      const seen = await look();
      // **どちらの段で見たかを潰さない。**後から「何を根拠に判断したか」を読めるようにする。
      return {
        kind: KIND,
        capturedAt: now().toISOString(),
        raw: {
          elements: seen.elements,
          ocr: seen.ocr,
          text: screenTextOf(seen),
        },
      };
    },

    async screenshot(options?: ScreenshotOptions): Promise<Screenshot> {
      ensureOpen();
      // **`screencapture -t jpg` で撮っている**（`window.ts` の `captureArgs`）。
      // png と名乗っていた時期があり、MCP がそれを image/png として渡していた。
      // 塗るとき（`# 伏せる:`）だけ png で撮る（jpg は塗った縁がにじみ、塗り直しも劣化する）。
      const format = options?.format ?? 'jpg';
      const shot = format === 'png' ? await shootPng() : await shoot();
      return { format, bytes: shot.bytes, capturedAt: now().toISOString() };
    },

    /**
     * **その名前の欄が、絵のどこに在るか**（2026-12-14・`# 伏せる:`）。
     * 段 1（AX）の枠を、窓の左上を 0 にして倍率を掛けた画素で返す（`fieldBoxesIn`）。
     * 段 2（OCR）は使わない —— 名札の文字は読めても、値の入る所の枠が分からない。
     * 段 1 が空のアプリ（自分で絵を描く）では `absent` になり、core は「その欄は無い」と記す。
     */
    async fieldBoxes(ref: string): Promise<FieldBoxes> {
      ensureOpen();
      const shot = await shoot();
      const elements = parseElements(await readAx());
      const boxes = fieldBoxesIn(elements, ref, shot.window, shot.scale);
      return boxes.length === 0 ? { state: 'absent' } : { state: 'found', boxes };
    },

    /**
     * **その文字を含む部品・行の枠**（束 C「この欄の中に出る」）。段 1（AX）の名前と、絵から読んだ行の両方。
     * どちらも `fieldBoxes` と同じ絵の画素（窓の左上が 0・Retina は 2 倍）。
     */
    async textBoxes(text: string): Promise<readonly Box[]> {
      ensureOpen();
      const seen = await look();
      return [
        ...textBoxesIn(seen.elements, text, seen.window, seen.scale),
        ...ocrBoxes(seen.ocr, text),
      ];
    },

    /**
     * **その種類の字を除いた画面の文字**（束 C「ボタンの字は除く」）。**段 1（AX）だけ** ——
     * 絵から読んだ文字（段 2）には種類が無く、ボタンの字が混じる。自分で絵を描くアプリでは空に近くなる。
     */
    async textExcept(kind: ElementKind): Promise<string> {
      ensureOpen();
      const seen = await look();
      return [...new Set(withoutKind(seen.elements, kind).map((el) => el.name))].join('\n');
    },

    /**
     * **走行中に相手が入れ替わっていないか**（外部レビュー meta-taro/git-qa#3）。
     *
     * 窓の持ち主の**実行ファイル**の、場所と大きさと更新時刻を 1 本にする。
     * 再ビルドされれば、ここが変わる。
     *
     * **測れないときは `undefined`。**空文字を返すと「変わっていない」と混ざる。
     * **完全ではない**（中身だけ差し替わるホットリロードは、実行ファイルを変えない）。
     */
    async fingerprint(): Promise<string | undefined> {
      const target = await recentWindow().catch(() => undefined);
      if (target === undefined) return undefined;

      const ask = exePathArgs(target.pid);
      const path = parseExePath(await run(ask.command, ask.args).catch(() => ''));
      if (path === undefined) return undefined;

      const info = await stat(path).catch(() => undefined);
      return info === undefined ? undefined : fingerprintOf(path, info.size, info.mtime);
    },

    close(): Promise<void> {
      closed = true;
      liveOpen = false;
      // **アプリは閉じない。**人が開いていたものを、こちらの都合で落とさない。
      return Promise.resolve();
    },
  };
}

/** 段 1 と段 2 で読めた文字を並べる。**どちらか片方では取りこぼす。** */
export function screenTextOf(seen: {
  readonly elements: readonly AxElement[];
  readonly ocr: readonly OcrLine[];
}): string {
  const lines = [...seen.elements.map((el) => el.name), ...seen.ocr.map((line) => line.text)];
  // 同じ文字が両方から出るので、並びを保ったまま重複を落とす。
  return [...new Set(lines)].join('\n');
}

async function readOcr(ocrPath: string | undefined, bytes: Uint8Array): Promise<string> {
  if (ocrPath === undefined) return '';
  const dir = await mkdtemp(join(tmpdir(), 'git-qa-ocr-'));
  const path = join(dir, 'frame.jpg');
  try {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(path, bytes);
    return await run(ocrPath, [path]);
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * 触る場所を決める。**段 1 を先に見る** —— 名前が取れているなら、そちらが確か。
 * 取れていなければ絵から読んだ文字（段 2）。**どちらにも無ければ、そう言って止まる。**
 */
async function resolvePoint(
  ref: PointerRef,
  look: () => Promise<Seen>,
  lookWindow: () => Promise<WindowRef>,
  /** 触る場所が決まったら知らせる（要望シート No.1）。**人が「ここ」と見られるように。** */
  onPointed?: (at: {
    x: number;
    y: number;
    width?: number;
    height?: number;
    label?: string;
  }) => void,
): Promise<{ x: number; y: number }> {
  if (ref.at === 'point') {
    /**
     * **点で指されているなら、撮らないし読まない。**
     *
     * 人がライブビューを押したときがこれ。要るのは窓の左上だけで、
     * 画面の文字は 1 つも要らない。
     * 2026-09-07、ここで毎回 `look()` していたので **1 押しに OCR が 1 秒**かかり、
     * 効いたのか遅れているのか見分けがつかない、と指摘された（実測 988 ms / 回）。
     */
    const window = await lookWindow();
    // 窓の中の座標として受け取る。**画面の座標へ戻す。**
    return { x: window.x + ref.x, y: window.y + ref.y };
  }

  const seen = await look();

  /**
   * **種類を書いたときは、段 1 のその種類だけで探す**（2026-12-15）。絵から読んだ文字に種類は無い。
   * 無ければ種類を言って止まり、名前だけで探す書き方を案内する（段 2 へは降りない）。
   */
  if (ref.kind !== undefined) {
    const same = ofKind(seen.elements, ref.kind);
    let name = ref.ref;
    if ('match' in ref && ref.match === 'prefix') {
      const picked = pickByPrefix(
        same.map((el) => el.name),
        ref.ref,
      );
      if (picked.state === 'many')
        throw new AdapterError(KIND, manyByPrefixMessage(ref.ref, picked.names));
      if (picked.state === 'none')
        throw new AdapterError(KIND, noneByKindMessage(ref.ref, ref.kind));
      name = picked.name;
    }
    const byKind = findInElements(same, name);
    if (byKind === undefined) throw new AdapterError(KIND, noneByKindMessage(ref.ref, ref.kind));
    onPointed?.({
      x: byKind.x - seen.window.x,
      y: byKind.y - seen.window.y,
      ...(byKind.width === undefined ? {} : { width: byKind.width }),
      ...(byKind.height === undefined ? {} : { height: byKind.height }),
      label: ref.ref,
    });
    if (ref.at === 'within') return resolveWithinCenter(KIND, ref, byKind);
    return byKind;
  }

  /**
   * **名前の頭で探す**（2026-12-14）。段 1 の名前、無ければ段 2 の行から、その頭で始まるものが
   * 1 つに決まるときだけ押す。2 つ以上は候補を言って止まる。
   */
  let name = ref.ref;
  if ('match' in ref && ref.match === 'prefix') {
    const inAx = pickByPrefix(
      seen.elements.map((el) => el.name),
      ref.ref,
    );
    if (inAx.state === 'many')
      throw new AdapterError(KIND, manyByPrefixMessage(ref.ref, inAx.names));
    if (inAx.state === 'one') name = inAx.name;
    else {
      const inOcr = pickByPrefix(
        seen.ocr.map((line) => line.text),
        ref.ref,
      );
      if (inOcr.state === 'many') {
        throw new AdapterError(KIND, manyByPrefixMessage(ref.ref, inOcr.names));
      }
      if (inOcr.state === 'none') throw new AdapterError(KIND, noneByPrefixMessage(ref.ref));
      name = inOcr.name;
    }
  }

  const byAx = findInElements(seen.elements, name);
  if (byAx !== undefined) {
    // **窓の左上を 0 とした座標で知らせる**（映像の中の座標と同じ数え方）。
    onPointed?.({
      x: byAx.x - seen.window.x,
      y: byAx.y - seen.window.y,
      ...(byAx.width === undefined ? {} : { width: byAx.width }),
      ...(byAx.height === undefined ? {} : { height: byAx.height }),
      label: ref.ref,
    });
    // **部品の左上からの座標**（2026-12-17・12 月の改善案 D）。枠の外は押さずに止まる。
    if (ref.at === 'within') return resolveWithinCenter(KIND, ref, byAx);
    return byAx;
  }

  // 絵から読んだ文字には部品の枠が無い。**中の座標は決められない**ので、当てずっぽうで押さずに止まる。
  if (ref.at === 'within') throw new AdapterError(KIND, noBoxMessage(ref.ref));

  const byOcr = findInOcr(seen.ocr, name);
  if (byOcr !== undefined) {
    // 絵の画素 → 窓の中 → 画面。**Retina では絵が 2 倍の大きさで返る。**
    const inWindow = { x: Math.round(byOcr.x / seen.scale), y: Math.round(byOcr.y / seen.scale) };
    onPointed?.({
      ...inWindow,
      ...(byOcr.width === undefined ? {} : { width: Math.round(byOcr.width / seen.scale) }),
      ...(byOcr.height === undefined ? {} : { height: Math.round(byOcr.height / seen.scale) }),
      label: ref.ref,
    });
    return { x: seen.window.x + inWindow.x, y: seen.window.y + inWindow.y };
  }

  // **「無い」と「届かなかった」を分ける**（外部レビュー #11）。
  throw new AdapterError(KIND, missingElementMessage(ref.ref, seen.cutOff));
}

async function dispatch(
  app: string,
  action: Action,
  look: () => Promise<Seen>,
  /** 窓の位置だけを取る安い道。**点で指されたときは、これで足りる。** */
  lookWindow: () => Promise<WindowRef>,
  /** 前面に出さずに押す道具。**無ければ前から在る道へ落ちる。** */
  inputPath: string | undefined,
  /** 触る場所が決まったら知らせる（要望シート No.1）。 */
  onPointed:
    | ((at: { x: number; y: number; width?: number; height?: number; label?: string }) => void)
    | undefined,
): Promise<void> {
  if (action.kind === 'launch') {
    /**
     * **書いてあるものだけを開く。**表示名からの推測はしない（C40）。
     *
     * **もう窓が出ているなら、何もしない。**
     * 実物の検証シートは、ほぼ全部のケースが「アプリを起動する」で始まる。
     * ここで毎回 `activate()` していたので、**人が判定を 1 件置くたびに相手が前面へ出ていた**
     * （2026-09-07、打鍵のたびに前面を奪われて邪魔だと指摘を受けた）。
     *
     * 見るのに前面は要らない（窓の番号で撮っている）。**出ていないときだけ起こす。**
     */
    const already = parseWindow(await osa(windowScript(action.app)).catch(() => ''));
    if (already !== undefined) return;

    await osa(`Application(${JSON.stringify(action.app)}).activate()`);
    return;
  }

  /**
   * **見るだけなら前面に出さない。**
   *
   * 2026-09-06、人から報告があった。チャット欄へ打とうとして焦点を当てると、
   * 焦点が相手のアプリへ移ってしまっていた。
   * 操作のたびに `activate()` していたので、**人が別の窓に打っている最中でも奪っていた。**
   * **検証は人の作業の上で走る。**人の手を止める道具は、それだけで使われなくなる。
   *
   * **ただし押すときは別**（2026-09-07 に実測して戻した・`clickAt`）。
   * 押すのは画面全体の座標なので、隠れていれば手前の別アプリが受け取る。
   * 実際に Google Chrome のツールバーと warifu の窓を押していた。
   * **奪わないことより、別のアプリを押さないことが先。**
   */
  if (action.kind === 'type') {
    if (action.target !== undefined) {
      const point = await resolvePoint(action.target, look, lookWindow, onPointed);
      await clickAt(point, await lookWindow(), app, inputPath);
    }
    // `keystroke` は IME を通すので、日本語もそのまま入る。
    // **相手を前面に出したことを確かめてから打つ**（#34）。確かめずに打つと、人が見ている git-qa の窓に入る。
    await sendInFront(app, (await lookWindow()).pid, `keystroke ${JSON.stringify(action.text)}`);
    return;
  }

  if (action.kind === 'key') {
    // **`keystroke "Enter"` は「Enter」という 5 文字を打つ。**特殊キーには `key code` が要る
    // （外部レビュー #6・2026-09-13）。押したつもりで文字が入るほうが、押せないより悪い。
    await sendInFront(app, (await lookWindow()).pid, keyAction(action.key));
    return;
  }

  if (action.kind === 'tap') {
    await clickAt(
      await resolvePoint(action.target, look, lookWindow, onPointed),
      await lookWindow(),
      app,
      inputPath,
    );
    return;
  }

  if (action.kind === 'drag') {
    /**
     * **掴んで運ぶ。**押すのと違い、AX には口が無いので実際のマウス操作を送る。
     * そのため**1 回だけ前面に出て、指も実際に動く**（途中で焦点が動くと、掴んだものが落ちる）。
     * 道具がある場合は、**終わったら指と前面を元へ返す。**
     */
    const from = await resolvePoint(action.from, look, lookWindow, onPointed);
    const to = await resolvePoint(action.to, look, lookWindow, onPointed);
    const window = await lookWindow();
    if (inputPath !== undefined) {
      const done = await run(inputPath, [
        'drag',
        String(window.pid),
        String(Math.round(from.x)),
        String(Math.round(from.y)),
        String(Math.round(to.x)),
        String(Math.round(to.y)),
      ]).then(
        () => true,
        () => false,
      );
      if (done) return;
    }
    await osa(dragScript((await lookWindow()).pid, from.x, from.y, to.x, to.y));
    return;
  }

  if (action.kind === 'doubleTap') {
    // **黙って 1 回押しに化けさせない**（#42）。名乗っていないので、計画の段で人へ回っている。
    throw new AdapterError(
      KIND,
      'ダブルクリックはまだ送れない（この相手は名乗っていないので、ふつうはここへ来ない）',
    );
  }

  if (action.kind === 'window') {
    // 席（`createSession` の `act`）が先に受けるので、ここへは来ない。
    throw new AdapterError(KIND, `窓の切り替えはここでは受けない: 「${action.title}」`);
  }

  if (action.kind === 'geolocation' || action.kind === 'longPress') {
    // 名乗っていないので、計画の段で人へ回っている。
    throw new AdapterError(
      KIND,
      action.kind === 'geolocation'
        ? 'デスクトップアプリでは位置を偽れない'
        : 'デスクトップアプリでは長押しをまだ送れない',
    );
  }

  // swipe。デスクトップではスクロールとして送る（指でなぞる相手ではない）。
  const from = await resolvePoint(action.from, look, lookWindow, onPointed);
  const to = await resolvePoint(action.to, look, lookWindow, onPointed);
  const amount = Math.round((from.y - to.y) / 10);
  if (amount === 0) return;

  /**
   * **なぞるのは、前面に出さずにできる**（2026-09-07 実測）。
   * 指は一度その場所へ運ぶ必要があるが、**終わったら元へ返す。**
   * （人の指摘）スクロールと DnD のときだけ、一瞬前面に出てマウスポインタが飛んでいた。
   */
  if (inputPath !== undefined) {
    const done = await run(inputPath, [
      'scroll',
      String(Math.round(from.x)),
      String(Math.round(from.y)),
      String(-amount),
    ]).then(
      () => true,
      () => false,
    );
    if (done) return;
  }
  await osa(scrollScript((await lookWindow()).pid, from.x, from.y, amount));
}

/**
 * 押す。**押す前に、その点の最前面が目的の窓かを確かめる。**
 *
 * 撮るほうは `screencapture -l <窓番号>` なので、重なっていても目的の窓だけが写る。
 * **押すほうは画面全体の座標で送るので、隠れていれば手前の別アプリが受け取る。**
 * 映像には目的の窓が写ったまま、押した先だけが別、という形になる。
 */
/**
 * **中身を出してくれと頼む。**ただし毎回は頼まない。
 *
 * 1 回 260 ms かかる（実測 2026-09-07）。Chromium が木を畳むのは分単位なので、
 * **数秒に 1 回で足りる。**押すたびに頼むと、そのぶん人が待つ。
 */
const CONTENT_ASK_INTERVAL_MS = 5_000;
let lastAsked = 0;
const askForContent = async (app: string): Promise<void> => {
  const at = Date.now();
  if (at - lastAsked < CONTENT_ASK_INTERVAL_MS) return;
  lastAsked = at;
  await run('osascript', ['-e', manualAccessibilityScript(app)]).catch(() => undefined);
};

const clickAt = async (
  point: { x: number; y: number },
  window: WindowRef,
  app: string,
  inputPath: string | undefined,
): Promise<void> => {
  /**
   * **前面に出さずに押す**（C57 追記・2026-09-07）。
   *
   * `git-qa-input` はアクセシビリティの要素を直接押す。相手を前面へ出す必要が無く、
   * 隠れたままでも押せる。**99 ms**（前面へ出す道は 520 ms、その前は 3 秒超だった）。
   *
   * **押せない場所もある**（絵で描かれているだけの所には、押せる部品が無い）。
   * そのときだけ、前から在る道（前面へ出して画面の座標を押す）へ落とす。
   */
  if (inputPath !== undefined) {
    const pressed = await run(inputPath, [
      'press',
      String(window.pid),
      String(Math.round(point.x)),
      String(Math.round(point.y)),
    ]).then(
      () => true,
      () => false,
    );
    if (pressed) return;
  }

  // **中身を出してくれと頼む**（Electron は聞かれるまで木を作らない・C57）。5 秒に 1 回で足りる。
  await askForContent(app);

  /**
   * **前面へ出す・出るのを待つ・押す。1 本で済ませる**（分けると 1 押しが 1 秒を超える）。
   *
   * **戻すのは、ここではしない**（外部レビュー meta-taro/git-qa#32）。
   * 戻すと次の押しで `activate` が起き、**開いている選択肢が畳まれる。**
   * 「開く → 選ぶ」は 1 つの検証の中で続くので、**続けて押している間は掴んだまま。**
   */
  const said = (
    await run('osascript', ['-e', clickScript(window.pid, point.x, point.y, { restore: false })])
  ).trim();
  if (said.startsWith(NOT_FRONT_MARK)) {
    const front = said.slice(NOT_FRONT_MARK.length).trim();
    throw new AdapterError(KIND, notFrontmost(app, front) ?? `${app} を前面に出せなかった`);
  }
  // **奪ったままにはしない。**静かになったら戻す。
  restoreLater(app);
};

/**
 * **キーを、相手が前面に居ることを確かめてから送る**（meta-taro/git-qa#34・2026-09-30）。
 *
 * 前は、そのとき手前にある窓へ送っていた。人が見ている git-qa の窓が手前だと、
 * **AI が打った文字が git-qa の判定キーとして拾われ、人の名前で判定が残った。**
 * 出せなければ**送らずに止まる**（別の窓へ打ち込むのが、いちばん悪い壊れ方）。
 */
async function sendInFront(app: string, pid: number, action: string): Promise<void> {
  // **窓の持ち主のプロセス番号で前面に出す**（名前は表示言語で変わる・2026-12-16）。
  const said = (await run('osascript', ['-e', inFrontScript(pid, action)])).trim();
  if (said.startsWith(NOT_FRONT_MARK)) {
    const front = said.slice(NOT_FRONT_MARK.length).trim();
    throw new AdapterError(
      KIND,
      notFrontmost(app, front) ?? `${app} を前面に出せなかったので、キーを送っていない`,
    );
  }
  // **奪ったままにはしない。**静かになったら戻す（押すときと同じ）。
  restoreLater(app);
}

/**
 * **静かになったら、元の窓へ戻す**（外部レビュー meta-taro/git-qa#32）。
 *
 * 押すたびに戻すと、**次の押しで開いたものが畳まれる。**
 * 押し続けている間は掴んだままにし、**手が止まってから**戻す。
 *
 * **戻す相手は git-qa の窓**（人が見ている所）。**居なければ何もしない。**
 */
const RESTORE_AFTER_MS = 1_200;
let restoreTimer: NodeJS.Timeout | undefined;

function restoreLater(app: string): void {
  if (restoreTimer !== undefined) clearTimeout(restoreTimer);
  restoreTimer = setTimeout(() => {
    restoreTimer = undefined;
    for (const owner of GIT_QA_OWNERS) {
      // **人が見ている窓へ返す。**居ない・戻せないのは、押したこと自体には効かない。
      void run('osascript', ['-e', restoreFrontScript(owner)]).catch(() => undefined);
    }
    void app;
  }, RESTORE_AFTER_MS);
  // 端末を掴んだままにしない（プロセスの終わりを、これで遅らせない）。
  restoreTimer.unref?.();
}

/** 人が見ている窓の持ち主。**どちらの名前でも出る**（開発版と配布物）。 */
const GIT_QA_OWNERS = ['git-qa', 'git-qa-desktop'] as const;
