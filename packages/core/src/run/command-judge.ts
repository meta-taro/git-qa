/**
 * **コマンドの終わり方を判定する**（C146・画面の無い相手）。
 *
 * 出力・終了コード・ファイルの末尾は、流し終えた時点で決まっている（画面のように遅れて描かれない）。
 * なので読み直しは要らず、1 回で決める。**決めるのは機械の判定まで**で、人の判定は今まで通り人が置く。
 */
import type { CommandOutcome, TargetSession } from '../adapter/types.js';
import type { CaseVerdict } from './execute.js';
import type {
  ExpectationAbsent,
  ExpectationContains,
  ExpectationExit,
  ExpectationFileTail,
} from './steps.js';

/** コマンドの結果で見る期待。 */
export type CommandExpectation =
  | ExpectationExit
  | ExpectationFileTail
  | ((ExpectationContains | ExpectationAbsent) & { readonly source: 'output' });

/** その期待がコマンドの結果で見るものか。 */
export function isCommandExpectation(expectation: {
  readonly kind: string;
}): expectation is CommandExpectation {
  if (expectation.kind === 'exit' || expectation.kind === 'fileTail') return true;
  return 'source' in expectation && expectation.source === 'output';
}

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** 出力の末尾。注記に添えて、人が証跡だけで追えるようにする。 */
function tailOf(text: string, lines = 5): string {
  return text.trimEnd().split(/\r?\n/).slice(-lines).join('\n');
}

/**
 * 判定する。**その件でコマンドを流していなければ判断保留** —— 前の件の出力で通さない。
 * ファイルの末尾は、コマンドを流していなくても見られる（読む口があれば）。
 */
export async function judgeCommandExpectation(
  session: TargetSession,
  expectation: CommandExpectation,
  last: CommandOutcome | undefined,
): Promise<CaseVerdict> {
  if (expectation.kind === 'fileTail') return judgeFileTail(session, expectation);
  if (last === undefined) {
    return {
      aiResult: 'BLOCKED',
      note: 'この件ではコマンドを流していないので、出力も終了コードも無い（手順に「…」を流す、と書く）',
    };
  }
  // **時間切れは落第にしない** —— 製品が止まったのか、上限が短いのかは機械には分からない。
  if (last.timedOut) {
    return {
      aiResult: 'BLOCKED',
      note: `時間の上限で止めた（${String(Math.round(last.durationMs / 1000))} 秒）。出力の末尾:\n${tailOf(last.output)}`,
    };
  }
  if (expectation.kind === 'exit') {
    const said = last.exitCode === null ? '合図で終わった' : String(last.exitCode);
    return last.exitCode === expectation.code
      ? { aiResult: 'PASS', note: `終了コードは ${said}` }
      : {
          aiResult: 'FAIL',
          note: `終了コードは ${said}（${String(expectation.code)} のはず）。出力の末尾:\n${tailOf(last.output)}`,
        };
  }
  const found = last.output.includes(expectation.text);
  if (expectation.kind === 'absent') {
    return found
      ? { aiResult: 'FAIL', note: `出力に「${expectation.text}」が在った（無いはずのもの）` }
      : { aiResult: 'PASS', note: `出力に「${expectation.text}」が無いことを見た` };
  }
  return found
    ? { aiResult: 'PASS', note: `出力に「${expectation.text}」が在ることだけを見た` }
    : {
        aiResult: 'FAIL',
        note: `出力に「${expectation.text}」が無かった。出力の末尾:\n${tailOf(last.output)}`,
      };
}

async function judgeFileTail(
  session: TargetSession,
  expectation: ExpectationFileTail,
): Promise<CaseVerdict> {
  const read = session.readFileTail?.bind(session);
  if (read === undefined) {
    return {
      aiResult: 'BLOCKED',
      note: 'この相手はファイルを読まない（ファイルの末尾を見られるのは、画面の無い相手の入口だけ）',
    };
  }
  let tail: string;
  try {
    tail = await read(expectation.path);
  } catch (error: unknown) {
    // 読めないことを通ったことにしない。
    return {
      aiResult: 'BLOCKED',
      note: `ファイル「${expectation.path}」を読めない: ${errorMessage(error)}`,
    };
  }
  return tail.includes(expectation.text)
    ? {
        aiResult: 'PASS',
        note: `ファイル「${expectation.path}」の末尾に「${expectation.text}」が在った`,
      }
    : {
        aiResult: 'FAIL',
        note: `ファイル「${expectation.path}」の末尾に「${expectation.text}」が無かった。末尾:\n${tailOf(tail)}`,
      };
}
