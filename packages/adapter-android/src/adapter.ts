import { join } from 'node:path';

import {
  AdapterError,
  caseDirName,
  manyByPrefixMessage,
  outsideBoxMessage,
  pointWithin,
  noneByKindMessage,
  noneByPrefixMessage,
  pickByPrefix,
} from '@git-qa/core';
import type {
  ElementKind,
  Action,
  AdapterCapabilities,
  CaseRecording,
  LiveView,
  Observation,
  PointerRef,
  RecordingControl,
  Screenshot,
  Target,
  TargetAdapter,
  TargetBuild,
  TargetSession,
  FieldBoxes,
  Box,
} from '@git-qa/core';

import type { AdbDevice } from './adb.js';
import {
  findElementBounds,
  findElementCenter,
  findFieldBounds,
  findTextBounds,
  namesByPrefix,
  focusedField,
  clearFieldCommands,
  coveredBy,
  inputCommands,
  parseDeviceList,
  parseFocusedWindowPackage,
  parseForegroundPackage,
  parseKeyboardFrame,
  parseResolvedActivity,
  parseScreenSize,
  parseWakefulness,
  screenText,
  secureWindowPackage,
  withSerial,
  type Point,
  type ResolvedAction,
} from './adb.js';
import type { CommandRunner, RunningProcess, StreamingProcess } from './command.js';
import { createNodeCommandRunner } from './node-runner.js';

const KIND = 'android';

const DUMP_PATH = '/sdcard/git-qa-window-dump.xml';
/** ドラッグにかける時間。**なぞりより長くかけて「掴んだ」と分からせる。** */
const DRAG_MS = 1200;
const DEFAULT_SWIPE_MS = 300;
/** 長押しの既定の長さ。Android の長押しは 400〜500 ms で成立するので、少し余らせる（2026-12-14）。 */
const DEFAULT_LONG_PRESS_MS = 800;
/** 押してから画面が変わるまで。実機・エミュレータで測って決めた（2026-09-04）。 */
const DEFAULT_SETTLE_MS = 500;
/** 要素が出てくるのを待つ上限。これを超えたら「見つからない」と言う。 */
const DEFAULT_FIND_TIMEOUT_MS = 3000;
/**
 * 起動したあと、焦点のある窓が起動したアプリになるまで待つ長さと間隔。
 * 起動の直後は Splash Screen の窓が前に居て、その間のタップは落ちる（Android 14 のエミュレータで約 1.0 秒・実測）。
 * 実機の冷えた起動はもっと掛かるので、上限は長めに取る。上限まで付かなくても起動そのものは落とさない。
 */
const LAUNCH_FOCUS_TIMEOUT_MS = 10_000;
const LAUNCH_FOCUS_POLL_MS = 200;
/** `screenrecord` の上限。これより長くは指定できないので、超える運用では繋ぎ直す。 */
const SCREENRECORD_MAX_SEC = 180;

/**
 * ライブ映像の出し方。
 *
 * - `external-window` — scrcpy の窓を別に出す。**人が 2 つの窓を見比べることになる**
 * - `h264-stream` — `adb exec-out screenrecord` の生 H.264 を流す。**枠の中に描ける**（C27 の方式 A）
 *
 * どちらを既定にするかは D6（`docs/adr/0003-live-view-transport.md`）で保留中。
 * **いまは呼ぶ側が選ぶ。**遅延を実測してから決める。
 */
export type LiveViewMode = 'external-window' | 'h264-stream';

export interface AndroidAdapterOptions {
  /** 検証している対象アプリ。**端末の情報ではない**ので、こちらから渡してもらう。 */
  readonly build: TargetBuild;
  /** 繋ぐ端末。省略すると `adb devices` で 1 台に決まるときだけ繋ぐ。 */
  readonly serial?: string;
  readonly adbPath?: string;
  readonly scrcpyPath?: string;
  /** 録画するかは実行開始時の設定（C11）。保管先も一緒に受ける。 */
  readonly recording?: { readonly requested: boolean; readonly runsDir: string };
  /** ライブ映像の出し方。既定は別窓（従来どおり）。 */
  readonly liveView?: {
    readonly mode?: LiveViewMode;
    /** `h264-stream` のときの大きさ（`720x1480` の形）。**小さいほど遅れが減る。** */
    readonly size?: string;
    /** `h264-stream` のときのビットレート（bps）。**落とすほど遅れが減る。** */
    readonly bitRate?: number;
    /** `h264-stream` のときの 1 回あたりの長さ。上限 180 秒。 */
    readonly timeLimitSec?: number;
  };
  /**
   * 画面が落ち着くのを待つ時間（ms）。**押した直後の画面は、まだ前の画面。**
   * 送った文字が行き先を失って黙って捨てられるので、次の操作との間に挟む。
   */
  readonly settleMs?: number;
  /** 要素が出てくるのを待つ上限（ms）。**待っても出てこなければ、見つからないと言う。** */
  readonly findTimeoutMs?: number;
  /** 差し替え口。既定は本物のプロセス。テストでは待たない。 */
  readonly sleep?: (ms: number) => Promise<void>;
  /** 差し替え口。既定は本物のプロセス。 */
  readonly runner?: CommandRunner;
  readonly now?: () => Date;
}

