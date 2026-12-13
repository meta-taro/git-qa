import { localHttpUrlFromLocation } from '../local-url.js';
import { foldDownload } from './update.js';
import type { InstallProgress } from './update.js';

/**
 * 入口サーバ（`@git-qa/host`）との線。
 *
 * **状態は取りに行く（polling）。**選ぶ画面は遅れに厳しくないので、
 * 仕掛けを増やすより取りに行くほうが部品が少なくて済む。
 */

export interface SetupDevice {
  readonly serial: string;
  readonly state: string;
}

/** `'done'` は**走り終えた**（外部レビュー meta-taro/git-qa#5）。次を始められる。 */
export type SetupPhase = 'idle' | 'starting' | 'running' | 'done' | 'failed';

/**
 * 途中で止まった実行（2026-09-12・人の指示）。
 *
 * **どこまで人が見て置いたか**を添える。選ぶときに、いちばん知りたいのがそこ。
 */
export interface SetupResumable {
  readonly runId: string;
  readonly sheetPath: string;
  readonly startedAt: string;
  readonly cases: number;
  readonly placed: number;
}

export interface SetupState {
  readonly phase: SetupPhase;
  readonly devices: readonly SetupDevice[];
  readonly sheets: readonly string[];
  /** 途中で止まった実行。**古い実行器と繋いだときは持たない。** */
  readonly resumable?: readonly SetupResumable[];
  /** 端末の一覧を取れなかった理由（`adb` が入っていない機械では普通に起きる）。 */
  readonly deviceError?: string;
  readonly liveUrl?: string;
  readonly controlUrl?: string;
  /** 流れてくる映像の種類。**画面側では決められない**ので、実行器が知らせる（C54）。 */
  readonly liveKind?: 'h264' | 'images';
  readonly error?: string;
  /**
   * **新しい版が出ている**（2026-09-18）。
   *
   * 2 日で 10 本出した。**受け取る側は、出たことを知る手段を持っていなかった。**
   * **勝手に入れ替えない。**出ていることを言うだけ。
   */
  readonly update?: { readonly version: string; readonly url: string };
  /** **確かめた上で**新しい版は無い。無いときは「分からない」（2026-11-10）。 */
  readonly upToDate?: true;
}

const PHASES: readonly SetupPhase[] = ['idle', 'starting', 'running', 'done', 'failed'];

