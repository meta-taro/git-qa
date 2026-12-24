import type { HumanInput, SessionState } from '@git-qa/core/session';

import { attachConsoleToLog } from './console-log.js';
import { setLocale, t } from './i18n/current.js';
import { effectiveLocale, loadLocaleChoice, startLocaleSync } from './i18n/sync.js';
import { defaultStore, readSetting, writeSetting } from './setting-store.js';
import { startAppearanceSync } from './appearance.js';
import { connectionStatus, renderOnboarding } from './onboarding/index.js';
import {
  appRelease,
  fetchSetupState,
  installUpdate,
  keepLaunchAndReload,
  openDownloads,
  pickSheet,
  requestStart,
  resolveSetupUrl,
  watchLaunchUrls,
} from './setup/client.js';
import { launchParams, parseLaunchUrl, whyCannotLaunch } from './setup/launch.js';
import { readRecentSheets, rememberSheet, writeRecentSheets } from './setup/recent.js';
import { isTypingHandle, nextDrawing } from './setup/redraw.js';
import { renderSetup } from './setup/view.js';
import type { ConnectionStatus } from './onboarding/index.js';
import { MAIN_COLUMN_ID } from './columns.js';
import { renderColumns, updateColumnTexts } from './render.js';
import { installColumnResizers } from './resize.js';
import { installFolding } from './fold.js';
import { connectControl, controlUrlFromLocation, sendHumanInput } from './session/control.js';
import { handingInput, humanInputFor, nextCursor, whyCannotPlace } from './session/cursor.js';
import { applyZoom } from './live/apply-zoom.js';
import { nextZoom, sourcePixelRatio, zoomForPixels } from './live/zoom.js';
import { showStretchNote } from './live/stretch.js';
import { showInputError } from './live/input-error.js';
import { showLiveBlocked } from './live/blocked.js';
import { nextRetryMs, retryMessage } from './live/reconnect.js';
import { liveStallMessage } from './live/stall.js';
import { flashVerdict } from './session/flash.js';
import { commandForKey, shouldIgnoreKeyPress } from './session/keys.js';
import type { KeyCommand } from './session/keys.js';
import { reportDiagnostics, type DiagnosticsReport } from './session/diagnostics.js';
import {
  installEvidenceOpener,
  startMenuActions,
  tauriOpenSheetBridge,
} from './session/menu-actions.js';
import { installTextSender, updateTextSenderTexts } from './session/typing.js';
import { installDeviceTouch } from './session/touch.js';
import { installDeviceWheel } from './session/wheel.js';
import {
  installCaseFilter,
  installVerdictButtons,
  renderSession,
  showSessionError,
} from './session/view.js';
import type { CaseFilter } from './session/view.js';
import { renderCaseStrip } from './session/strip.js';
import { renderTopbar } from './topbar.js';
import { watchAgentEvents } from './agent/client.js';
import { createAgentCursor } from './agent/cursor.js';
import { createLivePlayer } from './live/player.js';
import { createImagePlayer } from './live/images.js';
import {
  liveKindFromLocation,
  targetKindFromLocation,
  liveStreamUrlFromLocation,
  openLiveStream,
  pumpLiveStream,
} from './live/stream.js';
import { mountLiveView, showDesktopNote, showLiveViewError } from './live/view.js';
import { showPointer } from './live/pointer.js';
import { watchSize } from './live/watch-size.js';
import { createWebCodecsDecoder, isLiveViewSupported } from './live/webcodecs.js';
import './styles.css';

// 【一時】どこまで動いたかを外から見るための印。原因が分かったら消す。
void fetch(
  `${new URLSearchParams(window.location.search).get('setup') ?? ''}/state?probe=top`,
).catch(() => undefined);

// **画面の中で起きたことを、Node 側のログへ流す。**
// これが無いと、映らない・動かないときに「人に聞く」しか手が無い。
void attachConsoleToLog();

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  // 握り潰さない（product-baseline §8）。index.html と食い違ったら起動時に分かるようにする。
  throw new Error('#app が index.html に無い');
}

/** 絞り込み済みの参照。**巻き上げられる関数の中からも使える**ようにするため。 */
const app: HTMLElement = root;

/** 上の帯（DESIGN.md「上の帯」）。**無くても動く**（古い index.html で開いたとき）。 */
const topbar = document.querySelector<HTMLElement>('#topbar');

/** 一覧の絞り込み。**既定は全部。** */
let caseFilter: CaseFilter = 'all';

/** 始めるときに選んだ相手と人。**実行の状態には載っていない**ので、ここで覚えて帯へ出す。 */
let chosen: { target?: string; operator?: string } = {};

/**
 * 実行中の画面を描く。**一覧・判定・映像の上の 1 行・上の帯を、同じ状態から一度に描く**
 * （どれかだけ古い、を作らない）。
 */