export function createAndroidAdapter(options: AndroidAdapterOptions): TargetAdapter {
  const runner = options.runner ?? createNodeCommandRunner();
  const adb = options.adbPath ?? 'adb';
  const scrcpy = options.scrcpyPath ?? 'scrcpy';
  const now = options.now ?? (() => new Date());

  const capabilities: AdapterCapabilities = {
    // Android の画面の状態は uiautomator のツリー。DOM とは別物なので潰さない（C24）。
    observation: 'accessibility-tree',
    recording: true,
    // `input text` は IME を通らない。日本語は送れない（C34）。
    textInput: 'ascii-only',
    // `input keyevent KEYCODE_*` で実際に押せる（3 つの相手の中で、ここだけが元から効いていた）。
    keyInput: true,
    // どのパッケージかは端末と地域で変わる。**表示名からの推測はしない**（C40）。
    appId: 'package-or-url',
    // **長押しは、同じ点を時間をかけてなぞる `input swipe`**で送れる（2026-12-14）。
    longPress: true,
    // **種類で絞れる**（2026-12-15・#42）。uiautomator の `class`・`checkable`・入れ子で見分ける（`isKind`）。
    elementKinds: true,
  };

  const adbRun = async (args: readonly string[], serial?: string): Promise<Uint8Array> => {
    const result = await runner.run(adb, withSerial(serial, args));
    if (result.code !== 0) {
      throw new AdapterError(
        KIND,
        `端末とやりとりできなかった: ${result.stderr.trim()}（adb ${args.join(' ')}）`,
      );
    }
    return result.stdout;
  };

  const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

  return {
    kind: KIND,
    capabilities,

    async connect(): Promise<TargetSession> {
      const listed = parseDeviceList(text(await adbRun(['devices'])));
      const usable = listed.filter((d) => d.state === 'device');

      const serial = options.serial ?? usable[0]?.serial;
      if (serial === undefined) {
        // 何が見えているかを添える。「繋がらない」だけだと、電源なのか許可待ちなのか分からない。
        const seen =
          listed.length === 0
            ? '1 台も見えていない'
            : listed.map((d) => `${d.serial}=${d.state}`).join(', ');
        throw new AdapterError(
          KIND,
          `繋がっている端末が無い。USB で繋ぐか、エミュレータを起動する（adb には ${seen} と見えている）`,
        );
      }
      if (options.serial === undefined && usable.length > 1) {
        throw new AdapterError(
          KIND,
          `端末が ${usable.length} 台見えている。どれを使うかを serial で指定する（${usable.map((d) => d.serial).join(', ')}）`,
        );
      }
      if (options.serial !== undefined) {
        /**
         * **指定された serial が見えていなければ、adb に聞く前に自分で言う。**
         * ここを通すと adb が `device 'X' not found` と返す。相手の欄にデスクトップアプリの名前を
         * そのまま書いた人には Android の話に見え、何を間違えたか分からない（2026-12-08・利用者の声）。
         * 相手の欄の書き分け（`app:` / `http(s)://` / adb の serial）を、落ちた理由の中に添える。
         */
        const found = listed.find((d) => d.serial === options.serial);
        if (found === undefined) {
          const seen =
            listed.length === 0
              ? '1 台も見えていない'
              : listed.map((d) => `${d.serial}=${d.state}`).join(', ');
          throw new AdapterError(
            KIND,
            `「${options.serial}」という端末は adb に見えていない（adb には ${seen}）。` +
              `デスクトップアプリなら app:${options.serial}、ウェブページなら http:// から書く。Android なら adb devices に出る serial を書く`,
          );
        }
        if (found.state !== 'device') {
          throw new AdapterError(
            KIND,
            `端末「${options.serial}」は見えているが使える状態ではない（${found.serial}=${found.state}）。端末の画面で USB デバッグの許可を見る`,
          );
        }
      }

      const prop = async (name: string): Promise<string> =>
        text(await adbRun(['shell', 'getprop', name], serial)).trim();

      const target: Target = {
        kind: KIND,
        device: (await prop('ro.product.model')) || serial,
        osVersion: await prop('ro.build.version.release'),
        build: options.build,
      };

      return createSession({ target, serial, adb, adbRun, runner, scrcpy, now, options });
    },
  };
}

interface SessionDeps {
  readonly target: Target;
  readonly serial: string;
  /** adb の実行ファイル。映像を流すときは adbRun を通さず直接起動する。 */
  readonly adb: string;
  readonly adbRun: (args: readonly string[], serial?: string) => Promise<Uint8Array>;
  readonly runner: CommandRunner;
  readonly scrcpy: string;
  readonly now: () => Date;
  readonly options: AndroidAdapterOptions;
}

