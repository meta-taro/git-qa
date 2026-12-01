import { rm } from 'node:fs/promises';
import { join } from 'node:path';
/**
 * ブラウザを起こす。**人が持っているものを使う**（C54）。
 *
 * 検証専用にブラウザを落としてこない。「動く／動かない」を見る相手は、
 * **人が実際に使っているブラウザ**であるべきで、そこに差を作る理由が無い。
 */

/** 選べるブラウザ。**人が普段使っているものを使う**（C54）。 */
/**
 * 選べるブラウザ。**人が普段使っているものを使う**（C54）。
 *
 * ここに名前が無いブラウザ（セキュリティソフトが出すもの等）は、
 * **実行ファイルの場所を直に指定する。**中身が Chromium なら、それで動く。
 * **名前を数え上げに行かない** —— 数えきれないし、増える。
 */
export type BrowserKind = 'chrome' | 'edge' | 'brave' | 'opera' | 'vivaldi' | 'chromium';

/**
 * Windows で、ユーザ単位に入ったブラウザの場所（2026-09-14・試験導入の前に数えた）。
 *
 * Chrome / Edge は、管理者権限が無いと **`%LOCALAPPDATA%` の下**へ入る。
 * 会社支給の端末では**そちらが既定**になることが多い。
 * `Program Files` しか見ていないと、**入っているのに「見つからない」**になり、
 * **ウェブ検証が丸ごと始まらない。**
 *
 * **環境変数が空なら、その候補は出さない** —— `undefined\Google\…` を探しに行かない。
 */
function inUserHome(tail: string, env: NodeJS.ProcessEnv): readonly string[] {
  const base = env['LOCALAPPDATA'];
  return base === undefined || base === '' ? [] : [`${base}\\${tail}`];
}

/**
 * どこを探すか。**先に見つかったものを使う。**無ければ、無いと言って止まる。
 *
 * **呼ぶたびに数える。**読み込んだ時点で決めてしまうと、環境変数を差し替えて
 * 確かめられない（＝**Windows の道を macOS から検査できない**）。
 */
const candidatesFor = (env: NodeJS.ProcessEnv): Record<BrowserKind, readonly string[]> => ({
  chrome: [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ...inUserHome('Google\\Chrome\\Application\\chrome.exe', env),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
  ],
  edge: [
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    ...inUserHome('Microsoft\\Edge\\Application\\msedge.exe', env),
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
    '/usr/bin/microsoft-edge',
  ],
  brave: [
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    ...inUserHome('BraveSoftware\\Brave-Browser\\Application\\brave.exe', env),
    'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    '/usr/bin/brave-browser',
  ],
  opera: [
    '/Applications/Opera.app/Contents/MacOS/Opera',
    'C:\\Program Files\\Opera\\opera.exe',
    '/usr/bin/opera',
  ],
  vivaldi: [
    '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi',
    ...inUserHome('Vivaldi\\Application\\vivaldi.exe', env),
    'C:\\Program Files\\Vivaldi\\Application\\vivaldi.exe',
    '/usr/bin/vivaldi',
  ],
  chromium: ['/Applications/Chromium.app/Contents/MacOS/Chromium', '/usr/bin/chromium'],
});

/**
 * 探す場所を並べる。
 *
 * **選ばれていれば、そのブラウザだけ。**「Chrome で見る」と言われたのに Edge が起きたら、
 * 証跡に書いてあるものと、実際に見たものが食い違う。
 */
export function browserCandidates(
  kind?: BrowserKind,
  env: NodeJS.ProcessEnv = process.env,
): readonly string[] {
  const CANDIDATES = candidatesFor(env);
  if (kind !== undefined) return CANDIDATES[kind];
  return [
    ...CANDIDATES.chrome,
    ...CANDIDATES.edge,
    ...CANDIDATES.brave,
    ...CANDIDATES.opera,
    ...CANDIDATES.vivaldi,
    ...CANDIDATES.chromium,
  ];
}

/** 後方のために残す。既定の探し順。 */
export const BROWSER_CANDIDATES = browserCandidates();

/**
 * ブラウザが名乗った版を読む（CDP の `Browser.getVersion`）。
 *
 * **Edge は `product` に `Chrome/…` と名乗る。**そのまま書くと、
 * どちらで見たのかが証跡から消える。`userAgent` の `Edg/…` を優先する。
 */
export function parseBrowserVersion(version: {
  readonly product?: unknown;
  readonly userAgent?: unknown;
}): string | undefined {
  const agent = typeof version.userAgent === 'string' ? version.userAgent : '';
  const edge = /Edg\/[\d.]+/.exec(agent);
  if (edge !== null) return edge[0];

  return typeof version.product === 'string' && version.product !== ''
    ? version.product
    : undefined;
}

/** 証跡に残す形。**何で見たか**と**どの版か**を並べる。 */
export function browserLabel(binaryPath: string, version: string | undefined): string {
  const name = knownName(binaryPath) ?? fileName(binaryPath);
  return version === undefined ? name : `${name}（${version}）`;
}

/** 場所から名前を読む。**知らないブラウザは、実行ファイルの名前をそのまま残す。** */
function knownName(binaryPath: string): string | undefined {
  if (/Microsoft Edge|msedge/.test(binaryPath)) return 'Microsoft Edge';
  if (/Brave/i.test(binaryPath)) return 'Brave';
  if (/Opera/i.test(binaryPath)) return 'Opera';
  if (/Vivaldi/i.test(binaryPath)) return 'Vivaldi';
  if (/Chromium/.test(binaryPath)) return 'Chromium';
  if (/Google Chrome|chrome\.exe|google-chrome/.test(binaryPath)) return 'Google Chrome';
  return undefined;
}

