/**
 * **前提を機械が確かめる**（12 月の改善案の束 F・C145）。
 *
 * `# 前提:` は人が読む文だけだった。建っているはずのサーバが落ちていると、全部の行が FAIL になり、
 * **製品の不具合と見分けが付かない。**期待結果と同じ言い方（`「接続済み」と表示される`）で書いた文だけを、
 * 1 件目の前に画面で見る。ほかの文は、今まで通り人が読む文のまま。
 */
import {
  type ExpectationAbsent,
  type ExpectationContains,
  type ExpectationNumber,
  judgeExpectation,
  planExpectation,
  settlesExpectation,
} from './steps.js';
import type { TargetSession } from '../adapter/types.js';
import type { RunPrecondition } from './types.js';
import { sheetWaitMs } from './wait.js';

/** シートの見出し。`# 前提: 「接続済み」と表示される` */
export const PRECONDITION_KEY = '前提';

/** 画面で見られる前提の 1 文。 */
export interface PreconditionCheck {
  /** シートに書かれたままの文（証跡に残す）。 */
  readonly text: string;
  readonly expectation: ExpectationContains | ExpectationAbsent | ExpectationNumber;
}

const DEFAULT_WAIT_MS = 2000;
const DEFAULT_STEP_MS = 200;

/**
 * `# 前提:` から、画面で見られる文を拾う。文は「。」と改行で切る。
 *
 * **「新しく出る」「欄の中」「HTML に」「種類の字を除く」は投げる** —— 押す前と比べる・枠を聞く・
 * 相手を選ぶ言い方で、前提の時点では同じ意味を持たない。黙って人の文に落とすと、
 * **確かめたつもりの前提が確かめられていない**（C20）。
 */
export function sheetPreconditions(meta: Record<string, string>): PreconditionCheck[] {
  const said = meta[PRECONDITION_KEY];
  if (said === undefined) return [];
  const checks: PreconditionCheck[] = [];
  for (const sentence of said.split(/[。\n]/)) {
    const text = sentence.trim();
    if (text === '') continue;
    const expectation = planExpectation(text);
    if (expectation.kind === 'hold') continue;
    if (
      expectation.kind === 'more' ||
      expectation.kind === 'within' ||
      expectation.kind === 'exit' ||
      expectation.kind === 'fileTail' ||
      ('source' in expectation && expectation.source !== undefined) ||
      ('except' in expectation && expectation.except !== undefined)
    ) {
      throw new Error(
        `シートの見出し「# ${PRECONDITION_KEY}:」に書けない言い方: ${text}。` +
          '前提は「…」と表示される／表示されない／「N 件」の N が 3 以上、のどれかで書く',
      );
    }
    checks.push({ text, expectation });
  }
  return checks;
}

export interface CheckPreconditionsOptions {
  readonly checks: readonly PreconditionCheck[];
  /** 画面の文字を読む口（期待結果と同じもの）。 */
  readonly read: () => Promise<string>;
  /** 出るまで待つ長さ。**シートの `# 待つ:` と同じ**（無ければ 2 秒）。 */
  readonly waitMs?: number;
  readonly stepMs?: number;
  readonly now?: () => Date;
}

/**
 * 前提を画面で見る。**確かめる文が無ければ `undefined`**（証跡に欄を作らない）。
 *
 * 期待結果と同じく、**在るは出た時点で、無いは待ち切って**決める。
 * **読めないことを満たしたことにしない**（C20）。
 */
export async function checkPreconditions(
  options: CheckPreconditionsOptions,
): Promise<RunPrecondition | undefined> {
  if (options.checks.length === 0) return undefined;
  const at = (options.now?.() ?? new Date()).toISOString();
  const checked = options.checks.map((one) => one.text);
  const waitMs = options.waitMs ?? DEFAULT_WAIT_MS;
  const stepMs = options.stepMs ?? DEFAULT_STEP_MS;
  const until = Date.now() + waitMs;

  for (const one of options.checks) {
    const failed = await unmet(one, options.read, until, stepMs);
    if (failed !== undefined) return { at, checked, met: false, reason: failed };
  }
  return { at, checked, met: true };
}

/** 満たしていなければ理由。満たしていれば `undefined`。 */
async function unmet(
  one: PreconditionCheck,
  read: () => Promise<string>,
  until: number,
  stepMs: number,
): Promise<string | undefined> {
  for (;;) {
    let text: string;
    try {
      text = await read();
    } catch (error: unknown) {
      return `画面の文字を読めない（${error instanceof Error ? error.message : String(error)}）: ${one.text}`;
    }
    const result = judgeExpectation(one.expectation, text);
    if (settlesExpectation(one.expectation, result)) {
      return result === 'PASS' ? undefined : `満たしていない: ${one.text}`;
    }
    if (Date.now() >= until) {
      return result === 'PASS' ? undefined : `満たしていない: ${one.text}`;
    }
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

/**
 * **`executeRun` の `precondition` に渡す口を、シートから作る**（入口ごとに同じ形で渡すため）。
 * 待つ長さはシートの `# 待つ:` と同じ。
 */
export function sheetPreconditionCheck(
  meta: Record<string, string>,
  readScreenText: (session: TargetSession) => Promise<string>,
  /** 入口が決めた待ち（期待結果と同じもの）。無ければシートの `# 待つ:`。 */
  wait: { readonly waitMs?: number; readonly stepMs?: number } = {},
): (session: TargetSession) => Promise<RunPrecondition | undefined> {
  const checks = sheetPreconditions(meta);
  const waitMs = wait.waitMs ?? sheetWaitMs(meta);
  return (session) =>
    checkPreconditions({
      checks,
      read: () => readScreenText(session),
      ...(waitMs === undefined ? {} : { waitMs }),
      ...(wait.stepMs === undefined ? {} : { stepMs: wait.stepMs }),
    });
}