function createSession(deps: SessionDeps): TargetSession {
  const { target, serial, adb, adbRun, runner, scrcpy, now, options } = deps;
  const settleMs = options.settleMs ?? DEFAULT_SETTLE_MS;
  const findTimeoutMs = options.findTimeoutMs ?? DEFAULT_FIND_TIMEOUT_MS;
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let closed = false;

  const ensureOpen = (): void => {
    if (closed) throw new AdapterError(KIND, '端末との接続はもう閉じている');
  };

  const mode: LiveViewMode = options.liveView?.mode ?? 'external-window';
  /** ライブビューの大きさ。端末の実寸ではなく、人が判断できる大きさで足りる。 */
  const liveSize = options.liveView?.size ?? '720x1480';
  /** 1 秒あたりの符号化量。落とすほど遅れが減る。 */
  const liveBitRate = options.liveView?.bitRate ?? 4_000_000;

  const timeLimitSec = Math.min(
    options.liveView?.timeLimitSec ?? SCREENRECORD_MAX_SEC,
    SCREENRECORD_MAX_SEC,
  );

  let liveProcess: RunningProcess | undefined;
  let liveStream: StreamingProcess | undefined;
  /** 開いている間だけ繋ぎ直す。閉じた後に起こさないための印。 */
  let liveOpen = false;

  /** `screenrecord` を 1 本起こす。**端末に何も送り込まない**（Android 標準のものを使う）。 */
  const startScreenrecord = (): StreamingProcess =>
    runner.stream(adb, [
      ...withSerial(serial, [
        'exec-out',
        'screenrecord',
        '--output-format=h264',
        `--time-limit=${String(timeLimitSec)}`,
        // **人が見て判断できる大きさで足りる。**大きいほど符号化と転送に時間がかかり、
        // 操作から画面に出るまでが延びる（Issue 005）。
        '--size',
        liveSize,
        '--bit-rate',
        String(liveBitRate),
        '-',
      ]),
    ]);

  const liveView: LiveView = {
    get isOpen() {
      return liveProcess !== undefined;
    },
    transport:
      mode === 'h264-stream'
        ? { kind: 'h264-stream', label: `screenrecord ${serial}` }
        : { kind: 'external-window', label: `scrcpy ${serial}` },

    open(): Promise<void> {
      ensureOpen();
      // 二重に開いても落ちない（契約テスト）。既に出ているなら何もしない。
      if (liveProcess !== undefined) return Promise.resolve();

      liveOpen = true;
      if (mode === 'h264-stream') {
        // **ここでは端末を触らない。**読み手が繋いだ時点で `frames()` が起こす。
        // 開いた時点で 1 本起こすと、誰も見ていない間も端末が録り続け、
        // **読み手が入れ替わったときに 2 人目が受け取れない**（実機で真っ黒になった）。
      } else {
        liveProcess = runner.start(scrcpy, ['-s', serial, '--window-title', `git-qa ${serial}`]);
      }
      return Promise.resolve();
    },

    async close() {
      const running = liveProcess;
      const streaming = liveStream;
      liveOpen = false;
      liveProcess = undefined;
      liveStream = undefined;
      // 読み手がまだ回している最中でも、端末側は止める。
      await streaming?.stop();
      await running?.stop();
    },

    ...(mode === 'h264-stream'
      ? {
          frames(): AsyncIterable<Uint8Array> {
            if (!liveOpen) {
              // 開く前に読もうとしている。空を返すと「映像が来ない」に化けるので落とす。
              throw new AdapterError(
                KIND,
                '映像を出す準備ができていない（ライブビューを開く前に読もうとした）',
              );
            }
            return {
              /**
               * **読み手 1 人につき 1 本**の `screenrecord` を持つ。
               *
               * 画面を読み込み直すと橋へ繋ぎ直しに来る（vite の再読み込み・webview の復帰）。
               * 1 本を共有すると、**2 人目が何も受け取れず真っ黒になる**（実機で起きた）。
               *
               * `screenrecord` には 180 秒の上限があるので、尽きたら繋ぎ直す。
               * 人は窓を開けっぱなしにするので、切れたまま黙ると画面が固まったように見える。
               */
              async *[Symbol.asyncIterator]() {
                let current: StreamingProcess | undefined;
                try {
                  while (liveOpen) {
                    // **端末では screenrecord が同時に 1 本しか成立しない。**
                    // 2 本目は何も返さずに終わり、画面は真っ黒になる（実機で起きた）。
                    // いま動いている 1 本を必ず止めてから起こす。読み手が入れ替わったとき
                    // （画面の読み込み直し）は、古い読み手のほうが切れる。
                    await liveStream?.stop();
                    await current?.stop();
                    current = startScreenrecord();
                    liveStream = current;

                    let seen = 0;
                    for await (const chunk of current.chunks) {
                      seen += 1;
                      yield chunk;
                    }

                    // 尽きた。閉じられたのなら起こし直さない（端末を掴んだままにしない）。
                    if (!liveOpen) return;
                    if (seen === 0) {
                      // 1 枚も来ずに終わった。**繋ぎ直しを繰り返すと、黙ったまま回り続ける。**

                      // **まず端末が居るかを見る**（Issue 014）。抜けていれば、画面の話は意味が無い。
                      // 検証中にケーブルが抜けることがある。そのとき「screenrecord が映像を
                      // 1 枚も返さずに終わった」と言っても、**人は何をすればいいか分からない。**
                      const listed = parseDeviceList(
                        new TextDecoder().decode(
                          await adbRun(['devices']).catch(() => new Uint8Array()),
                        ),
                      );
                      if (!listed.some((d) => d.serial === serial && d.state === 'device')) {
                        throw new AdapterError(
                          KIND,
                          '端末が見つからない。USB ケーブルが抜けていないかを見て、挿し直す' +
                            `（serial: ${serial ?? '不明'}）`,
                        );
                      }

                      // **画面の状態を見る。**消えていれば、それが理由（実機で踏んだ）。
                      const power = await adbRun(['shell', 'dumpsys', 'power'], serial).catch(
                        () => new Uint8Array(),
                      );
                      if (parseWakefulness(new TextDecoder().decode(power)) === 'asleep') {
                        throw new AdapterError(
                          KIND,
                          '端末の画面が消えている。画面を点けて、ロックを解除する',
                        );
                      }
                      // 画面は点いていて端末も居る。**残る原因は、画面を配る口の取り合い。**
                      // 端末では screenrecord が同時に 1 本しか成立しない（この上の注記）。
                      throw new AdapterError(
                        KIND,
                        '端末の画面を受け取れなかった。ほかに git-qa が動いていたら閉じて、' +
                          'もう一度始める（端末が画面を配れるのは 1 つの実行だけ）',
                      );
                    }
                  }
                } finally {
                  // **読み手が去ったら端末側も止める。**残すと screenrecord が溜まる。
                  await current?.stop();
                  if (liveStream === current) liveStream = undefined;
                }
              },
            };
          },
        }
      : {}),
  };

  /** 端末の実寸。読み直しが要らないので覚えておく。 */
  let cachedScreen: { width: number; height: number } | undefined;
  /** 既定のランチャー。一度読んだら覚える。 */
  let cachedHome: string | undefined;

  let recProcess: RunningProcess | undefined;
  let recFile: string | undefined;
  /** 証跡に書く形（置き場からの相対）。 */
  let recPath: string | undefined;
  let recStartedAt: number | undefined;
  const requested = options.recording?.requested ?? false;

  const recording: RecordingControl = {
    requested,
    start(caseNo): Promise<void> {
      ensureOpen();
      if (!requested || options.recording === undefined) return Promise.resolve();
      // 録る先はこの機械の場所。**証跡に書くのは、置き場からの相対**（下の `recPath`）。
      const file = join(options.recording.runsDir, caseDirName(caseNo), 'screen.mp4');
      // ライブビューとは別プロセスにする。人が窓を閉じても録画は続くべきで、逆も同じ。
      recProcess = runner.start(scrcpy, [
        '-s',
        serial,
        '--no-window',
        '--no-audio',
        '--no-control',
        `--record=${file}`,
      ]);
      /**
       * **証跡は、別の機械でも開ける形で書く**（2026-09-12）。
       *
       * ここは長いあいだ**その機械の絶対パス**を書いていた
       * （`/Users/<個人名>/…/runs/…`）。ワークスペースごと人へ渡す前提になったので、
       * **置き場からの相対**にする（画面・動画と同じ形）。
       * 区切りも `/` —— Windows で録った証跡を macOS で開くため。
       */
      recPath = `${caseDirName(caseNo)}/screen.mp4`;
      recFile = file;
      recStartedAt = now().getTime();
      return Promise.resolve();
    },
    async stop(): Promise<CaseRecording> {
      if (!requested) return { state: 'not_requested' };
      const process = recProcess;
      const file = recFile;
      const path = recPath;
      const startedAt = recStartedAt;
      recProcess = undefined;
      recFile = undefined;
      recPath = undefined;
      recStartedAt = undefined;
      if (
        process === undefined ||
        file === undefined ||
        path === undefined ||
        startedAt === undefined
      ) {
        // 録画すると言われたのに始まっていない。黙って not_requested にすると、
        // 「録画オフで走らせた」と区別が付かなくなる（C20）。
        return { state: 'failed', reason: '録画が開始されていない' };
      }
      await process.stop();
      return { state: 'recorded', file: path, durationMs: now().getTime() - startedAt };
    },
  };

  /**
   * 要素の位置を出す。**すぐに見つからなくても、少し待って探し直す。**
   * 画面の切り替えは一瞬では終わらないので、1 回見て無いことを「無い」にしない。
   * ただし待つのは上限まで。**待ち続けて通ったことにはしない。**
   */
  const resolve = async (ref: PointerRef): Promise<Point> => {
    if (ref.at === 'point') return { x: ref.x, y: ref.y };
    // 待つ長さではなく**回数**で切る。証跡用の `now` は止めてあることがあり、
    // 時計で切ると止まらなくなる（実際にテストが無限に回った）。
    const attempts = Math.max(1, Math.ceil(findTimeoutMs / Math.max(1, settleMs)));
    for (let i = 0; i < attempts; i += 1) {
      const dump = await dumpHierarchy();
      // **名前の頭で探す**（2026-12-14）。1 つに決まるときだけ押す。2 つ以上は候補を言って止まる。
      let name: string | undefined = ref.ref;
      if ('match' in ref && ref.match === 'prefix') {
        const picked = pickByPrefix(namesByPrefix(dump, ref.ref, ref.kind), ref.ref);
        if (picked.state === 'many') {
          throw new AdapterError(KIND, manyByPrefixMessage(ref.ref, picked.names));
        }
        name = picked.state === 'one' ? picked.name : undefined;
      }
      if (name !== undefined) {
        // **部品の左上からの座標**（2026-12-17・12 月の改善案 D）。枠の外は押さずに止まる。
        if (ref.at === 'within') {
          const bounds = findElementBounds(dump, name, ref.kind);
          if (bounds !== undefined) {
            const at = pointWithin(bounds, ref);
            if (at === undefined)
              throw new AdapterError(KIND, outsideBoxMessage(ref.ref, ref, bounds));
            return at;
          }
        } else {
          const found = findElementCenter(dump, name, ref.kind);
          if (found !== undefined) return found;
        }
      }
      if (i + 1 < attempts) await sleep(settleMs);
    }
    if ('match' in ref && ref.match === 'prefix') {
      throw new AdapterError(KIND, noneByPrefixMessage(ref.ref));
    }
    // **種類を書いたのに無いときは、種類を言って止まる**（#42）。名前だけなら在ったかも知れない、と人が分かるように
    if (ref.kind !== undefined) {
      throw new AdapterError(KIND, noneByKindMessage(ref.ref, ref.kind));
    }
    throw new AdapterError(KIND, `画面に見つからない要素: ${JSON.stringify(ref.ref)}`);
  };

  /**
   * **押す先がキーボードに隠れていれば、キーボードを閉じてから探し直す。**
   *
   * 2026-12-08、エミュレータで、キーボードの下に隠れた行の中心を押したら、キーボードの字が押されて
   * 欄に "x" が入った（主指標の計測で）。uiautomator の dump にはキーボードが出ないので、要素は
   * 「見える」ことになっている。`dumpsys window` の ime の枠で隠れているかを見て、
   * 隠れていれば ESC で閉じ（Back だと画面ごと戻る恐れがある）、閉じたあとの位置で探し直す。
   * 座標で指されたときは、閉じたあと同じ座標を押す（人が決めた座標を勝手に動かさない）。
   * 枠が読めない端末（古い Android）では、今までどおり押す。
   */
  const resolveClearOfKeyboard = async (ref: PointerRef): Promise<Point> => {
    const at = await resolve(ref);
    const frame = parseKeyboardFrame(
      new TextDecoder().decode(
        await adbRun(['shell', 'dumpsys', 'window'], serial).catch(() => new Uint8Array()),
      ),
    );
    if (frame === undefined || !coveredBy(frame, at)) return at;
    await adbRun(['shell', 'input', 'keyevent', 'KEYCODE_ESCAPE'], serial);
    await sleep(settleMs);
    return ref.at === 'point' ? at : resolve(ref);
  };

  /**
   * **起動したアプリの窓に焦点が付くまで待つ。**
   *
   * `am start` の直後は Splash Screen の窓（NOT_TOUCHABLE）が前に居て `mCurrentFocus=null`。
   * その間に送ったタップは効かない（主指標の計測で、起動の 1.1 秒後に押した「履歴」が効かなかった）。
   * uiautomator の dump には 0.4 秒から要素が出るので、木が落ち着いたかでは分からない。
   * 上限まで付かなくても先へ進む（焦点の出方が違う端末で、起動のたびに落とさないため）。
   */
  const waitForFocus = async (app: string): Promise<void> => {
    const attempts = Math.max(1, Math.ceil(LAUNCH_FOCUS_TIMEOUT_MS / LAUNCH_FOCUS_POLL_MS));
    for (let i = 0; i < attempts; i += 1) {
      const out = await adbRun(['shell', 'dumpsys', 'window'], serial).catch(
        () => new Uint8Array(),
      );
      if (parseFocusedWindowPackage(new TextDecoder().decode(out)) === app) return;
      await sleep(LAUNCH_FOCUS_POLL_MS);
    }
  };

  /**
   * 起動先を端末に聞く。**入っていなければ触らずに落とす。**
   * `monkey` は無いパッケージでも終了コード 0 を返すので、在否はここで確かめる。
   */
  const resolveLaunch = async (app: string): Promise<string> => {
    const stdout = await adbRun(
      ['shell', 'cmd', 'package', 'resolve-activity', '--brief', app],
      serial,
    );
    const component = parseResolvedActivity(new TextDecoder().decode(stdout));
    if (component === undefined) {
      throw new AdapterError(KIND, `端末に入っていないか、起動できないアプリ: ${app}`);
    }
    return component;
  };

  /**
   * 送った文字が入ったことを確かめる。**入っていなければ、もう一度送る。**
   *
   * 画面が切り替わった直後は、入力先がまだ受け取れる状態になっていない。
   * 実測（エミュレータ・2026-09-04）では 0.5 秒待っても入らず、1.0 秒で入った。
   * **待つ長さを決め打ちにすると、端末が変わった瞬間に破れる**ので、結果を見て決める。
   *
   * 送り直すのは文字だけ・**1 回だけ**（前の tap は繰り返さない。押し直すと入力位置が動く）。
   * **入らないまま終わっても落とさない。**伏せ字の欄のように、入れても画面に出ない欄がある。
   * 入ったかどうかは、このあと期待結果を見るところで判断される。
   */
  const ensureTyped = async (
    text: string,
    textCommand: readonly string[],
    before: string | undefined,
  ): Promise<void> => {
    const xml = await dumpHierarchy();
    if (screenText(xml).includes(text)) return;

    const field = focusedField(xml);
    // **伏せ字の欄は責めない。**中身が見えないのは当たり前で、入っていないとは言えない。
    if (field?.password === true) return;

    // 欄の中身が「空でもなく、送った文字でもない」ものに変わっている。
    // **端末の入力方式が変換している。**ここで送り直すと、人の端末に二重に打ち込む。
    if (field !== undefined && field.text !== '' && field.text !== before) {
      throw new AdapterError(
        KIND,
        `送った文字がそのまま入らない（端末の入力方式が変換している）。` +
          `送った: ${JSON.stringify(text)} / 入った: ${JSON.stringify(field.text)}`,
      );
    }

    // 何も入っていない。届かなかったのだから、**1 回だけ**送り直す。
    await adbRun(textCommand, serial);
    await sleep(settleMs);
  };

  /**
   * 文字を**置き換えて**入れる。`input text` は差し込みなので、欄に入っている文字を先に消す。
   *
   * 順は、欄を押す（指されていれば）→ 焦点の欄を読む → 入っていれば消す → 打つ → 入ったことを確かめる。
   * 欄の中身は**押したあと**に読む。押す前に読むと、別の欄の中身を見てしまう。
   * 伏せ字の欄は中身の長さが分からないので消さない（入れても見えない欄は、ensureTyped も責めない）。
   */
  const typeReplacing = async (
    text: string,
    commands: readonly (readonly string[])[],
  ): Promise<void> => {
    const type = commands.at(-1) ?? [];
    for (const args of commands.slice(0, -1)) {
      await adbRun(args, serial);
      await sleep(settleMs);
    }
    const field = focusedField(await dumpHierarchy());
    let before = field?.text;
    if (field !== undefined && field.password !== true && field.text !== '') {
      for (const args of clearFieldCommands(field.text.length)) {
        await adbRun(args, serial);
      }
      before = '';
    }
    await adbRun(type, serial);
    // 打った直後の画面は、まだ前の画面。**次の操作を送る前に落ち着かせる。**
    await sleep(settleMs);
    await ensureTyped(text, type, before);
  };

  /**
   * 画面が点いていることを確かめる。**消えていたら、そこで止める。**
   *
   * 消えている画面でも `uiautomator dump` は前の中身を返し、`am start` も静かに通る。
   * そのまま進めると**本当は失敗していないのに FAIL として証跡に残る** — いちばん悪い壊れ方。
   * 実機（ASUS Zenfone / Android 15）で実際に起きた（2026-09-04）。
   *
   * **こちらから勝手に点けない。**点けても鍵が掛かっていれば同じ所で止まるうえ、
   * 人の端末の状態を、頼まれていないのに変えることになる。
   */
  const assertAwake = async (): Promise<void> => {
    const power = await adbRun(['shell', 'dumpsys', 'power'], serial).catch(() => new Uint8Array());
    if (parseWakefulness(new TextDecoder().decode(power)) === 'asleep') {
      throw new AdapterError(KIND, '端末の画面が消えている。画面を点けて、ロックを解除する');
    }
  };

  const dumpHierarchy = async (): Promise<string> => {
    await adbRun(['shell', 'uiautomator', 'dump', DUMP_PATH], serial);
    return new TextDecoder().decode(await adbRun(['shell', 'cat', DUMP_PATH], serial));
  };

  const resolveAction = async (action: Action): Promise<ResolvedAction> => {
    switch (action.kind) {
      case 'tap':
        return { kind: 'tap', at: await resolveClearOfKeyboard(action.target) };
      case 'swipe':
        return {
          kind: 'swipe',
          from: await resolve(action.from),
          to: await resolve(action.to),
          durationMs: action.durationMs ?? DEFAULT_SWIPE_MS,
        };
      case 'drag':
        // **端末にはドラッグという命令が無い。**ゆっくりなぞると並べ替えになる
        // （長押ししてから動かす形）。なぞりより長くかけて、掴んだと分からせる。
        return {
          kind: 'swipe',
          from: await resolve(action.from),
          to: await resolve(action.to),
          durationMs: DRAG_MS,
        };
      case 'type':
        return action.target === undefined
          ? { kind: 'type', text: action.text }
          : { kind: 'type', text: action.text, at: await resolveClearOfKeyboard(action.target) };
      case 'key':
        return { kind: 'key', key: action.key };
      case 'launch':
        return { kind: 'launch', app: action.app, component: await resolveLaunch(action.app) };
      case 'doubleTap':
        // **黙って 1 回押しに化けさせない**（#42）。名乗っていないので、計画の段で人へ回っている。
        throw new AdapterError(
          KIND,
          'ダブルクリックはまだ送れない（この相手は名乗っていないので、ふつうはここへ来ない）',
        );
      case 'longPress':
        // **端末には長押しという命令が無い。**同じ点へ、その長さだけかけてなぞると長押しになる。
        return {
          kind: 'swipe',
          from: await resolveClearOfKeyboard(action.target),
          to: await resolveClearOfKeyboard(action.target),
          durationMs: action.durationMs ?? DEFAULT_LONG_PRESS_MS,
        };
      case 'geolocation':
        // 名乗っていないので、計画の段で人へ回っている（端末の位置は人が設定する）。
        throw new AdapterError(KIND, 'Android では位置を偽れない（端末の設定で人が行う）');
      case 'window':
        // 名乗っていないので、計画の段で人へ回っている（Android は窓を選べない）。
        throw new AdapterError(KIND, 'Android では窓を選べない');
    }
  };

  return {
    target,
    liveView,
    recording,
    get isClosed() {
      return closed;
    },

    async act(action) {
      ensureOpen();
      await assertAwake();
      const resolved = await resolveAction(action);
      const commands = inputCommands(resolved);
      if (resolved.kind === 'type' && resolved.text !== '') {
        await typeReplacing(resolved.text, commands);
        return;
      }
      for (const args of commands) {
        await adbRun(args, serial);
      }
      if (resolved.kind === 'launch') {
        await waitForFocus(resolved.component.split('/')[0] ?? resolved.app);
      }
      // 押した直後の画面は、まだ前の画面。**次の操作を送る前に落ち着かせる。**
      await sleep(settleMs);
    },

    /**
     * 端末の画面の実寸。**映像を縮めて流しているので、人が触った座標を戻すのに要る。**
     * 一度読んだら覚えておく（回転しない前提。回るなら読み直しが要る）。
     */
    async screenSize(): Promise<{ width: number; height: number }> {
      ensureOpen();
      if (cachedScreen !== undefined) return cachedScreen;
      const stdout = await adbRun(['shell', 'wm', 'size'], serial);
      const size = parseScreenSize(new TextDecoder().decode(stdout));
      if (size === undefined) {
        // 握り潰さない。**勝手な既定を返すと、見当違いの所を触る。**
        throw new AdapterError(
          KIND,
          `端末の画面の大きさを読めない（wm size の返事: ${new TextDecoder().decode(stdout)}）`,
        );
      }
      cachedScreen = { width: size.x, height: size.y };
      return cachedScreen;
    },

    /**
     * **前面に居るアプリのパッケージ**（C121）。共有の実機を別の人が使い始めていないかを、
     * コアが操作の前後で見比べる。読めなければ `undefined`（見張りの口が落ちても、操作は止めない）。
     */
    async foreground(): Promise<string | undefined> {
      ensureOpen();
      const out = await adbRun(['shell', 'dumpsys', 'window'], serial).catch(
        () => new Uint8Array(),
      );
      return parseForegroundPackage(new TextDecoder().decode(out));
    },

    /**
     * **ホーム画面（既定のランチャー）のパッケージ**（C121）。端末ごとに違うので、端末に聞く。
     * 始める前に「前面が相手でもホームでもない＝誰かが使っている最中」を見分けるのに要る。
     */
    async homeApp(): Promise<string | undefined> {
      ensureOpen();
      if (cachedHome !== undefined) return cachedHome;
      const out = await adbRun(
        [
          'shell',
          'cmd',
          'package',
          'resolve-activity',
          '--brief',
          '-a',
          'android.intent.action.MAIN',
          '-c',
          'android.intent.category.HOME',
        ],
        serial,
      ).catch(() => new Uint8Array());
      const component = parseResolvedActivity(new TextDecoder().decode(out));
      cachedHome = component?.split('/')[0];
      return cachedHome;
    },

    /**
     * **映像が黒いままの理由**（2026-12-09・主指標の計測で踏んだ）。
     *
     * FLAG_SECURE の窓が見えていると、`screencap` は空を返し（上の `screenshot`）、
     * `screenrecord` は**黒い絵を流し続ける。**映像は止まっていないので、画面には何も出なかった。
     * 人は黒い枠を見て 1 件目で止まった。**端末の窓を見れば判定できる**ので、そう言う。
     */
    async liveBlocker(): Promise<string | undefined> {
      ensureOpen();
      const windows = await adbRun(['shell', 'dumpsys', 'window'], serial).catch(
        () => new Uint8Array(),
      );
      const secure = secureWindowPackage(new TextDecoder().decode(windows));
      if (secure === undefined) return undefined;
      return `アプリ（${secure}）がこの画面の撮影を禁じている（FLAG_SECURE）ので、映像は黒いまま。端末の窓を見て判定してください`;
    },

    /**
     * **伏せる欄の枠**（2026-12-13・`# 伏せる:`）。uiautomator の bounds は端末の画素で、
     * `screencap` の絵とそのまま合う（換算なし）。名札の次の入力欄も入れる（`findFieldBounds`）。
     */
    async fieldBoxes(ref: string): Promise<FieldBoxes> {
      ensureOpen();
      const boxes = findFieldBounds(await dumpHierarchy(), ref);
      return boxes.length === 0 ? { state: 'absent' } : { state: 'found', boxes };
    },

    /** **その文字を含む部品の枠**（束 C「この欄の中に出る」）。`fieldBoxes` と同じ座標。 */
    async textBoxes(text: string): Promise<readonly Box[]> {
      ensureOpen();
      return findTextBounds(await dumpHierarchy(), text);
    },

    /** **その種類の字を除いた画面の文字**（束 C「ボタンの字は除く」）。`readAndroidScreenText` と同じ集め方。 */
    async textExcept(kind: ElementKind): Promise<string> {
      ensureOpen();
      await assertAwake();
      return screenText(await dumpHierarchy(), kind);
    },

    async observe(): Promise<Observation> {
      ensureOpen();
      // **消えた画面を「見た」ことにしない。**dump は消えていても前の中身を返す。
      await assertAwake();
      // 生のまま返す。コアは解釈しない（C24）。
      return { kind: KIND, capturedAt: now().toISOString(), raw: await dumpHierarchy() };
    },

    async screenshot(): Promise<Screenshot> {
      ensureOpen();
      const bytes = await adbRun(['exec-out', 'screencap', '-p'], serial);
      if (bytes.byteLength === 0) {
        // FLAG_SECURE の窓が見えていると screencap は黙って空を返す。**道具の不具合に見えるので、理由を言う。**
        const windows = await adbRun(['shell', 'dumpsys', 'window'], serial).catch(
          () => new Uint8Array(),
        );
        const secure = secureWindowPackage(new TextDecoder().decode(windows));
        if (secure !== undefined) {
          throw new AdapterError(
            KIND,
            `端末の画面を撮れなかった：アプリ（${secure}）がこの画面の撮影を禁じている（FLAG_SECURE）。この画面の絵は残らない`,
          );
        }
        throw new AdapterError(KIND, '端末の画面を撮れなかった（screencap が空を返した）');
      }
      return { format: 'png', bytes, capturedAt: now().toISOString() };
    },

    async close() {
      if (closed) return;
      closed = true;
      await liveView.close();
      await recProcess?.stop();
      recProcess = undefined;
    },
  };
}