/** `?setup=<url>` から読む。規則は映像・制御と同じ。 */
export function setupUrlFromLocation(search: string): string | undefined {
  return localHttpUrlFromLocation(search, 'setup');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

function parseSetupState(raw: unknown): SetupState | undefined {
  if (!isRecord(raw)) return undefined;
  const phase = raw['phase'];
  if (typeof phase !== 'string' || !(PHASES as readonly string[]).includes(phase)) return undefined;

  const devices = Array.isArray(raw['devices'])
    ? raw['devices'].filter(
        (item): item is SetupDevice =>
          isRecord(item) && typeof item['serial'] === 'string' && typeof item['state'] === 'string',
      )
    : [];

  const text = (key: string): string | undefined =>
    typeof raw[key] === 'string' ? raw[key] : undefined;

  /**
   * 途中で止まった実行。**形のおかしいものは落とす。**
   * 当て推量で「4 件置いた」と出すと、人がそれを見て選ぶことになる。
   */
  const count = (value: unknown): value is number =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0;
  const resumable = Array.isArray(raw['resumable'])
    ? raw['resumable'].filter(
        (item): item is SetupResumable =>
          isRecord(item) &&
          typeof item['runId'] === 'string' &&
          typeof item['sheetPath'] === 'string' &&
          typeof item['startedAt'] === 'string' &&
          count(item['cases']) &&
          count(item['placed']),
      )
    : undefined;

  /**
   * 新しい版のお知らせ。**両方そろっていなければ受け取らない** ——
   * 版だけでは行き先が無く、行き先だけでは何の版か分からない。
   */
  const said = raw['update'];
  const update =
    isRecord(said) && typeof said['version'] === 'string' && typeof said['url'] === 'string'
      ? { version: said['version'], url: said['url'] }
      : undefined;

  const kind = text('liveKind');
  const liveKind = kind === 'h264' || kind === 'images' ? kind : undefined;

  return {
    phase: phase as SetupPhase,
    devices,
    sheets: asStrings(raw['sheets']),
    ...(text('liveUrl') === undefined ? {} : { liveUrl: text('liveUrl') as string }),
    /**
     * **映像の種類は、実行器が知らせる**（C54・meta-taro/git-qa#18）。
     *
     * ここで写し忘れていたので、画面は既定の `h264` で復号器を作り、
     * **JPEG を H.264 として流し込んでいた** —— 例外も出ず、記録にも何も出ず、
     * **ただ真っ白**になる。画面から始めた人だけが踏んでいた（CLI は URL に乗っている）。
     *
     * **知らない名前は受け取らない。**当て推量で選ぶと、また黙って白くなる。
     */
    ...(liveKind === undefined ? {} : { liveKind }),
    ...(text('controlUrl') === undefined ? {} : { controlUrl: text('controlUrl') as string }),
    ...(text('error') === undefined ? {} : { error: text('error') as string }),
    ...(text('deviceError') === undefined ? {} : { deviceError: text('deviceError') as string }),
    ...(resumable === undefined ? {} : { resumable }),
    ...(update === undefined ? {} : { update }),
    ...(raw['upToDate'] === true ? { upToDate: true as const } : {}),
  };
}

/**
 * いまの状態を読む。**読めなければ `undefined`。**
 * 落とさないのは、入口サーバが立ち上がる前でも画面を出したいため。
 */
export async function fetchSetupState(
  url: string,
  fetchImpl: typeof fetch = fetch,
  /**
   * 読めなかった理由を知らせる口（2026-11-10・Windows の席で踏んだ）。
   * 読めないと画面は黙って「はじめかた」に留まっていたので、理由を人に見せられる形にする。
   */
  onProblem?: (reason: string) => void,
): Promise<SetupState | undefined> {
  try {
    const res = await fetchImpl(`${url}/state`, { signal: AbortSignal.timeout(STATE_TIMEOUT_MS) });
    if (!res.ok) {
      const body = (await res.text().catch(() => '')).trim().slice(0, 200);
      onProblem?.(`HTTP ${String(res.status)}${body === '' ? '' : `: ${body}`}`);
      return undefined;
    }
    const raw: unknown = await res.json();
    const state = parseSetupState(raw);
    if (state === undefined) onProblem?.(`形が違う: ${JSON.stringify(raw).slice(0, 200)}`);
    return state;
  } catch (error: unknown) {
    const said = error instanceof Error ? error.message : String(error);
    onProblem?.(
      error instanceof Error && error.name === 'TimeoutError'
        ? `${String(STATE_TIMEOUT_MS / 1000)} 秒待っても返らない`
        : `繋がらない: ${said}`,
    );
    return undefined;
  }
}

/** 状態を 1 回読むのに待つ上限。**返ってこないのと、読めないのを区別する。** */
const STATE_TIMEOUT_MS = 8000;

/**
 * 選んだ端末とシートで始めてもらう。
 *
 * **断られたら落とす。**押したのに始まっていない状態で黙ると、人は待ち続ける。
 */
export async function requestStart(
  url: string,
  params: {
    serial: string;
    sheetPath: string;
    operator?: string;
    browser?: string;
    browserPath?: string;
    /** **鑑賞モードで始める**（2026-09-11）。選ばれたときだけ持つ。 */
    watch?: true;
    /** **録画する**（2026-11-07）。選ばれたときだけ持つ。 */
    record?: true;
    /** **続きから**（2026-09-12）。止まった実行の ID。 */
    resume?: string;
    /** **頼まれたケースだけ**（C112・外から起動する口）。シートの `No.`。 */
    caseNo?: number;
  },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const res = await fetchImpl(`${url}/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(params),
  });
  if (res.status !== 202) {
    // **断った側が書いた理由を捨てない。**`400` だけでは人は何をすればいいか分からない。
    const reason = await res.text().catch(() => '');
    throw new Error(
      reason.trim() === ''
        ? `実行を始められなかった（${String(res.status)}）`
        : `実行を始められなかった: ${reason.trim()}`,
    );
  }
}

export interface ResolveSetupUrlOptions {
  /** アプリ（Rust 側）に聞く口。差し替えられる形にしてある。 */
  readonly ask?: () => Promise<string | null>;
  readonly waitMs?: number;
  readonly tries?: number;
  /**
   * 聞き終えても起きていないときに呼ぶ（理由を画面に出す口・2026-11-10）。
   * **渡すと、呼んだあとも聞き続ける**（起きたら返す）。渡さなければ聞き終えたら `undefined`。
   */
  readonly onWait?: () => void;
}

/**
 * 入口サーバの URL を決める。
 *
 * **配布物ではクエリで渡せない。**開発中（`pnpm app`）は `?setup=` が付くが、
 * `.app` を叩いたときは付かないので、Node 側を起こしたアプリに聞く。
 * **起こせなかった理由はそのまま投げる**（黙って空の画面を出さない）。
 */
export async function resolveSetupUrl(
  search: string,
  options: ResolveSetupUrlOptions = {},
): Promise<string | undefined> {
  const fromQuery = setupUrlFromLocation(search);
  if (fromQuery !== undefined) return fromQuery;

  const ask =
    options.ask ??
    (async (): Promise<string | null> => {
      if (!('__TAURI_INTERNALS__' in window)) return null;
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<string | null>('setup_url');
    });

  const tries = options.tries ?? 40;
  const waitMs = options.waitMs ?? 250;

  for (;;) {
    for (let i = 0; i < tries; i += 1) {
      const url = await ask();
      if (url !== null && url !== '') return url;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    // **黙って「はじめかた」に留まらない**（2026-11-10・Windows の席で踏んだ）。
    // 起きていない理由（Node が古い・入っていない）は人にしか直せないので、言って待つ。
    if (options.onWait === undefined) return undefined;
    options.onWait();
  }
}

/**
 * 検証シートを人に選んでもらう。
 *
 * **配布物では作業ディレクトリが `/` になる**ので、探して並べるだけでは足りない
 * （実機で「検証シートが無い」と出た）。ブラウザで開いているときは何もしない。
 */
export async function pickSheet(): Promise<string | undefined> {
  if (!('__TAURI_INTERNALS__' in window)) return undefined;
  const { open } = await import('@tauri-apps/plugin-dialog');
  const chosen = await open({
    multiple: false,
    directory: false,
    filters: [{ name: '検証シート', extensions: ['tsv'] }],
  });
  return typeof chosen === 'string' ? chosen : undefined;
}

/**
 * **この配布物の名乗り**（2026-09-18）。
 *
 * `beta.3` も `beta.12` も名乗りは `0.2.0` のままで、**報告に版が書けなかった。**
 * **分からないときは `undefined`** —— 空文字を返すと、画面が空の欄を作る。
 */
export async function appRelease(): Promise<string | undefined> {
  if (!('__TAURI_INTERNALS__' in window)) return undefined;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    const said = (await invoke<string>('app_release')).trim();
    return said === '' ? undefined : said;
  } catch {
    // 名乗れなくても検証は続けられる。**ここで止めない。**
    return undefined;
  }
}

/** **配布ページを OS のブラウザで開く。**URL は渡さない（開く先はアプリが決める）。 */
export async function openDownloads(): Promise<void> {
  if (!('__TAURI_INTERNALS__' in window)) return;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_downloads');
  } catch (error: unknown) {
    // **黙って何も起きないよりは、理由を残す。**
    console.error('[git-qa] 配布ページを開けなかった', error);
  }
}

/**
 * **新しい版を、その場で入れて再起動する**（2026-12-13・C124）。
 *
 * 配布の `latest.json` を見て、署名の合う配布物だけを取り込み、入れ替えて再起動する。
 * **アプリの中に居ないときは呼ばれない**（`main.ts` が渡さない）。
 * 入れられなかったら投げる —— 理由は画面が人に見せ、配布ページへ戻す。
 * 終われば再起動するので、**戻ってこない。**
 */
export async function installUpdate(report: (progress: InstallProgress) => void): Promise<void> {
  if (!('__TAURI_INTERNALS__' in window)) throw new Error('アプリの中ではない');
  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();
  if (update === null) {
    // 配布ページには出ているのに、更新の口（latest.json）にはまだ無い。
    // 署名して配った版だけがここに載る。**取り込めないことを隠さない。**
    throw new Error('更新の口（latest.json）にまだ無い');
  }
  let progress: InstallProgress = { kind: 'idle' };
  await update.downloadAndInstall((event) => {
    progress = foldDownload(progress, event);
    report(progress);
  });
  report({ kind: 'installing' });
  const { relaunch } = await import('@tauri-apps/plugin-process');
  await relaunch();
}

/** 走っている最中に来た頼みを、画面を開き直すあいだ置いておく所。 */
const KEPT_LAUNCH = 'git-qa.launch';

/**
 * **外から来た「このシートのこのケースを確かめてくれ」を受ける**（C112）。
 *
 * 来る道は 3 つ。**どれも同じ 1 本の受け口へ流す。**
 *
 * 1. 画面を開き直す前に置いておいたもの（走っている最中に来たので、開き直して受ける）
 * 2. 起動と同時に来たもの（アプリが起きるより先に URL が届いている。聞きに行かないと取れない）
 * 3. 起きている間に来たもの（アプリが合図だけを送る。**本文は聞きに行く** —— 合図に本文を乗せると、
 *    2 と二重に始まる）
 *
 * ブラウザだけで開いているときは 1 だけ（アプリが無いので 2・3 は来ない）。
 */
export async function watchLaunchUrls(
  onUrl: (url: string) => void,
  deps: {
    readonly storage?: Pick<Storage, 'getItem' | 'removeItem'>;
    readonly take?: () => Promise<string | null>;
    readonly listen?: (handler: () => void) => Promise<void>;
  } = {},
): Promise<void> {
  const storage = deps.storage ?? sessionStorage;
  let kept: string | null = null;
  try {
    kept = storage.getItem(KEPT_LAUNCH);
    if (kept !== null) storage.removeItem(KEPT_LAUNCH);
  } catch {
    // 置き場が使えない（非公開モード等）。**置いていないのと同じ。**
  }
  if (kept !== null && kept !== '') onUrl(kept);

  // **アプリの中かどうかは呼ばれたときに見る**（検査では window が無い）。
  const tauri = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
  const take =
    deps.take ??
    (async (): Promise<string | null> => {
      if (!tauri()) return null;
      const { invoke } = await import('@tauri-apps/api/core');
      return await invoke<string | null>('take_launch_url');
    });
  const listen =
    deps.listen ??
    (async (handler: () => void): Promise<void> => {
      if (!tauri()) return;
      const { listen: on } = await import('@tauri-apps/api/event');
      await on('launch-url', handler);
    });

  // **先に合図を聞いてから、溜まっている分を取る。**逆だと、その間に来た 1 本が落ちる。
  await listen(() => {
    void take().then((url) => {
      if (url !== null && url !== '') onUrl(url);
    });
  });
  const pending = await take();
  if (pending !== null && pending !== '') onUrl(pending);
}

/**
 * 走っている最中に来た頼みを置いて、画面を開き直す。
 *
 * 開き直すと、走っている実行には繋ぎ直し（入口の状態が `running` なら映像へ戻る）、
 * 終わっていれば選ぶ画面へ戻って、置いたものを受ける。**置けなければ開き直さない**（頼みが消える）。
 */
export function keepLaunchAndReload(
  url: string,
  storage: Pick<Storage, 'setItem'> = sessionStorage,
  reload: () => void = () => window.location.reload(),
): boolean {
  try {
    storage.setItem(KEPT_LAUNCH, url);
  } catch {
    return false;
  }
  reload();
  return true;
}
