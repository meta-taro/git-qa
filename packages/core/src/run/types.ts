/**
 * 動作検証 1 回分（`run.json`）の型。形の正本は `schema/run.schema.json`。
 *
 * ここの union と JSON Schema の enum がずれていないことは、テストで見ている。
 */

import type { TargetCheck } from './target-check.js';

/** この形の版。`run.json` の `schemaVersion` に入る。 */
export const RUN_SCHEMA_VERSION = 'git-qa/run/v1';

/**
 * AI が出せる結果。**`VERIFIED` はここに無い。**
 *
 * 「人が名前を置いた」は AI の語彙ではない。実行時に弾くのではなく、値として持てないようにする。
 */
export const AI_RESULTS = ['PASS', 'FAIL', 'BLOCKED', 'SKIP'] as const;
export type AiResult = (typeof AI_RESULTS)[number];

/**
 * 人が出せる結果。**`AUTO_PASS` はここに無い。**
 *
 * `AUTO_PASS` は「誰も見ていない」ことの記録なので、人が付ける値ではない。
 */
export const HUMAN_RESULTS = ['VERIFIED', 'FAIL', 'BLOCKED', 'SKIP'] as const;
export type HumanResult = (typeof HUMAN_RESULTS)[number];

/** 最終結果（decisions.md C1）。`VERIFIED` と `AUTO_PASS` を 1 つの値に潰さない。 */
export const CASE_RESULTS = ['VERIFIED', 'AUTO_PASS', 'FAIL', 'BLOCKED', 'SKIP'] as const;
export type CaseResult = (typeof CASE_RESULTS)[number];

/** manual = 人が全部操作 / assisted = AI が操作し人が見る / auto = AI だけ */
/**
 * 誰がどこまで関わった実行か。
 *
 * `'watched'` は**鑑賞**（2026-09-11・人の指示）。
 * `assisted` は**人が押すまで次へ行かない**、`auto` は**誰も見ていない**。
 * 鑑賞はどちらでもない —— **人は見ているが、押さなくても進む。**
 * どちらかの名前を借りると、証跡を読んだ人が実際と違うものを思い浮かべる。
 */
export type RunMode = 'manual' | 'assisted' | 'watched' | 'auto';

export interface Actor {
  /** 個人名・個人メールアドレスは入れない（公開リポジトリ）。 */
  handle: string;
}

export interface SheetRef {
  path: string;
  /**
   * 読んだ時点のシートの中身。
   *
   * **突き合わせる側は `compareSheet` にある**（`run/sheet-check.ts`）。
   * 2026-09-11 までは書く側しか無く、**型のコメントだけが「分かる」と言っていた**
   * （外部レビュー meta-taro/git-qa#1）。**意図を書くだけにしない。**
   */
  sha256: string;
  title?: string;
  documentNumber?: string;
}

export interface TargetBuild {
  source?: string;
  commit?: string;
  label?: string;
}

/**
 * `fresh` = 毎回まっさら / `provided` = 検証用に用意されたもの（ログイン済みの可能性がある）
 * / `personal` = **普段使いのブラウザの置き場所にあるもの**（その人の私物）。
 */
export type BrowserProfileKind = 'fresh' | 'provided' | 'personal';

export interface Target {
  /**
   * `ios` は iPhone / iPad（2026-09-19）。`command` は画面の無い相手（コマンドを流す・C146）。
   *
   * **Android と分けてある。**触れ方が違う（押す口が無く、端末側にアプリを入れるには
   * 署名が要る）ので、**証跡を読む人が「Android と同じように操作した」と読まないため。**
   */
  kind: 'web' | 'android' | 'ios' | 'desktop' | 'command';
  /**
   * 実際に見に行った場所（シートの `行き先`）。
   *
   * **「何を検証したか」（`build.source`）と分ける**（外部レビュー meta-taro/git-qa#22）。
   * シートの `対象` に `owner/repo@branch` を書く運用があり、
   * **URL に書き換えさせると「どのブランチを検証したか」が証跡から消える。**
   */
  destination?: string;
  device?: string;
  osVersion?: string;
  browser?: string;
  /**
   * **どのプロファイルで見たか**（外部レビュー meta-taro/git-qa#35）。
   *
   * まっさら・用意されたもの・**その人の私物**は、同じ結果でも意味が違う。
   * 「その権限の人には見えた」でしかないのか、**私物の環境を触ったのか**が
   * 読む人に分からないと、証跡として弱い。
   *
   * 古い証跡には無いので、任意にしてある。
   */
  profile?: BrowserProfileKind;
  /**
   * **ページの表示領域の大きさ**（CSS 画素・2026-11-26・C122）。
   *
   * シートの `# 画面:` か `--viewport` で決めたもの。**無ければ既定の窓で見た。**
   * スマホ幅の崩れは、この値が無いと「どの幅で見たか」を証跡から復元できない。
   */
  viewport?: { width: number; height: number };
  build: TargetBuild;
}