const fileName = (binaryPath: string): string =>
  binaryPath
    .split(/[/\\]/)
    .filter((part) => part !== '')
    .pop() ?? binaryPath;

export interface BrowserArgsOptions {
  /** 繋ぎ口。**0 を渡すと空いている番号を OS が選ぶ**（人の他の作業とぶつからない）。 */
  readonly port: number;
  /**
   * ブラウザの作業場所。
   *
   * **人のプロファイルを触らない。**指定しないと、開いているタブ・履歴・ログイン状態を
   * 持つ本物のプロファイルで起動してしまう。検証のために人の Chrome を乗っ取らない。
   */
  readonly userDataDir: string;
  /**
   * **その中の、どのプロファイルか**（外部レビュー meta-taro/git-qa#35）。
   *
   * 普段使いの Chrome は、**1 つの `user-data-dir` の中に複数のプロファイル**を持つ
   * （報告者の機械では 19 個）。渡さないと **`Default` が使われる**ので、
   * **ログイン済みのプロファイルを選べない。**
   */
  readonly profileDirectory?: string;
  /** 窓の大きさ。**同じ幅で見ないと、崩れの有無を比べられない。** */
  readonly size?: { readonly width: number; readonly height: number };
}

export function browserArgs(options: BrowserArgsOptions): string[] {
  return [
    `--remote-debugging-port=${String(options.port)}`,
    `--user-data-dir=${options.userDataDir}`,
    // **その中のどれか**（#35）。渡されなければ足さない —— 既定のままにする。
    ...(options.profileDirectory === undefined
      ? []
      : [`--profile-directory=${options.profileDirectory}`]),
    // 初回の案内・既定ブラウザの確認・復元の確認を出さない。**人の手を止めない。**
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    /**
     * **背面でも描き続けてもらう**（meta-taro/git-qa#31 の実測から）。
     *
     * Chromium は**背面や隠れた窓の描画を止める。**無人で流すとブラウザは必ず背面なので、
     * **ライブ映像も録画も、そこで止まる** —— 実測で 1 ケースにつき絵が 1〜2 枚しか来ず、
     * **0.125 秒の動画**になった。
     */
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    ...(options.size === undefined
      ? []
      : [`--window-size=${String(options.size.width)},${String(options.size.height)}`]),
    // **最初の画面は空。**行き先はシートの「# 対象:」が宣言したものだけ（C40）。
    'about:blank',
  ];
}

/**
 * 起こしたブラウザが標準エラーへ書く 1 行から、繋ぎ先を読む。
 *
 * **番号を 0 で開けている**ので、実際の番号はここからしか分からない。
 * **当て推量で繋がない** —— まだ出ていなければ undefined を返す。
 */
export function parseDevToolsUrl(stderr: string): string | undefined {
  const found = /ws:\/\/\S+/.exec(stderr);
  return found?.[0];
}

/**
 * 繋ぎ先（ws）から、対象の一覧を聞く先（http）を作る。
 *
 * **当て推量で聞きに行かない。**読めない形なら undefined を返し、呼ぶ側に判断させる。
 */
export function httpOriginFromWs(devToolsUrl: string): string | undefined {
  const found = /^ws:\/\/([^/]+)/.exec(devToolsUrl);
  return found === null ? undefined : `http://${found[1] as string}`;
}

/** ブラウザが並べてくる「対象」の 1 つ。中身は増えるので、要る所だけ読む。 */
export interface BrowserTarget {
  readonly type?: string;
  readonly url?: string;
  readonly webSocketDebuggerUrl?: string;
}

/**
 * 人が見る 1 枚を選ぶ。
 *
 * ブラウザは画面のほかに、拡張・裏方（service worker）・開発者ツールも並べてくる。
 * **そこを掴むと真っ白な絵が返る**ので、`page` かつ開発者ツールでないものだけを見る。
 */
export function pickPageTarget(targets: readonly BrowserTarget[]): string | undefined {
  for (const target of targets) {
    if (target.type !== 'page') continue;
    if (target.url?.startsWith('devtools://') === true) continue;
    if (typeof target.webSocketDebuggerUrl !== 'string') continue;
    return target.webSocketDebuggerUrl;
  }
  return undefined;
}

/**
 * ブラウザが作業場所に書く `DevToolsActivePort` を読む。
 *
 * **標準エラーの 1 行より、こちらが確か。**実測（2026-09-06）: macOS の Chrome を
 * 直に起こすと、標準エラーには**何も書かないまま**繋ぎ先だけがこのファイルに出た。
 * 20 秒待って「ブラウザは起きたが、繋ぎ先を言ってこない」で落ちた。
 *
 * 中身は 2 行。1 行目が番号、2 行目が道。
 */
export function parseActivePort(contents: string): string | undefined {
  const [port, path] = contents.split('\n');
  if (port === undefined || !/^\d+$/.test(port.trim())) return undefined;
  const suffix = path?.trim() ?? '';
  return `ws://127.0.0.1:${port.trim()}${suffix}`;
}

/**
 * **前の実行が残した `DevToolsActivePort` を、起こす前に消す**（GitHub Issue #44・2026-11-12）。
 *
 * ブラウザを `SIGKILL` で落とすと、このファイルは消されずにプロファイル（`GIT_QA_PROFILE`）に残る。
 * 次の実行は、ブラウザが書き直す前の古い中身を読み、**もう誰も聞いていないポート**へ繋ぎに行って
 * `ECONNREFUSED` で落ちていた（Windows 11・自動モードで、2 回目以降の実行が落ちた）。
 * 消せなくても起こすのは止めない —— 無いのが普通（初回・使い捨ての置き場所）。
 */
export async function removeStaleActivePort(userDataDir: string): Promise<void> {
  await rm(join(userDataDir, 'DevToolsActivePort'), { force: true }).catch(() => undefined);
}