function paintSession(state: SessionState): void {
  document.body.dataset['stage'] = 'run';
  renderSession(app, state, { ...(cursor === undefined ? {} : { cursor }), filter: caseFilter });
  renderCaseStrip(app, state, cursor);
  if (topbar !== null) {
    renderTopbar(topbar, {
      phase: state.phase,
      ...(state.sheetPath === undefined ? {} : { sheetPath: state.sheetPath }),
      ...chosen,
      cases: state.cases,
    });
  }
}

// 描く前に言語を決める。決める前に描くと、一瞬だけ別の言語が出る。
setLocale(effectiveLocale(loadLocaleChoice(defaultStore()), navigator.languages));

/** 実行の状態。**打鍵と、人が端末を触る操作の両方がここを見る。** */
let latest: SessionState | undefined;

/**
 * 画面の中の様子。**「映っていますか」と人に聞かないと分からない状態を減らす。**
 * 診断の口（`<controlUrl>/diag`）へ定期的に置く。
 */
const diagnostics: {
  decoded: number;
  drawn: number;
  bytes: number;
  lastError?: string;
  canDecode?: boolean;
  canvas?: { width: number; height: number };
  decodeError?: string;
  codec?: string;
  lastFrameAt?: number;
} = { decoded: 0, drawn: 0, bytes: 0 };

/** いま動いている再生。診断で中の様子を読むために持っておく。 */
let livePlayer:
  { readonly stats: { error: string | undefined; codec: string | undefined } } | undefined;

/**
 * いま見ているケース。**実行の進行とは別のカーソル**（Issue 013）。
 * 戻って置き直せるようにするために持つ。
 */
let cursor: number | undefined;

/** いま出ている案内の段階。言語が変わったときに描き直すために覚えておく。 */
let onboarding: ConnectionStatus = 'disconnected';

renderColumns(root);
// **帯は繋がる前から出す。**出ていないと、繋がった後にだけ窓の形が変わる。
if (topbar !== null) renderTopbar(topbar, { phase: 'setup' });
// 区切りは、カラムを描いた後に差し込む（描き直すと消えるため）。
installColumnResizers(root);
/**
 * **脇を畳んで、映像に幅を返す**（外部レビュー meta-taro/git-qa#17）。
 *
 * > この時点で画素の 3 分の 1 以上が捨てられていて、あとからいくら拡大しても戻りません。
 *
 * 畳むと枠の大きさが変わるので、**矢印を指し直す**（#15 と同じ理由。
 * 置き直す口は状態が届いたときだけ通るので、ここから呼ばないとずれたまま残る）。
 */
installFolding(root, defaultStore(), () => {
  showPointer(root, latest?.pointing);
});
// 外観の切り替えはメニューから（`src-tauri/src/menu.rs`）。**画面には部品を置かない。**
void startAppearanceSync().catch((error: unknown) => {
  console.error('[appearance] メニューと繋がらない', error);
});

/**
 * 言語が変わったときに、いま出ているものを書き直す。
 *
 * **カラムは作り直さない。**作り直すと、見ている映像（canvas）が消える。
 */
const redrawTexts = (): void => {
  updateColumnTexts(root);
  updateTextSenderTexts(root);
  if (latest !== undefined) {
    paintSession(latest);
    return;
  }
  renderOnboarding(root, onboarding);
};

// 検証シートを開く道もメニューから（Issue 011）。**開くファイルの場所は画面が持っている。**
void startMenuActions({
  sheetPath: () => latest?.sheetPath,
  onError: (message) => {
    showSessionError(root, message);
  },
}).catch((error: unknown) => {
  console.error('[menu] メニューと繋がらない', error);
});

// 言語の切り替えもメニューから。**OS に従うだけだと、使う人が選べない。**
void startLocaleSync({
  onChange: (locale) => {
    setLocale(locale);
    redrawTexts();
  },
}).catch((error: unknown) => {
  console.error('[i18n] メニューと繋がらない', error);
});

/**
 * 端末に繋いでいるときだけ、中央カラムを映像に差し替える。
 *
 * **繋いでいないのに空の枠を出さない。**映らないのか繋いでいないのかが人に分からなくなる。
 */
/**
 * 「描けていない」と言うまでの間。**短くしすぎない** ——
 * 最初の 1 枚は相手が絵を出すまで来ないので、急かすと誤報になる。
 */
const LIVE_STALL_MS = 8_000;