/**
 * 判定を置く時点の画面（2026-09-11）。
 *
 * 動画（`CaseRecording`）と同じ形にしてある。**無いときに、撮らなかったのか
 * 失敗したのかが読めること**が大事で、そこは静止画でも同じ。
 */
export type CaseScreenshot =
  | {
      state: 'saved';
      file: string;
      /**
       * **黒く塗った欄**（2026-12-13・`# 伏せる:`）。絵の画素の座標。
       * 伏せる欄のあるシートでは必ず付く（0 個でも）—— 無いと「伏せていない絵」と区別が付かない。
       */
      masked?: MaskedBox[];
      /** 伏せると書かれたのに、この画面には無かった欄。秘密は写っていない。 */
      notOnScreen?: string[];
    }
  | { state: 'not_requested' }
  | { state: 'failed'; reason: string }
  | { state: 'unsupported'; reason: string };

/** 塗った欄 1 つ。欄の名前と、絵の中の枠（画素）。 */
export interface MaskedBox {
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 動画が無いとき、録画オフだったのか失敗したのかを区別できるようにする（C11）。 */
export type CaseRecording =
  | { state: 'recorded'; file: string; durationMs: number }
  | { state: 'not_requested' }
  | { state: 'failed'; reason: string }
  | { state: 'unsupported'; reason: string };

export interface RunStep {
  index: number;
  at: string;
  label?: string;
  /**
   * **何をどう操作したか**（meta-taro/git-qa#42）。アダプタが言えるときだけ付く。
   * 押し方（本物のクリック／Invoke）・選んだ要素・候補の数、打ったあとの欄の値など。
   */
  detail?: string;
  /**
   * **人がした手順**（C147・`（人）ログインする`）。済ませた人のハンドル。
   * 「ログインは人がした」を、機械が通した手順と分けて読めるように。
   */
  humanBy?: string;
}

/** 端末の画面の位置（画素）。 */
export interface Point {
  x: number;
  y: number;
}

/**
 * 人が自分で端末を触った操作。**AI の足跡（`steps`）とは別に残す。**
 *
 * AI が判断保留にして止まった後、人が触って確かめた過程が読めるようにするため。
 * **無いことにも意味がある**（触らずに見ただけで判定した）。
 *
 * **文字入力の中身は残さない。**検証中の画面には顧客名や電話番号が写る（PRD §10）ので、
 * 打った文字そのものは書かない。「文字を送った」ことと時刻だけを残す。
 */
export interface HumanAction {
  at: string;
  kind: 'tap' | 'swipe' | 'longPress' | 'text';
  from?: Point;
  to?: Point;
}

/**
 * 人が道具へ打った、判定まわりの入力回数。**手数（Issue 008 の主指標）を数えるために要る。**
 *
 * 端末を触った回数は `humanActions` の長さで数えられるが、**判定を置いた打鍵は
 * どこにも残っていなかった。**所要時間で差が出なかったときに、どこで食っているかを
 * 切り分ける材料になる。
 *
 * `verdict` が 2 以上のケースは**置き直したケース**。多いなら、そこは画面が分かりにくい。
 */
export interface HumanInputCounts {
  /** 判定を置いた回数（置き直しを含む）。 */
  verdict: number;
  /** 判定を置かずに次へ送った回数。 */
  advance: number;
}

export interface RunCase {
  /** 検証シートの No. 列。行 ID は md-business 側のものなので持たない（C3）。 */
  no: number;
  title: string;
  startedAt: string;
  finishedAt?: string;
  aiResult?: AiResult;
  humanResult?: HumanResult;
  result: CaseResult;
  verifiedBy?: string;
  verifiedAt?: string;
  steps: RunStep[];
  /**
   * 流した日から決めた日付（外部レビュー meta-taro/git-qa#29）。
   *
   * シートに「今日から 2 日後」と書かれていたものを、**実際に何日として押したか。**
   * 残さないと、**後から読んだ人が、その実行が何日を押したのか復元できない** ——
   * 落ちた行を追いかけるときに、いちばん要る情報。
   */
  dates?: { said: string; resolved: string }[];
  /**
   * **判定した時点の URL**（meta-taro/git-qa#40）。画面の絵と同じ時点。
   *
   * `target.destination` は最初の 1 個しか語らない。遷移を含む流れでは、
   * **どのページで判定したか**がケースごとに無いと、読んだ人が復元できない。
   * **クエリの値は伏せてある**（`?email=***`）。言えない相手（端末・デスクトップ）には無い。
   */
  url?: string;
  /** 人が自分で触った操作。無ければ、人は触っていない。 */
  humanActions?: HumanAction[];
  /** 判定まわりの打鍵回数。無ければ、人はこのケースに何も打っていない。 */
  humanInputs?: HumanInputCounts;
  recording: CaseRecording;
  /**
   * 判定を置く時点の画面。**動画と同じで、無いときは理由が分かる形にする。**
   * 2026-09-11 まで、証跡フォルダには `run.json` しか無かった。
   */
  screenshot?: CaseScreenshot;
  /**
   * **人が自分で撮って残した絵**（C138）。判定の絵は AI が判定を出した時点の 1 枚で、
   * 人が見ている間に出た札（許可の問い・エラーの帯）は、人が撮らなければ残らない。
   * 無ければ、人は撮っていない。
   */
  humanShots?: HumanShot[];
  /**
   * **その件で流したコマンド**（C146・画面の無い相手）。流した全文・終わり方・出力。
   * 画面の無い相手では、これが画面の絵の代わりの証跡になる。
   */
  commands?: RunCommand[];
  note?: string;
}

/** 流したコマンド 1 本（C146）。 */
export interface RunCommand {
  /** シートに書かれた全文（人が見て押したもの）。 */
  command: string;
  /** 合図で終わった・時間切れで止めたなら `null`。 */
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  /** 標準出力と標準エラーを出た順に。長ければ末尾 64 KiB。 */
  output: string;
  /** 長くて頭を切ったか。 */
  outputCut?: boolean;
}

/** 人が `p` で撮った 1 枚。撮れなかったときも、理由ごと並べる（黙って抜けると枚数が合わない）。 */
export interface HumanShot {
  at: string;
  shot: CaseScreenshot;
}

export interface Finding {
  id: string;
  title: string;
  severity: 'low' | 'medium' | 'high';
  foundAt: string;
  caseNo?: number;
  detail?: string;
}

/** 判定を出した道具。**名前と版は、片方だけでは意味を持たない。** */
export interface Runner {
  name: string;
  /** 配った版の名乗り（例 `v0.2.0-beta.12`）。**手元で建てたものは `dev` が付く。** */
  version: string;
}

/**
 * 映像の読み手が来た／去った 1 回。
 *
 * **「切断」とは書かない。**配る側から見えるのは読み手の出入りだけで、
 * 網が切れたのか、画面が閉じられたのか、再読み込みなのかは区別できない。
 */
export interface LiveViewEvent {
  at: string;
  kind: 'joined' | 'left';
}

/** 前提を見た結果。**満たしていなかった実行は FAIL ではない** —— 製品を見る前に止まった。 */
export interface RunPrecondition {
  /** 見た時刻。 */
  at: string;
  /** 画面で見た文（シートのまま）。 */
  checked: string[];
  met: boolean;
  /** 満たしていなかった文と、その理由。`met: false` のときに付く。 */
  reason?: string;
}

export interface Run {
  schemaVersion: typeof RUN_SCHEMA_VERSION;
  runId: string;
  startedAt: string;
  /** 中断した実行では無い。無いことが「途中で止まった」の記録になる。 */
  finishedAt?: string;
  operator: Actor;
  /**
   * **判定を出した道具**（2026-09-18）。
   *
   * 証跡は「誰が・いつ・何を見て判定したか」を残すのに、
   * **それを出した道具の版だけが残っていなかった。**
   * 版が残らないと、**直っているはずの不具合が直っていない**という話が噛み合わない。
   *
   * 古い証跡には無いので、任意にしてある。
   */
  runner?: Runner;
  mode: RunMode;
  sheet: SheetRef;
  target: Target;
  /**
   * **走行中に相手が入れ替わっていないか**（外部レビュー meta-taro/git-qa#3）。
   *
   * 測る口を持たない相手では `unmeasurable` になる。**無いことにしない。**
   * 古い証跡には無いので、任意にしてある。
   */
  targetCheck?: TargetCheck;
  /**
   * **シートの前提を画面で見た結果**（C145・`# 前提:`）。期待結果の言い方で書いた文があるときだけ付く。
   * `met: false` なら、どの件も走らせていない（`cases` が空で、終わりの時刻も無い）。
   */
  precondition?: RunPrecondition;
  /**
   * **画面が映像を読みに来た／離れた時刻**（meta-taro/git-qa#33）。
   *
   * 画面の文言は消える。判定待ちで放置している間に離れて戻ると、**あとで読む人には何も残らない。**
   * 画面を持たない実行（`--no-ui`）と古い証跡には無い。
   */
  liveView?: LiveViewEvent[];
  /** 録画するかどうかは実行開始時の設定であって、モードには紐づかない（C11）。 */
  recording: { requested: boolean };
  cases: RunCase[];
  findings: Finding[];
}
