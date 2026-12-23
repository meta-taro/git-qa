import type { ElementKind, TargetSession } from '../adapter/types.js';
import type { TestSpecSheet } from '../tsv/types.js';
import type { AiResult, RunCommand } from './types.js';
import type { CaseContext, CaseVerdict } from './execute.js';
import type {
  PlannedAction,
  PlannedCommand,
  PlannedHuman,
  PlannedSeek,
  PlannedStep,
  ValueSource,
} from './steps.js';
import type { CommandOutcome } from '../adapter/types.js';
import { isCommandExpectation, judgeCommandExpectation } from './command-judge.js';
import { seekUntilVisible } from './seek.js';
import { sheetPreconditions } from './precondition.js';
import { expandDates } from './dates.js';
import { alreadyThereMessage, wasAlreadyThere } from './already-there.js';
import { createForegroundGuard, type ForegroundGuard } from './foreground-guard.js';
import {
  countOf,
  judgeExpectation,
  judgeWithin,
  kindWord,
  planExpectation,
  planSteps,
  readNumber,
  settlesExpectation,
  type NumberOp,
} from './steps.js';

/** 比べ方を、人の言葉で。 */
const NUMBER_WORDS: Readonly<Record<NumberOp, string>> = {
  '>=': '以上',
  '<=': '以下',
  '>': 'より多い',
  '<': '未満',
  '==': 'と等しい',
};
import { rowWait } from './wait.js';

/**
 * 検証シートの 1 行を実際に動かして、AI の判定を出す。
 *
 * **AI が `PASS` / `FAIL` を出せるのは、期待結果が機械で見られるときだけ。**
 * 落とせない手順・見られない期待結果・端末側の失敗は、すべて `BLOCKED`（判断保留）にして
 * 人へ渡す。**控えめに倒す。**AI が推測で `PASS` を積むと、人が見ていない `AUTO_PASS` が
 * 増えるだけで、この製品の意味（誰が保証したかが残る）が薄れる。
 */

/** 検証シートの列名。テンプレートは全リポ共通なので、ここに固定で持つ。 */
export const STEPS_COLUMN = '手順';
/**
 * 期待結果が出るまで待つ長さ（外部レビュー meta-taro/git-qa#12）。
 *
 * **短すぎると、動いているものに `FAIL` が付く。**実例は 518 ms だった。
 * **長すぎると、落ちる実行が遅くなる** —— 通る場合は待たないので、ここは落ちる側の費用。
 */
const DEFAULT_EXPECTATION_WAIT_MS = 2000;
/** 読み直す間隔。 */
const DEFAULT_EXPECTATION_STEP_MS = 200;
/**
 * **最低でもこの回数は読む。**
 *
 * 1 回読むのに締切より長くかかる相手（デスクトップは実物で 7 秒）がいる。
 * 締切だけで切ると、**読み直しがいちばん要る相手に効かない。**
 */
const MIN_EXPECTATION_TRIES = 2;

/** 少し待つ。**検査では `stepMs` を小さくして待たせない。** */
const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export const EXPECTATION_COLUMN = '期待結果';