async function startLiveView(
  container: HTMLElement,
  url: string,
  /** 映像の種類。**実行器が知らせたものを優先する**（起動時のクエリは入口が 1 つのときだけ）。 */
  told: 'h264' | 'images' | undefined,
  onCanvas: (canvas: HTMLCanvasElement) => void,
): Promise<void> {
  // 映像を出す前に案内を片付ける。**残すと映像の上に説明が重なる。**
  onboarding = 'running';
  renderOnboarding(container, onboarding);

  // **相手によって映像の形が違う。**Android は H.264、ウェブはブラウザの画像 1 枚ずつ（C54）。
  const kind = told ?? liveKindFromLocation(window.location.search);

  if (kind === 'h264') {
    diagnostics.canDecode = await isLiveViewSupported();
    if (diagnostics.canDecode !== true) {
      // engine ごとに違う（macOS の WebKit で実際に落ちた・ADR 0002）。黙って空の枠にしない。
      throw new Error(t('live.unsupported'));
    }
  }

  // 実寸は最初の絵が来た時点で合わせ直す（view.ts）。ここは仮の大きさ。
  const surface = mountLiveView(container, { width: 1080, height: 2220 });
  onCanvas(surface.canvas);
  // **できないことを、できるふりで隠さない**（相手がデスクトップのときだけ・C57）。
  showDesktopNote(container, targetKindFromLocation(window.location.search));

  const drew = (frame: Parameters<typeof surface.draw>[0]): void => {
    diagnostics.decoded += 1;
    surface.draw(frame);
    diagnostics.drawn += 1;
    diagnostics.lastFrameAt = Date.now();
    diagnostics.canvas = { width: surface.canvas.width, height: surface.canvas.height };
  };

  const player =
    kind === 'images'
      ? createImagePlayer({
          decode: (bytes) =>
            createImageBitmap(new Blob([bytes as BlobPart], { type: 'image/jpeg' })),
          onFrame: drew,
          // **黙って捨てない。**1 枚描けなかった理由は、後から原因を絞るのに要る。
          onError: (message) => console.error('[git-qa] 絵を描けなかった', message),
        })
      : createLivePlayer({ createDecoder: createWebCodecsDecoder, onFrame: drew });

  if (kind === 'h264') livePlayer = player as ReturnType<typeof createLivePlayer>;

  /**
   * **届いているのに描けていないなら、そう言う**（meta-taro/git-qa#18）。
   *
   * 種類を取り違えて JPEG を H.264 の復号器へ流し込んでいたとき、
   * **例外も記録も出ず、ただ真っ白**になった。**黙って白くしない。**
   */
  window.setTimeout(() => {
    const said = liveStallMessage({ bytes: diagnostics.bytes, drawn: diagnostics.drawn, kind });
    if (said === undefined) return;
    diagnostics.lastError = said;
    showLiveViewError(container, said);
  }, LIVE_STALL_MS);

  // 受け取ったバイト数を数える。**0 なら橋まで届いていない**（画面の問題ではない）。
  const counted = (await openLiveStream(url)).pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        diagnostics.bytes += chunk.length;
        controller.enqueue(chunk);
      },
    }),
  );
  await pumpLiveStream(counted, player);
}

const liveUrl = liveStreamUrlFromLocation(window.location.search);
const controlUrl = controlUrlFromLocation(window.location.search);

/**
 * 端末に繋がったら、映像と実行状態を出す。
 *
 * **入口が 2 つある。**起動時に URL で渡される場合（`pnpm run:sheet`）と、
 * 画面で選んで始めた場合（`pnpm app`・Issue 011 段階 3）。**どちらも同じ道を通す。**
 */
/** 何回続けて切れたか。**繋がったら 0 に戻す**（間を空けるのは、続けて失敗するときだけ）。 */
let liveRetries = 0;

const startSession = (
  live: string,
  control: string | undefined,
  kind?: 'h264' | 'images',
): void => {
  onboarding = 'running';
  renderOnboarding(root, onboarding);

  startLiveView(root, live, kind, (canvas) => {
    // 繋がった。**続けて失敗したときだけ間を空ける**ので、ここで数を戻す。
    liveRetries = 0;
    // **人が端末を触れるようにする**（Issue 013）。実行に繋がっているときだけ。
    if (control === undefined) return;
    const send = (input: HumanInput): void => {
      sendHumanInput(control, input).catch((error: unknown) => {
        showSessionError(root, error instanceof Error ? error.message : String(error));
      });
    };
    installDeviceTouch({
      canvas,
      state: () => latest,
      send,
      // **捨てた理由を残す。**「押しても反応しない」を、次は 1 行で切り分けられるように。
      onIgnored: (reason) => console.warn('[git-qa] 押した操作を送らなかった:', reason),
    });
    // **長い画面の下を見られるようにする。**タップとなぞるだけでは届かない。
    installDeviceWheel({
      canvas,
      state: () => latest,
      send,
      onIgnored: (reason) => console.warn('[git-qa] 回した操作を送らなかった:', reason),
    });
  }).catch((error: unknown) => {
    /**
     * **切れたら、繋ぎ直す**（外部レビュー meta-taro/git-qa#33）。
     *
     * > Load failed になりましたね。**このとき再接続みたいな案内がないのと、殺風景です。**
     *
     * 出ていたのは `Load failed` の 4 文字だけだった。
     * **何が切れたのかと、次に何が起きるか**を書き、**自分で繋ぎ直す。**
     * 開発モードでは Vite の再読み込みで毎回踏むので、ここが黙ると毎回人が困る。
     */
    const reason = error instanceof Error ? error.message : String(error);
    console.error('[live-view]', error);
    diagnostics.lastError = reason;

    const wait = nextRetryMs(liveRetries);
    liveRetries += 1;
    showLiveViewError(root, retryMessage(reason, wait));
    window.setTimeout(() => {
      startSession(live, control, kind);
    }, wait);
  });

  if (control === undefined) return;
  startControl(control);
};