/**
 * 繋いだセッションから、**画面で読める文字**を取る。
 *
 * 期待結果（「〜と表示される」）との突き合わせに使う（`createSheetCaseRunner`）。
 * **生データの形を知っているのはアダプタだけ**なので、ここに置く（コアは解釈しない・C8）。
 */
export async function readAndroidScreenText(session: TargetSession): Promise<string> {
  const observation = await session.observe();
  if (typeof observation.raw !== 'string') {
    // 握り潰さない。読めないまま空文字を返すと、期待結果が「無い」ことになり FAIL が積む。
    throw new Error('画面の生データが uiautomator の XML ではない');
  }
  return screenText(observation.raw);
}

export interface ListAndroidDevicesOptions {
  readonly runner?: CommandRunner;
  readonly adb?: string;
}

/**
 * 繋がっている端末を並べる。
 *
 * **アプリを入口にするために要る**（Issue 011 段階 3）。いまはターミナルで `adb devices` を
 * 打つしかなく、人が端末を選べない。
 *
 * **1 台も見えなくても落とさない。**選ぶ前の画面で落とすと、人は次に何をすればよいか
 * 分からなくなる（「繋いでください」と出すのは画面側の仕事）。
 */
export async function listAndroidDevices(
  options: ListAndroidDevicesOptions = {},
): Promise<AdbDevice[]> {
  const runner = options.runner ?? createNodeCommandRunner();
  const adb = options.adb ?? 'adb';
  // `-l` は付けない。要るのは serial と状態だけで、増やすと読む所も増える。
  const result = await runner.run(adb, ['devices']);
  return parseDeviceList(new TextDecoder().decode(result.stdout));
}
