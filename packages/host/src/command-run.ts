import { assertRunnableSheet, createSheetCaseRunner, executeRun, sheetWaitMs } from '@git-qa/core';
import type {
  Actor,
  CaseVerdict,
  HumanHand,
  HumanResult,
  HumanVerdict,
  Run,
  SheetRef,
  TestSpecSheet,
} from '@git-qa/core';

import { createCommandSession } from './command-session.js';
import { preconditionOf } from './precondition.js';
import { runnerOf } from './release.js';
import { valuesFromEnv } from './sheet-values.js';

/**
 * **画面の無い相手を、端末で人と一緒に流す**（C146）。
 *
 * 映像の代わりに出力を端末へそのまま流し、**流す前に毎回全文を見せて聞く。**
 * 判定は今まで通り：機械が出すのは AI の判定まで、人が端末で置いたものだけが `VERIFIED`。
 * **聞く相手（`ask`）が無い入口は作らない** —— 無人ではシートのコマンドを流さない。
 */
export interface RunCommandSheetOptions {
  readonly sheet: TestSpecSheet;
  readonly sheetRef: SheetRef;
  readonly runId: string;
  readonly runsRoot: string;
  /** 流す場所（シートの置き場所）。 */
  readonly cwd: string;
  readonly operator: Actor;
  /** 何を検証したか（`target.build.source`）。シートの `# 対象:` か、起こした人が渡したもの。 */
  readonly source: string;
  /** 1 本の上限。 */
  readonly timeoutMs: number;
  /** 人に聞いて、打った 1 行を返す。 */
  readonly ask: (question: string) => Promise<string>;
  /** 人へ見せる（出力もここを通る）。 */
  readonly write: (text: string) => void;
}

/** 判定の打鍵。`v` / `f` / `b` / `s`。 */
const KEYS: Readonly<Record<string, HumanResult>> = {
  v: 'VERIFIED',
  f: 'FAIL',
  b: 'BLOCKED',
  s: 'SKIP',
};

export async function runCommandSheet(options: RunCommandSheetOptions): Promise<Run> {
  assertRunnableSheet(options.sheet);
  const { session, lastOutput } = createCommandSession({
    cwd: options.cwd,
    timeoutMs: options.timeoutMs,
    echo: options.write,
    build: { source: options.source, label: 'command' },
    confirm: async (command) => {
      const answer = await options.ask(
        `\n── 流します（シートに書いたまま・場所 ${options.cwd}）──\n${command}\n` +
          '流すなら y、流さないならそれ以外: ',
      );
      return answer.trim().toLowerCase() === 'y';
    },
  });
  const read = (): Promise<string> => Promise.resolve(lastOutput());
  const waitMs = sheetWaitMs(options.sheet.meta);
  const runCase = createSheetCaseRunner({
    readScreenText: read,
    values: valuesFromEnv(process.env),
    ...(waitMs === undefined ? {} : { expectation: { waitMs } }),
  });

  return executeRun({
    runId: options.runId,
    sheet: options.sheet,
    sheetRef: options.sheetRef,
    session,
    operator: options.operator,
    runner: runnerOf(),
    mode: 'assisted',
    precondition: preconditionOf(options.sheet.meta, read, waitMs === undefined ? {} : { waitMs }),
    runsRoot: options.runsRoot,
    onProgressError: (reason) => {
      options.write(`[git-qa] 途中経過を書けなかった: ${reason}\n`);
    },
    runCase,
    askHuman: (ctx, verdict) => askVerdict(options, ctx.subject.no, verdict),
    askHumanStep: (ctx, task) => askHand(options, ctx.subject.no, task),
  });
}

/** **人の番**（C147）。やることを見せて、済んだかを聞く。`y` だけが「済んだ」。 */
async function askHand(
  options: RunCommandSheetOptions,
  no: number,
  task: string,
): Promise<HumanHand> {
  const answer = await options.ask(
    `\n── No.${String(no)} 人の番 ──\n${task}\n済んだら y、止めるならそれ以外: `,
  );
  return answer.trim().toLowerCase() === 'y'
    ? { done: true, by: options.operator.handle }
    : { done: false, reason: '端末で止めた' };
}

/** 機械の判定を見せて、人の判定を 1 つ受け取る。知らない打鍵は聞き直す。 */
async function askVerdict(
  options: RunCommandSheetOptions,
  no: number,
  verdict: CaseVerdict,
): Promise<HumanVerdict> {
  options.write(`\nNo.${String(no)} 機械の判定: ${verdict.aiResult}\n${verdict.note ?? ''}\n`);
  for (;;) {
    const answer = (await options.ask('判定（v=VERIFIED / f=FAIL / b=BLOCKED / s=SKIP）: '))
      .trim()
      .toLowerCase();
    const humanResult = KEYS[answer];
    if (humanResult !== undefined) return { humanResult, by: options.operator.handle };
  }
}