// 繋がっていないときは、**次にやること**を中央に出す（Issue 011）。
onboarding = connectionStatus({
  ...(liveUrl === undefined ? {} : { liveUrl }),
  ...(controlUrl === undefined ? {} : { controlUrl }),
});
renderOnboarding(root, onboarding);

if (liveUrl !== undefined) {
  startSession(liveUrl, controlUrl);
} else {
  /**
   * 端末とシートを選んで始める（Issue 011 段階 3）。
   *
   * **入口の URL は 2 通りで来る。**開発中は `?setup=`、配布物ではアプリに聞く
   * （`.app` を叩いたときはクエリが付かない）。
   */
  void (async () => {
    let url: string | undefined;
    try {
      url = await resolveSetupUrl(window.location.search, {
        // **10 秒待っても起きなければ、理由の候補を出して待ち続ける**（2026-11-10・Windows の席で踏んだ）。
        onWait: () => showLiveViewError(app, t('setup.hostLate')),
      });
    } catch (error: unknown) {
      // **起こせなかった理由を画面に出す。**黙って空の画面を出さない。
      showLiveViewError(app, error instanceof Error ? error.message : String(error));
      return;
    }
    if (url === undefined) return;

    const setupUrl = url;
    /**
     * **エージェントの専用カーソル**（C120）。入口の口に繋ぎ、届いた指示を順に動かす。
     * 実行へ移っても同じページなので、線はそのまま生きる。
     */
    const agentCursor = createAgentCursor({ doc: document, win: window, t });
    watchAgentEvents(setupUrl, (command) => agentCursor.run(command));
    /** 人が自分で選んだ検証シート。一覧に無くてもこれで始められる。 */
    let pickedSheet: string | undefined;
    /**
     * 最近開いた検証シート。**ホームの下を漁るのをやめた代わりの口。**
     * 探索が届くのは専用の置き場と作業ディレクトリだけなので、ここから足す。
     */
    let recentSheets = readRecentSheets(defaultStore());
    /** 置いた人のハンドル。**覚えておく**（毎回打たせない）。 */
    let operator = readSetting('git-qa.operator', defaultStore()) ?? '';
    /** 見るウェブページ。**覚えておく**（毎回打たせない）。 */
    let webUrl = readSetting('git-qa.webUrl', defaultStore()) ?? '';
    /** 見るブラウザ。**覚えておく。** */
    let browser = readSetting('git-qa.browser', defaultStore()) ?? 'chrome';
    /** 名前の無いブラウザの場所。**覚えておく**（毎回打たせない）。 */
    let browserPath = readSetting('git-qa.browserPath', defaultStore()) ?? '';
    /** 見るデスクトップアプリの名前。**覚えておく。** */
    let appName = readSetting('git-qa.appName', defaultStore()) ?? '';
    /**
     * 実行へ移ったか。**取りに行く処理が同時に 2 本走ると、映像が二重に立ち上がる**
     * （実機で画面が 2 つ縦に並んだ）。
     */
    let started = false;
    /**
     * 前に描いた内容。**変わっていないなら描き直さない。**
     * 判断は `setup/redraw.ts` にある（ここは配線なので検査していない）。
     */
    let lastDrawn = '';
    /**
     * 始めようとして断られた理由。**押した所へ返す。**
     *
     * 2026-09-06、押しても開始されない、と人が指摘した。理由は出ていたが、
     * **押したボタンから遠い「判定」の欄**に `実行を始められなかった: 400` と出ていた。
     * 押した本人が見ている所は、押したボタンの周りしかない。
     */
    let startError: string | undefined;

    // **版は 1 度だけ聞く。**毎回聞いても答えは変わらない。
    const release = await appRelease();

    /** 「これで始めてくれ」。**押しても、外から呼ばれても、同じ道を通す。** */
    const begin = (params: Parameters<typeof requestStart>[1] & { operator: string }): void => {
      // **帯へ出すために覚える。**実行の状態は、選んだ相手と人を運ばない。
      chosen = { target: params.serial.replace(/^app:/, ''), operator: params.operator };
      // **開いたものを覚える。**次からは探索に頼らずここへ出す。
      recentSheets = rememberSheet(recentSheets, params.sheetPath);
      writeRecentSheets(defaultStore(), recentSheets);
      // もう一度押したなら、前の理由は消す。**古い理由が残ると、直ったのか分からない。**
      startError = undefined;
      requestStart(setupUrl, params).catch((error: unknown) => {
        // **押した所へ返す。**「判定」の欄に出しても、押した人は見ていない。
        startError = error instanceof Error ? error.message : String(error);
        lastDrawn = '';
        void tick();
      });
    };

    /** 状態が続けて読めなかった回数と、最後の理由。**3 回続いたら理由を画面に出す**（2026-11-10）。 */
    let unreadable = 0;
    let unreadableWhy = '';
    const tick = async (): Promise<void> => {
      const state = await fetchSetupState(setupUrl, fetch, (reason) => {
        unreadableWhy = reason;
      });
      if (state === undefined) {
        unreadable += 1;
        // 入口は開いたのに状態が読めない。**黙って「はじめかた」に留まらない。**
        if (unreadable >= 3 && !started) {
          showLiveViewError(app, t('setup.stateUnreadable', { reason: unreadableWhy }));
        }
        return;
      }
      unreadable = 0;

      if (state.phase === 'running' && state.liveUrl !== undefined) {
        window.clearInterval(poll);
        if (started) return;
        started = true;
        renderSetup(app, state, { onStart: () => undefined });
        startSession(state.liveUrl, state.controlUrl, state.liveKind);
        return;
      }

      // **ハンドルを打っている最中は描き直さない。**入力欄が作り直されてフォーカスが飛ぶ。
      const shape = nextDrawing(state, pickedSheet, lastDrawn, isTypingHandle(document));
      if (shape === undefined) return;
      lastDrawn = shape;

      // 断られた理由は、実行器の状態ではなくこちらが持っている。**同じ画面に載せる。**
      const shown = startError === undefined ? state : { ...state, error: startError };

      if (topbar !== null) {
        renderTopbar(topbar, { phase: 'setup', ...(operator === '' ? {} : { operator }) });
      }
      // **準備の間は、空の脇を畳む。**一覧も判定もまだ無いので、準備の画面に幅を渡す。
      document.body.dataset['stage'] = 'setup';
      renderSetup(app, shown, {
        ...(release === undefined ? {} : { release }),
        onDownloads: () => void openDownloads(),
        // **アプリの中に居るときだけ、その場で入れられる**（C124）。ブラウザで開いた画面は配布ページへ。
        ...('__TAURI_INTERNALS__' in window ? { onInstallUpdate: installUpdate } : {}),
        ...(pickedSheet === undefined ? {} : { pickedSheet }),
        recentSheets,
        operator,
        webUrl,
        onOperatorChange: (handle) => {
          operator = handle;
          writeSetting('git-qa.operator', handle, defaultStore());
        },
        onWebUrlChange: (url) => {
          webUrl = url;
          writeSetting('git-qa.webUrl', url, defaultStore());
        },
        browser,
        onBrowserChange: (chosen) => {
          browser = chosen;
          writeSetting('git-qa.browser', chosen, defaultStore());
        },
        browserPath,
        onBrowserPathChange: (path) => {
          browserPath = path;
          writeSetting('git-qa.browserPath', path, defaultStore());
        },
        appName,
        onAppNameChange: (name) => {
          appName = name;
          writeSetting('git-qa.appName', name, defaultStore());
        },
        onStart: begin,
        onPickSheet: () => {
          void pickSheet()
            .then((chosen) => {
              if (chosen === undefined) return;
              pickedSheet = chosen;
              void tick();
            })
            .catch((error: unknown) => {
              showSessionError(app, error instanceof Error ? error.message : String(error));
            });
        },
      });
    };

    /**
     * **ウィンドウが完全に隠れると、macOS が画面の時計を止める。**
     * 止まっている間に実行が始まっていても気づけないので、**戻ってきたら取り直す。**
     */
    const resync = (): void => {
      if (document.visibilityState === 'visible') void tick();
    };
    document.addEventListener('visibilitychange', resync);
    window.addEventListener('focus', resync);

    const poll = window.setInterval(() => {
      void tick();
    }, 1000);

    // 最初の 1 回は待たずに出す。**開いた直後に空の画面を見せない。**
    await tick();

    /**
     * **外から呼ばれた起動**（C112）。`git-qa://run?sheet=…&case=…&target=…` で、
     * 漏れを並べる側の道具がシートとケースを指して呼ぶ。
     *
     * **相手とハンドルが揃っていれば、押さずに始める** —— 呼んだ側でアイコンを押したのが、
     * その人の「始める」。揃っていなければ、シートだけ選んだ状態で止めて理由を出す。
     * **判断（読み方・始められるか）は `setup/launch.ts`**にあり、そちらは検査してある。ここは配線。
     */
    const launch = (raw: string): void => {
      if (started) {
        // 走っている最中は断る（入口が 409 を返す）。**走り終えて映像を出したままなら、開き直して受ける。**
        if (latest?.phase !== 'finished') {
          showSessionError(app, t('setup.launch.busy'));
          return;
        }
        if (!keepLaunchAndReload(raw))
          showSessionError(app, t('setup.launch.bad', { message: raw }));
        return;
      }
      const parsed = parseLaunchUrl(raw);
      if (!parsed.ok) {
        startError = t('setup.launch.bad', { message: parsed.reason });
        lastDrawn = '';
        void tick();
        return;
      }
      const { request } = parsed;
      pickedSheet = request.sheetPath;
      // 相手は欄にも写す。**自動で始められなかったとき、人が押すだけで済むように。**
      if (request.target !== undefined && /^https?:\/\//.test(request.target)) {
        webUrl = request.target;
        writeSetting('git-qa.webUrl', webUrl, defaultStore());
      } else if (request.target?.startsWith('app:') === true) {
        appName = request.target.slice(4);
        writeSetting('git-qa.appName', appName, defaultStore());
      }
      const why = whyCannotLaunch(request, operator);
      startError = why === undefined ? undefined : t(why);
      lastDrawn = '';
      const params = launchParams(request, { operator, browser, browserPath });
      if (params !== undefined) begin(params);
      void tick();
    };
    void watchLaunchUrls(launch).catch((error: unknown) => {
      console.error('[launch] 外からの起動を受けられない', error);
    });
  })();
}