export interface SheetCaseRunnerOptions {
  /**
   * 画面から読める文字を取る。**対象ごとに形が違うのでコアは知らない**
   * （Android のアクセシビリティツリーと Web の DOM は同じものではない・C8）。
   */
  readonly readScreenText: (session: TargetSession) => Promise<string>;
  /**
   * **HTML を取る**（2026-11-27・C123）。期待結果の `HTML に「…」が含まれる` に使う。
   * **ウェブだけが持つ口。**渡されていない相手でその言い方が来たら、判断保留にする（黙って画面の文字で代用しない）。
   */
  readonly readPageSource?: (session: TargetSession) => Promise<string>;
  /**
   * シートの見出し（`# 対象:`）が宣言した対象アプリの識別子。
   * 「アプリを起動する」の行き先になる。**無ければその手順は保留になる。**
   */
  readonly app?: string;
  /**
   * 文字をそのまま送れるか。**アダプタが名乗ったものをそのまま渡す**
   * （`AdapterCapabilities.textInput`）。ここで推し量らない。
   */
  readonly textInput?: 'none' | 'ascii-only' | 'any';
  /** キーを送れるか（`AdapterCapabilities.keyInput`）。ここで推し量らない。 */
  readonly keyInput?: boolean;
  /** 種類で絞れるか（`AdapterCapabilities.elementKinds`・#42）。ここで推し量らない。 */
  readonly elementKinds?: boolean;
  /** ダブルクリックを送れるか（`AdapterCapabilities.doubleClick`・#42）。 */
  readonly doubleClick?: boolean;
  /** **位置を偽れるか**（相手が名乗る・2026-12-14）。 */
  readonly geolocation?: boolean;
  /** **長押しを送れるか**（相手が名乗る・2026-12-14）。 */
  readonly longPress?: boolean;
  /** **題で窓を選べるか**（相手が名乗る・2026-12-16）。 */
  readonly windows?: boolean;
  /**
   * **期待結果が出るまで、少し読み直す**（外部レビュー meta-taro/git-qa#12）。
   *
   * **クリックは「押した」時点で返る。**相手はそこから仕事を始めるので、
   * 結果が出るのはそのあと。押した直後に 1 回だけ読んで無ければ `FAIL`、では
   * **動いているものが「壊れている」と記録される。**
   *
   * **出たら即座に進む**ので、通る場合は今までと同じ速さで終わる。
   * 落ちる場合だけ、ここに書いた分だけ余計にかかる。
   */
  readonly expectation?: { readonly waitMs?: number; readonly stepMs?: number };
  /** **見えるまで送る**の、送ってから読むまでの間（C109）。**検査では 0 にする。** */
  readonly seek?: { readonly pauseMs?: number };
  /**
   * **手順が終わり、見る番になった**（2026-09-25・人の指摘）。
   *
   * 案内は出るが、**出る時機がずれている**、という指摘。
   *
   * 押した所の枠が、**期待結果を待っている間ずっと居座っていた。**
   * 待ちは最大で数秒あるので、**人はその間、押した所を見ることになる。**
   * **手順が終わった時点で消す** —— そのあと、**見る所に出し直す。**
   */
  readonly onJudging?: () => void;
  /** 行き先の書き方。**アダプタが名乗ったものをそのまま渡す。** */
  readonly appId?: 'package-or-url' | 'name';
  readonly stepsColumn?: string;
  readonly expectationColumn?: string;
  /**
   * 画面の日付の書き方（シートの `# 日付の書き方:`・外部レビュー meta-taro/git-qa#29）。
   * **相手の実装次第**（`2026-09-20` / `9/20` / `20`）なので、こちらで当てにいかない。
   */
  readonly dateFormat?: string;
  /** いまの時刻。**検査では差し替える**（日付の展開が実時計に依らないように）。 */
  readonly now?: () => Date;
  /**
   * **シートに書けない値の取り口**（C113・§14）。手順の `$NAME` をここで引く。
   * 渡さなければ `$NAME` の行は保留（人が入力する）。**宿主が環境変数などから作る。**
   */
  readonly values?: ValueSource;
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * 繋ぐ前にシートを見る。**繋いでから落ちると、対象を触った跡だけが残る**（`toCaseSubjects` と同じ）。
 */
export function assertRunnableSheet(
  sheet: TestSpecSheet,
  options: { stepsColumn?: string; expectationColumn?: string } = {},
): void {
  const names = sheet.columns.map((c) => c.name);
  const required = [
    options.stepsColumn ?? STEPS_COLUMN,
    options.expectationColumn ?? EXPECTATION_COLUMN,
  ];
  for (const column of required) {
    if (!names.includes(column)) {
      throw new Error(`検証シートに「${column}」列が無い（列: ${names.join(' / ')}）`);
    }
  }
  // **前提の言い方も、繋ぐ前に読む**（C145）。書けない言い方は、ここで止める。
  sheetPreconditions(sheet.meta);
  /**
   * **行ごとの待ちも、繋ぐ前に読む**（#39 の提案 2）。
   * 走っている途中で読めないと分かると、それまでの行の跡だけが残る。
   */
  const expectationColumn = options.expectationColumn ?? EXPECTATION_COLUMN;
  for (const row of sheet.rows) {
    try {
      rowWait(row.cells[expectationColumn] ?? '');
    } catch (error: unknown) {
      const no = row.cells['No.'] ?? String(row.index + 1);
      throw new Error(`No.${no}（${String(row.line)} 行目）: ${errorMessage(error)}`, {
        cause: error,
      });
    }
  }
}

/** 落とせなかった手順をまとめる。**1 つでもあれば端末に触らない。** */
function holdBeforeTouching(steps: PlannedStep[]): CaseVerdict | undefined {
  const reasons = steps.filter(
    (s): s is Extract<PlannedStep, { kind: 'hold' }> => s.kind === 'hold',
  );
  if (reasons.length === 0) return undefined;
  return {
    aiResult: 'BLOCKED',
    note: [
      '手順を操作へ落とせないので、人が操作する必要がある',
      ...reasons.map((r) => r.reason),
    ].join('\n'),
  };
}

/** その件で流したコマンド（C146）。 */
interface Ran {
  last?: CommandOutcome;
  all: RunCommand[];
}

/** 証跡に残す出力の長さの上限。長い出力は末尾を残す（落ちた所は末尾に出る）。 */
const OUTPUT_KEEP_CHARS = 64 * 1024;

function commandRecord(command: string, outcome: CommandOutcome): RunCommand {
  const cut = outcome.output.length > OUTPUT_KEEP_CHARS;
  return {
    command,
    exitCode: outcome.exitCode,
    timedOut: outcome.timedOut,
    durationMs: Math.round(outcome.durationMs),
    output: cut ? outcome.output.slice(-OUTPUT_KEEP_CHARS) : outcome.output,
    ...(cut ? { outputCut: true } : {}),
  };
}

/** 人へ渡して、済むまで待つ（C147）。済まなければ、止まった理由を返す。 */
async function handOver(ctx: CaseContext, step: PlannedHuman): Promise<string | undefined> {
  const hand = ctx.handToHuman;
  // 計画の時点で口が在ることは見ている。ここで無いのは呼び出し側の食い違い。
  if (hand === undefined) return `「${step.text}」で止まった: 人へ渡す口が無い`;
  try {
    const result = await hand(step.task);
    if (!result.done) {
      return `「${step.text}」で止まった: 人が済ませなかった${result.reason === undefined ? '' : `（${result.reason}）`}`;
    }
    ctx.byHuman?.(result.by);
    ctx.note?.(`人がした（${result.by}）`);
    return undefined;
  } catch (error: unknown) {
    return `「${step.text}」で止まった: ${errorMessage(error)}`;
  }
}

/** 順に操作する。落ちたら、どの手順で落ちたかを返す。 */
async function actAll(
  ctx: CaseContext,
  steps: (PlannedAction | PlannedSeek | PlannedCommand | PlannedHuman)[],
  options: SheetCaseRunnerOptions,
  guard: ForegroundGuard,
  /** その件で流したコマンドを置く所（C146）。 */
  ran: Ran = { all: [] },
): Promise<string | undefined> {
  for (const step of steps) {
    ctx.step(step.text);
    /**
     * **人の番**（C147）。前面の見張りは掛けない —— 人はログインのために別の窓へ行ってよい。
     * 済んだら、人が動かした前面に追い付いてから次の行へ。
     */
    if (step.kind === 'human') {
      const left = await handOver(ctx, step);
      if (left !== undefined) return left;
      await guard.remember(ctx.session);
      continue;
    }
    /**
     * **触る前に、前面が替わっていないかを見る**（C121）。
     * 別の人が端末を使い始めていれば、その上でこちらの手順を押さない。触らずに人へ渡す。
     */
    const taken = await guard.check(ctx.session, step.text);
    if (taken !== undefined) return taken;
    try {
      if (step.kind === 'command') {
        // **流す前に全文を人に見せ、人が押してから流す**のは相手の仕事（`runCommand`・C146）。
        const run = ctx.session.runCommand?.bind(ctx.session);
        if (run === undefined) throw new Error('この相手はコマンドを流せない');
        ran.last = await run(step.command);
        ran.all.push(commandRecord(step.command, ran.last));
        ctx.note?.(
          ran.last.timedOut
            ? '時間の上限で止めた'
            : `終了コード ${ran.last.exitCode === null ? '無し（合図で終わった）' : String(ran.last.exitCode)}`,
        );
      } else if (step.kind === 'seek') {
        // **見えるまで送る**（C109）。何回送って見えたかを足跡へ。
        ctx.note?.(
          await seekUntilVisible(ctx.session, step, {
            readScreenText: options.readScreenText,
            ...(options.seek?.pauseMs === undefined ? {} : { pauseMs: options.seek.pauseMs }),
          }),
        );
      } else {
        const report = await ctx.session.act(step.action);
        // **何をどう押したか**を足跡へ（#42）。言えない相手は何も返さない。
        // **外から入れた値は、相手の報告ごと伏せる**（打ったあとの値を言う相手がいる・C113）。
        if (step.secret === true) ctx.note?.('値は外から入れた（証跡には書かない）');
        else if (report !== undefined) ctx.note?.(report.detail);
      }
    } catch (error: unknown) {
      return `「${step.text}」で止まった: ${errorMessage(error)}`;
    }
    // 自分の操作で前面が替わった分（起動・別アプリへ飛ぶリンク）は、ここで追い付く。
    await guard.remember(ctx.session);
  }
  return undefined;
}

export function createSheetCaseRunner(
  options: SheetCaseRunnerOptions,
): (ctx: CaseContext) => Promise<CaseVerdict> {
  const stepsColumn = options.stepsColumn ?? STEPS_COLUMN;
  const expectationColumn = options.expectationColumn ?? EXPECTATION_COLUMN;
  /**
   * **共有の実機の見張り**（C121）。件をまたいで持つ —— 人が判定を置いている間に
   * 別の人が端末を使い始めても、次の件の最初の操作の前に気づける。
   */
  const guard = createForegroundGuard(options.app === undefined ? {} : { app: options.app });

  return async (ctx: CaseContext): Promise<CaseVerdict> => {
    /**
     * **流した日から決まる言い方を、実際の日付にする**（外部レビュー meta-taro/git-qa#29）。
     *
     * > **書いた日にしか通らない行ができる。**…腐り方が時間とともに静かに進む
     *
     * **手順と期待結果の両方**を同じ日で展開する（1 件の中で日をまたがせない）。
     * **何に展開したかは証跡へ残す** —— 残っていないと、後から読んだ人が
     * **その実行が何日を押したのか復元できない。**
     */
    const now = options.now?.() ?? new Date();
    const stepsText = expandDates(
      ctx.subject.row.cells[stepsColumn] ?? '',
      now,
      options.dateFormat,
    );
    /**
     * **その行だけの待ち**を先に外す（#39 の提案 2）。見る文字には混ぜない。
     * 読めないものは `assertRunnableSheet` が繋ぐ前に止めている。
     * ここで投げても、**黙って既定に落とすよりはまし**（C20）。
     */
    const thisRow = rowWait(ctx.subject.row.cells[expectationColumn] ?? '');
    const expectedText = expandDates(thisRow.text, now, options.dateFormat);
    const dates = [...stepsText.dates, ...expectedText.dates];
    /** **どの結末でも、何日を押したかを残す。**落ちた行を追うときに、いちばん要る。 */
    const withDates = (verdict: CaseVerdict): CaseVerdict =>
      dates.length === 0 ? verdict : { ...verdict, dates: [...dates] };

    const planned = planSteps(stepsText.text, {
      ...(options.app === undefined ? {} : { app: options.app }),
      // **相手が名乗った能力をそのまま使う。**ここで推し量らない。
      ...(options.textInput === undefined ? {} : { textInput: options.textInput }),
      ...(options.keyInput === undefined ? {} : { keyInput: options.keyInput }),
      ...(options.elementKinds === undefined ? {} : { elementKinds: options.elementKinds }),
      ...(options.doubleClick === undefined ? {} : { doubleClick: options.doubleClick }),
      ...(options.geolocation === undefined ? {} : { geolocation: options.geolocation }),
      ...(options.longPress === undefined ? {} : { longPress: options.longPress }),
      ...(options.windows === undefined ? {} : { windows: options.windows }),
      ...(options.appId === undefined ? {} : { appId: options.appId }),
      // **シートに書けない値の取り口**（C113）。無ければ `$NAME` の行は保留になる。
      ...(options.values === undefined ? {} : { values: options.values }),
      // **コマンドを流せるかは、相手が口を持つかで決まる**（C146）。
      ...(ctx.session.runCommand === undefined ? {} : { commands: true }),
      // **人へ渡す口は、人が見ている実行だけが持つ**（C147）。
      ...(ctx.handToHuman === undefined ? {} : { humanHand: true }),
    });
    const held = holdBeforeTouching(planned);
    if (held !== undefined) return withDates(held);

    // ここまで来た時点で hold は無い。型の上でも落として、キャストを持ち込まない。
    const actions = planned.filter(
      (step): step is PlannedAction | PlannedSeek | PlannedCommand | PlannedHuman =>
        step.kind !== 'hold',
    );
    /**
     * **コマンドを流す件では、押す前の画面を比べる元にしない**（C146）。
     * 出力は流すたびに新しく、前の件の出力が「押す前から在った」に化ける。
     */
    const runsCommand = actions.some((step) => step.kind === 'command');

    /**
     * **押す前の画面を読んでおく**（2026-09-24・人の指示）。
     *
     * 同じ指摘が 3 回以上繰り返されていた。
     *
     * 期待結果は「在るか」しか見ないので、**押す前から在る文字を書くと、
     * 何も起きなくても通る。**同じ日に同じ相手が 3 回それを書いた。
     * **文書に書いても、書いた本人が踏んだ。****機械で止める。**
     *
     * **読めなくても止めない** —— 読めないことを落第にしない（C20）。
     *
     * **「ボタンの字は除く」が付いていれば、押す前もその字を除いた文字で読む**（束 C）——
     * 押す前の画面にボタンの「保存」が在るのは、この言い方では「押す前から在った」にならない。
     */
    const expectation = planExpectation(expectedText.text);
    const exceptKind = 'except' in expectation ? expectation.except : undefined;
    const readExcept = exceptReader(ctx.session, exceptKind);
    const before = runsCommand
      ? ''
      : await (readExcept ?? options.readScreenText)(ctx.session).catch(() => undefined);

    const ran: Ran = { all: [] };
    const failure = await actAll(ctx, actions, options, guard, ran);
    /** **流したコマンドは、どの結末でも証跡へ**（C146）。何を流したかが残らないと、後から追えない。 */
    const withCommands = (verdict: CaseVerdict): CaseVerdict =>
      ran.all.length === 0 ? verdict : { ...verdict, commands: [...ran.all] };
    if (failure !== undefined) {
      return withDates(withCommands({ aiResult: 'BLOCKED', note: failure }));
    }

    /**
     * **押した所の案内を、ここで消す**（2026-09-25・人の指摘）。
     *
     * ここから先は「**人が見る番**」。**押した所を指したままだと、
     * 見るべき所と食い違う。**見る所は、見つかった時点で出し直す。
     */
    options.onJudging?.();

    if (expectation.kind === 'hold') {
      // 操作は済んでいる。**人がライブで見て判断できる所まで進めるのが AI の仕事。**
      return withDates({ aiResult: 'BLOCKED', note: expectation.reason });
    }
    // **出力・終了コード・ファイルの末尾**（C146）。流し終えた時点で決まっているので読み直さない。
    if (isCommandExpectation(expectation)) {
      return withDates(
        withCommands(await judgeCommandExpectation(ctx.session, expectation, ran.last)),
      );
    }

    /**
     * **何を読んで見るか**（C123）。画面の文字か、HTML か。
     * **HTML の口が無い相手では判断保留** —— 黙って画面の文字で代用すると、
     * head の中身を「無い」と言うことになる。
     */
    const readsHtml = 'source' in expectation && expectation.source === 'html';
    if (readsHtml && options.readPageSource === undefined) {
      return withDates({
        aiResult: 'BLOCKED',
        note:
          'この相手には HTML が無い（HTML の中身を見られるのはウェブだけ）。' +
          `画面の文字で見るなら「…」と表示される、と書く: ${expectedText.text.trim()}`,
      });
    }
    /**
     * **「新しく出る」は、押す前の画面と比べて言う**（束 C）。押す前が読めなかったなら
     * 比べる元が無い —— 在るだけで「新しく出た」と言わない（読めないことを合格にしない・C20）。
     */
    if (expectation.kind === 'more' && before === undefined) {
      return withDates({
        aiResult: 'BLOCKED',
        note:
          `押す前の画面の文字が読めなかったので、「${expectation.text}」が新しく出たかは言えない` +
          '（在るかだけなら「…」と表示される、と書く）',
      });
    }
    /**
     * **この欄の中に出る**（束 C）。文字の枠と欄の枠を相手に聞いて比べる。
     * **どちらかを言えない相手では判断保留** —— 黙って文字の有無で代用すると、別の欄に出た文字で通る。
     */
    if (expectation.kind === 'within') {
      return withDates(await judgeWithinField(ctx, expectation, before, options, thisRow.waitMs));
    }
    /**
     * **種類の字を除いた文字を言えない相手では判断保留**（束 C）—— 黙って画面の文字で代用すると、
     * ボタンの「保存」で通る。
     */
    if (exceptKind !== undefined && readExcept === undefined) {
      return withDates({
        aiResult: 'BLOCKED',
        note:
          `この相手は部品の種類を名乗らないので、「${kindWord(exceptKind)}の字は除く」は見られない` +
          `（在るかだけなら「${expectation.text}」と表示される、と書く）`,
      });
    }
    const read =
      readExcept ??
      (readsHtml && options.readPageSource !== undefined
        ? options.readPageSource
        : options.readScreenText);
    /** 書き出しの語。英字と仮名の間は空ける（「HTML に」）。 */
    const where = readsHtml
      ? 'HTML '
      : exceptKind === undefined
        ? '画面の文字'
        : `${kindWord(exceptKind)}の字を除いた画面の文字`;

    /**
     * **出るまで少し読み直す**（外部レビュー meta-taro/git-qa#12）。
     *
     * 実例では**クエリの実行に 518 ms** かかっていて、押した直後の 1 回では
     * 間に合っていなかった。**出たら即座に抜ける**ので、通る場合は今までと同じ速さ。
     */
    // **行に添えた待ちが、見出しより勝つ**（遅い行だけ延ばすための口）。
    const waitMs = thisRow.waitMs ?? options.expectation?.waitMs ?? DEFAULT_EXPECTATION_WAIT_MS;
    const stepMs = options.expectation?.stepMs ?? DEFAULT_EXPECTATION_STEP_MS;
    const began = Date.now();
    const until = began + waitMs;

    let screenText: string;
    let aiResult: AiResult;
    let tries = 0;
    for (;;) {
      try {
        screenText = await read(ctx.session);
      } catch (error: unknown) {
        // 画面が読めないまま通さない。**読めなかったことは「通った」ではない。**
        return withDates({
          aiResult: 'BLOCKED',
          note: `${where}を読めない: ${errorMessage(error)}`,
        });
      }
      tries += 1;
      aiResult = judgeExpectation(expectation, screenText, before);
      /**
       * **「在る」は出た瞬間に、「無い」は出た瞬間にだけ決まる**（C123）。
       * 無いまま、は待ち切るまで決まらないので、ここでは抜けずに読み続ける。
       */
      if (settlesExpectation(expectation, aiResult)) {
        /**
         * **押す前から在ったなら、その行は何も確かめていない**（2026-09-24）。
         *
         * **落第にはしない** —— 製品は悪くない。**判断保留にして、シートを直させる。**
         */
        if (wasAlreadyThere(expectation, before)) {
          return withDates({
            aiResult: 'BLOCKED',
            note: alreadyThereMessage(expectation.text),
          });
        }
        break;
      }
      /**
       * **落ちると言う前に、必ずもう一度見る**（2026-09-14）。
       *
       * デスクトップの画面読みは**実物で 7 秒**かかる。締切だけで切ると、
       * **1 回目を読み終えた時点で既に過ぎていて**、読み直しが
       * **いちばん要る相手に効かない。**
       */
      if (tries >= MIN_EXPECTATION_TRIES && Date.now() >= until) break;
      await sleep(stepMs);
    }

    /**
     * **見る場所を、人へ渡す前に指す**（2026-09-24・人の指示）。
     *
     * 何の一覧なのか分からない。矢印や赤い枠線で案内できないか、という指摘。
     *
     * 矢印と枠は、いままで**AI が押した所にしか出なかった。**
     * **判定するのは人**なので、**人が見る場所**を指す。
     * **通ったときも指す** —— 人はそこを見て置くので、**通った行こそ要る。**
     *
     * **見つからなくても進む** —— 指せないことは、判定できないことではない。
     * **持たない相手もある**（口が任意）。
     */
    // **指せるのは、画面に在る文字だけ。**無いもの・HTML の中は指さない。
    if ((expectation.kind === 'contains' || expectation.kind === 'more') && !readsHtml) {
      await ctx.session.locate?.(expectation.text).catch(() => false);
    }

    const spent = Math.round((Date.now() - began) / 100) / 10;
    const waited = tries > 1 ? `${String(spent)} 秒のあいだに ${String(tries)} 回見ても` : '';

    if (expectation.kind === 'absent') {
      if (aiResult === 'FAIL') {
        return withDates({
          aiResult,
          note: `${where}に「${expectation.text}」が在った（無いはずのもの）`,
        });
      }
      /**
       * **待ち切ったことと、その先は見ていないことを書く**（C123）。
       * 「無い」は時点の話でしかない。読んだ人が「そのあと出たのでは？」を自分で確かめられるようにする。
       * **押す前にも無かった**なら、それも添える（止めはしない —— 状態の確認に使う言い方なので）。
       */
      const beforeNote =
        !readsHtml && before !== undefined && !before.includes(expectation.text)
          ? '。押す前にも無かった'
          : '';
      return withDates({
        aiResult,
        note:
          `${waited}${where}に「${expectation.text}」が現れなかったことだけを見た` +
          `（それより後は見ていない）${beforeNote}`,
      });
    }

    /** **数を比べた注記**（束 C）。読んだ数と、何と比べたかを残す（人が追えるように）。 */
    if (expectation.kind === 'number') {
      const n = readNumber(expectation, screenText);
      const against = `${String(expectation.value)} ${NUMBER_WORDS[expectation.op]}`;
      if (aiResult === 'PASS') {
        return withDates({
          aiResult,
          note: `${where}の「${expectation.text}」の N は ${String(n ?? '?')}（${against}）`,
        });
      }
      return withDates({
        aiResult,
        note:
          n === undefined
            ? `${waited}${where}に「${expectation.text}」の形の文字が現れなかった`
            : `${waited}${where}の「${expectation.text}」の N は ${String(n)} で、${against}ではない`,
      });
    }

    /** **新しく出たかの注記**（束 C）。押す前と押したあとの数を残す。 */
    if (expectation.kind === 'more') {
      const was = countOf(before ?? '', expectation.text);
      const now = countOf(screenText, expectation.text);
      const counts = `押す前 ${String(was)} → ${String(now)}`;
      return withDates({
        aiResult,
        note:
          aiResult === 'PASS'
            ? `${where}に「${expectation.text}」が新しく出た（${counts}）`
            : `${waited}${where}に「${expectation.text}」は新しく出なかった（${counts}）`,
      });
    }

    if (aiResult === 'PASS') {
      return withDates({
        aiResult,
        note: `${where}に「${expectation.text}」が在ることだけを見た`,
      });
    }
    /**
     * **待ち切ったことを書く。**
     *
     * > 一度も見なかったのか、待ったのに来なかったのかを区別しません。
     *
     * 分けて書けば、読んだ人は「まだ出ていないだけでは？」を自分で確かめられる。
     */
    /**
     * **どれだけ待って、何回見たかを出す。**
     *
     * 時間だけだと「何回見たか」が分からず、回数だけだと
     * 「まだ出ていないだけでは？」を人が判断できない。**両方要る。**
     * 時間は**実際にかかった分**（相手が遅ければ、決めた締切より長くなる）。
     */
    return withDates({
      aiResult,
      note: `${waited}${where}に「${expectation.text}」が現れなかった`,
    });
  };
}

/**
 * **その種類の字を除いた文字の読み方**（束 C「ボタンの字は除く」）。
 * 除く種類が無ければ、相手が言えなければ `undefined`（呼ぶ側が画面の文字を使うか判断保留にする）。
 */
function exceptReader(
  session: TargetSession,
  kind: ElementKind | undefined,
): ((session: TargetSession) => Promise<string>) | undefined {
  if (kind === undefined) return undefined;
  const textExcept = session.textExcept?.bind(session);
  if (textExcept === undefined) return undefined;
  return () => textExcept(kind);
}

/** `judgeWithinField` が返す、絵の画素の枠の言い方。 */
const boxWords = (b: { x: number; y: number; width: number; height: number }): string =>
  `${String(Math.round(b.x))},${String(Math.round(b.y))} ${String(Math.round(b.width))}×${String(Math.round(b.height))}`;

/**
 * **「X」が「欄」の中に出る、を枠で見る**（2026-12-16・束 C）。
 *
 * 出るまで少し読み直すのは `contains` と同じ（通れば即座に抜ける）。文字の枠は毎回聞く（出るのを待つ）。
 * 欄の枠も毎回聞く（欄そのものが押したあとに出ることがある）。
 */
async function judgeWithinField(
  ctx: CaseContext,
  expectation: { readonly kind: 'within'; readonly text: string; readonly field: string },
  before: string | undefined,
  options: SheetCaseRunnerOptions,
  rowWaitMs: number | undefined,
): Promise<CaseVerdict> {
  const session = ctx.session;
  if (session.textBoxes === undefined || session.fieldBoxes === undefined) {
    return {
      aiResult: 'BLOCKED',
      note:
        'この相手は文字と欄の枠を言えないので、「欄の中に出る」は見られない' +
        `（在るかだけなら「${expectation.text}」と表示される、と書く）`,
    };
  }
  if (wasAlreadyThere(expectation, before)) {
    return { aiResult: 'BLOCKED', note: alreadyThereMessage(expectation.text) };
  }
  const waitMs = rowWaitMs ?? options.expectation?.waitMs ?? DEFAULT_EXPECTATION_WAIT_MS;
  const stepMs = options.expectation?.stepMs ?? DEFAULT_EXPECTATION_STEP_MS;
  const began = Date.now();
  const until = began + waitMs;
  let tries = 0;
  let fieldState: 'absent' | 'found' = 'absent';
  let verdict = judgeWithin([], []);
  for (;;) {
    let texts: readonly { x: number; y: number; width: number; height: number }[];
    let fields: readonly { x: number; y: number; width: number; height: number }[];
    try {
      texts = await session.textBoxes(expectation.text);
      const found = await session.fieldBoxes(expectation.field);
      fieldState = found.state;
      fields = found.state === 'found' ? found.boxes : [];
    } catch (error: unknown) {
      return { aiResult: 'BLOCKED', note: `画面の枠を読めない: ${errorMessage(error)}` };
    }
    tries += 1;
    verdict = judgeWithin(texts, fields);
    if (verdict.result === 'PASS') break;
    if (tries >= MIN_EXPECTATION_TRIES && Date.now() >= until) break;
    await sleep(stepMs);
  }
  await session.locate?.(expectation.text).catch(() => false);
  const spent = Math.round((Date.now() - began) / 100) / 10;
  const waited = tries > 1 ? `${String(spent)} 秒のあいだに ${String(tries)} 回見ても` : '';
  if (verdict.result === 'PASS' && verdict.text !== undefined && verdict.field !== undefined) {
    return {
      aiResult: 'PASS',
      note:
        `「${expectation.field}」の枠の中に「${expectation.text}」が在った` +
        `（文字 ${boxWords(verdict.text)}・枠 ${boxWords(verdict.field)}）`,
    };
  }
  if (verdict.text === undefined) {
    return {
      aiResult: 'FAIL',
      note: `${waited}画面に「${expectation.text}」が現れなかった`,
    };
  }
  if (fieldState === 'absent') {
    return {
      aiResult: 'FAIL',
      note:
        `${waited}「${expectation.text}」は在る（${boxWords(verdict.text)}）が、` +
        `「${expectation.field}」の欄が画面に無い`,
    };
  }
  return {
    aiResult: 'FAIL',
    note:
      `${waited}「${expectation.text}」は在る（${boxWords(verdict.text)}）が、` +
      `「${expectation.field}」の枠の外`,
  };
}