/**
 * 実行器（Node）と繋ぐ。左右のカラムが実行の状態になる。
 *
 * **ここは配線なので検査していない。**判断のある所（キーの割り当て・状態の描き方・
 * 届いたものの検証）は `session/` にあり、そちらは検査してある。
 */
function startControl(controlUrl: string): void {
  // 画面の中の様子を置き続ける。**繋がっていない / 復号で落ちている / 描いているが見えない**
  // のどれなのかを、人に聞かずに切り分けられるようにする。
  setInterval(() => {
    const report: DiagnosticsReport = {
      decoded: diagnostics.decoded,
      drawn: diagnostics.drawn,
      bytes: diagnostics.bytes,
      href: window.location.href,
      ...(diagnostics.canDecode === undefined ? {} : { canDecode: diagnostics.canDecode }),
      // **復号器が落ちた理由を外へ出す。**握り潰すと、真っ黒の原因が分からない。
      ...(livePlayer?.stats.error === undefined ? {} : { decodeError: livePlayer.stats.error }),
      ...(livePlayer?.stats.codec === undefined ? {} : { codec: livePlayer.stats.codec }),
      ...(diagnostics.lastFrameAt === undefined ? {} : { lastFrameAt: diagnostics.lastFrameAt }),
      ...(diagnostics.canvas === undefined ? {} : { canvas: diagnostics.canvas }),
      ...(diagnostics.lastError === undefined ? {} : { lastError: diagnostics.lastError }),
    };
    void reportDiagnostics(controlUrl, report);
  }, 2000);

  /** 前に見ていた打鍵待ちのケース。カーソルを追従させるかの判断に使う。 */
  let previousAwaiting: number | undefined;
  /** 出した理由。同じものを何度も出さない。 */
  let liveErrorShown: string | undefined;

  connectControl({
    url: controlUrl,
    onState: (state) => {
      latest = state;
      // **映像が止まった理由を画面へ出す。**黙って真っ黒にしない（実機で踏んだ）。
      if (state.liveError !== undefined && state.liveError !== liveErrorShown) {
        liveErrorShown = state.liveError;
        showLiveViewError(app, t('live.error', { message: state.liveError }));
      }
      /**
       * **触ったのに届かなかった理由を、画面へ出す**（外部レビュー meta-taro/git-qa#33）。
       *
       * 実行器は端末へ出していた。**端末は人の画面ではない。**
       * 届くようになったら消える（状態から消えるので、そのまま渡す）。
       */
      showInputError(app, state.inputError);
      // **黒いまま流れている理由**（FLAG_SECURE・2026-12-09）。枠は消さず、下に置く。映せたら消える。
      showLiveBlocked(app, state.liveBlocked);
      // 打鍵待ちが進んだら、見ている所も追いかける（戻って見ている最中は動かさない）。
      if (cursor === undefined || cursor === previousAwaiting) cursor = state.awaiting;
      // **「ここ」と指す**（要望シート No.1）。AI が触った場所を、映像の上に出す。
      showPointer(app, state.pointing);
      // **指す場所が変わったら、寄る先も変わる。**拡大しているときだけ当て直す。
      if (zoom > 1) applyZoom(app, zoom, state.pointing);
      previousAwaiting = state.awaiting;
      paintSession(state);
    },
  });

  /** 走り終わったケースだけを行き来する（動かし方は `session/cursor.ts`）。 */
  const move = (step: -1 | 1): void => {
    const state = latest;
    if (state === undefined) return;
    const next = nextCursor(state.cases, cursor, state.awaiting, step);
    if (next === undefined) return;
    cursor = next;
    paintSession(state);
  };

  /** いまの拡大の段。**等倍から始める。** */
  let zoom = 1;

  /**
   * **枠が変わったら、指し直す**（外部レビュー meta-taro/git-qa#15）。
   *
   * > 窓を横に広げたり縮めたりすると、矢印が指していた場所からずれます。
   *
   * 矢印は**そのときの枠**から画素位置を出して置くので、枠が変われば置き直しが要る。
   * 上の `showPointer` は**状態が届いたときだけ**通る ——
   * **判定を待っている間は状態が来ない。**待っている間に窓を変えると、ずれたまま残っていた。
   *
   * 見張るのは窓ではなく**映像のカラム**。カラムの区切りを動かしても枠は変わるのに、
   * そちらは `resize` では拾えない。
   */
  watchSize(app.querySelector(`[data-column-id="${MAIN_COLUMN_ID}"]`) ?? app, () => {
    showPointer(app, latest?.pointing);
    if (zoom > 1) applyZoom(app, zoom, latest?.pointing);
    // 枠が変われば、相手の画素との比も変わる（脇を畳めば増える・#17）。
    tellIfStretched();
  });

  /**
   * いま、**相手の 1 画素が画面の何画素で出ているか**（外部レビュー #17）。
   *
   * 取り込んだ絵の幅は canvas の実寸、出ている幅は枠の中で `contain` した結果。
   * **測れないなら undefined。**当てずっぽうの数を出すくらいなら黙る。
   */
  const measureLive = ():
    { shownWidth: number; sourceWidth: number; devicePixelRatio: number } | undefined => {
    const canvas = app.querySelector<HTMLCanvasElement>('.live-canvas');
    if (canvas === null) return undefined;

    const box = canvas.getBoundingClientRect();
    if (box.width <= 0 || canvas.width <= 0 || canvas.height <= 0) return undefined;

    // `object-fit: contain` の結果。**箱の幅ではない**（#16 で踏んだ所）。
    const fit = Math.min(box.width / canvas.width, box.height / canvas.height);
    return {
      /**
       * **拡大していない状態の幅**を返す。
       *
       * `getBoundingClientRect` は**変形後**の箱を返すので、
       * そのまま倍率を掛けると**二重に掛かる** —— 1 対 1 にしたのに
       * 「1.7 画素で出しています」と言っていた（2026-09-15 に実物で踏んだ）。
       */
      shownWidth: (canvas.width * fit) / zoom,
      sourceWidth: canvas.width,
      devicePixelRatio: window.devicePixelRatio,
    };
  };

  /**
   * **引き伸ばしているなら、そう言う**（外部レビュー #17）。
   *
   * > いまは押せてしまうので「効かない道具」に見えます。
   */
  const tellIfStretched = (): void => {
    const seen = measureLive();
    showStretchNote(
      app,
      seen === undefined ? undefined : sourcePixelRatio({ ...seen, scale: zoom }),
    );
  };

  /** 打鍵とクリックで、まったく同じ道を通す。 */
  const place = (command: KeyCommand): void => {
    if (command.kind === 'prev' || command.kind === 'next') {
      move(command.kind === 'prev' ? -1 : 1);
      return;
    }

    /**
     * **映像を拡大する**（外部レビュー meta-taro/git-qa#13）。
     *
     * > 見えない画面で押す `D` は、**AI の判定を追認しただけ**になりかねません。
     *
     * 寄る先は**AI が最後に指した場所**。人が探して動かす手間を作らない。
     */
    if (command.kind === 'zoom') {
      zoom = command.by === 0 ? 1 : nextZoom(zoom, command.by);
      applyZoom(app, zoom, latest?.pointing);
      tellIfStretched();
      return;
    }

    /**
     * **相手の画素と 1 対 1 で見る**（外部レビュー meta-taro/git-qa#17）。
     *
     * > 倍率を上げていく形ではなく、「相手の画素と 1 対 1」を狙えると分かりやすいです。
     *
     * 枠に合わせる（`0`）とは狙いが別。**細部を、本物の画素で見るための口。**
     */
    if (command.kind === 'zoomPixels') {
      const seen = measureLive();
      zoom = seen === undefined ? 1 : zoomForPixels(seen);
      applyZoom(app, zoom, latest?.pointing);
      tellIfStretched();
      return;
    }

    /**
     * **止めるのは判定ではない**（2026-09-11・鑑賞モード）。
     *
     * 走っていないケースを見ていても止められる。**止めたいときに止まらない**のが
     * いちばん困るので、置けるかどうかの検査を通さない。光らせもしない。
     */
    if (command.kind === 'stop') {
      const at = latest?.awaiting ?? cursor;
      const input = humanInputFor(command, at);
      if (input === undefined) return;
      sendHumanInput(controlUrl, input).catch((error: unknown) => {
        showSessionError(app, error instanceof Error ? error.message : String(error));
      });
      return;
    }

    /**
     * **人の番**（C147）。Space は「済んだ」として待っている件へ送り、判定のキーは理由を出して送らない。
     * 置いた合図は光らせない（判定を置いたのではない）。
     */
    const hand = latest === undefined ? undefined : handingInput(command, latest);
    if (hand !== undefined) {
      if ('error' in hand) {
        showSessionError(app, hand.error);
        return;
      }
      sendHumanInput(controlUrl, hand.send).catch((error: unknown) => {
        showSessionError(app, error instanceof Error ? error.message : String(error));
      });
      return;
    }

    // **見ているケースへ置く。**戻って直しているなら、そのケースが相手になる。
    const caseNo = cursor ?? latest?.awaiting;
    const input = humanInputFor(command, caseNo);
    if (input === undefined) return;

    /**
     * **置けないなら、置いた合図を出さない。**
     *
     * 実行器はまだ走っていないケースへの判定を捨てる。ところが画面は光っていたので、
     * **置いていないのに置いたと見えていた**（2026-09-07）。黙って捨てるより悪い。
     */
    const cannot = whyCannotPlace(latest?.cases ?? [], caseNo, latest?.phase ?? 'running');
    if (cannot !== undefined) {
      showSessionError(app, cannot);
      return;
    }

    /**
     * **撮れるのは、いま待っているケースだけ**（C138）。戻って見ている済みのケースの画面は、
     * もう相手に無い。実行器も捨てるので、ここで理由を出す（黙って捨てるより悪い）。
     */
    if (command.kind === 'shot') {
      if (caseNo !== latest?.awaiting) {
        showSessionError(app, t('verdict.shotNotNow'));
        return;
      }
      sendHumanInput(controlUrl, input).catch((error: unknown) => {
        showSessionError(app, error instanceof Error ? error.message : String(error));
      });
      return;
    }

    // **押した直後に、置いたものを前面へ出す。**押し間違いに気づけるのはここだけ。
    flashVerdict(app, command.kind === 'advance' ? 'AUTO_PASS' : command.humanResult);

    sendHumanInput(controlUrl, input).catch((error: unknown) => {
      showSessionError(app, error instanceof Error ? error.message : String(error));
    });
  };

  window.addEventListener('keydown', (event) => {
    // **文字を打っている最中の `d` を、判定にしない。**
    if (shouldIgnoreKeyPress(event.target)) return;
    const command = commandForKey(event);
    if (command === undefined) {
      // 押しっぱなしの Space は判定にしないが、ページを送らせもしない。
      if (event.repeat && event.key === ' ') event.preventDefault();
      return;
    }
    event.preventDefault();
    place(command);
  });

  // 端末へ文字を送る欄。**日本語は送れない**ので、そのときは理由を出す。
  installTextSender(app, {
    onSend: (text) => {
      const caseNo = cursor ?? latest?.awaiting;
      if (caseNo === undefined) return;
      sendHumanInput(controlUrl, { kind: 'text', caseNo, text }).catch((error: unknown) => {
        showSessionError(app, error instanceof Error ? error.message : String(error));
      });
    },
    onError: (message) => {
      showSessionError(app, message);
    },
  });

  // **打鍵だけにしない。**初めて触る人は、どのキーが何をするか知らない。
  const onButton = (key: string): void => {
    const command = commandForKey({ key });
    if (command !== undefined) place(command);
  };
  installVerdictButtons(app, onButton);
  // 証跡を書いた場所を、アプリの中から開ける（2026-11-07）。
  installEvidenceOpener(app, {
    bridge: tauriOpenSheetBridge(),
    onError: (message) => {
      showSessionError(app, message);
    },
  });
  // 帯の「止める」も同じ道を通す。
  if (topbar !== null) installVerdictButtons(topbar, onButton);
  installCaseFilter(app, (filter) => {
    caseFilter = filter;
    if (latest !== undefined) paintSession(latest);
  });
}
