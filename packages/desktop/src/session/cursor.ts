import type { HumanInput, SessionCase, SessionPhase } from '@git-qa/core/session';

import type { KeyCommand } from './keys.js';

/**
 * 「いま見ているケース」の動かし方と、打鍵の宛先。
 *
 * **押した判定が別のケースに付くのが一番まずい**ので、ここを検査で固める。
 */

/**
 * 前後に動かす。**シートの全部のケースを行き来する。**
 *
 * 2026-09-07 まで「走り終わったケースの中だけ」に絞っていた。判定を置けないケースへは
 * 行かせない、という考えだったが、下の矢印を押しても最後まで行けない、と人に指摘された。
 *
 * **見るのと置くのは別。**キーの説明も「次のケースを見る」と書いてある。
 * 先に何が来るかを見るのは当たり前の動きで、止める理由が無い。
 * 置けないケースへ置こうとしたときに、そこで理由を出せばよい（`whyCannotPlace`）。
 */
export function nextCursor(
  cases: readonly SessionCase[],
  cursor: number | undefined,
  awaiting: number | undefined,
  step: -1 | 1,
): number | undefined {
  const visitable = cases.map((c) => c.no);
  if (visitable.length === 0) return undefined;

  const from = cursor ?? awaiting ?? visitable[0];
  const at = from === undefined ? 0 : visitable.indexOf(from);
  const index = Math.min(Math.max((at === -1 ? 0 : at) + step, 0), visitable.length - 1);
  return visitable[index];
}

/**
 * 打鍵を、送る形へ直す。**見ているケースへ置く。**
 * 移動の指示（前後）は画面の中の話なので、ここでは送らない。
 */
export function humanInputFor(
  command: KeyCommand,
  caseNo: number | undefined,
): HumanInput | undefined {
  if (caseNo === undefined) return undefined;
  if (command.kind === 'advance') return { kind: 'advance', caseNo };
  // **止めるのは判定ではない。**まだ走っていないケースを見ていても、止められる。
  if (command.kind === 'stop') return { kind: 'stop', caseNo };
  if (command.kind === 'verdict') {
    return { kind: 'verdict', caseNo, humanResult: command.humanResult };
  }
  // 撮って残す（C138）。見ているケースの番号で送る —— 実行器は待っているケース宛てだけ撮る。
  if (command.kind === 'shot') return { kind: 'shot', caseNo };
  return undefined;
}

/**
 * 置けない理由。**置けるなら `undefined`。**
 *
 * 打鍵を送った瞬間に記号を光らせていたが、**受け取られたかは見ていなかった**
 * （2026-09-07）。実行器はまだ走っていないケースへの判定を捨てるので、
 * **置いていないのに置いた合図だけが出ていた。**黙って捨てるより悪い。
 */
export function whyCannotPlace(
  cases: readonly SessionCase[],
  caseNo: number | undefined,
  phase: SessionPhase,
): string | undefined {
  if (phase === 'finished') return 'この検証は終わっている。証跡はもう書かれた';
  if (caseNo === undefined) return 'どのケースへ置くかが決まっていない';

  const subject = cases.find((c) => c.no === caseNo);
  if (subject === undefined) return `そのケースがこのシートに無い（${String(caseNo)}）`;
  // 走っていなければ置けない。`aiResult` がその印。
  if (subject.aiResult === undefined) {
    return 'このケースはまだ走っていない。AI が操作していないので、見て判断する材料が無い';
  }
  return undefined;
}

/**
 * **人の番の打鍵**（C147・シートの `（人）ログインする`）。人の番でなければ `undefined`（いつもの道）。
 *
 * Space は「済んだ」として待っている件へ送る。いつもの道を通すと、まだ機械の判定が無い件なので
 * 「まだ走っていない」で止まり、置いた合図（AUTO_PASS）まで光る。判定のキーは送らずに理由を返す。
 * 撮る・拡大・見る件の移動は判定ではないので、いつもの道へ返す。
 */
export function handingInput(
  command: KeyCommand,
  state: { readonly awaiting?: number; readonly handing?: { readonly task: string } },
): { send: HumanInput } | { error: string } | undefined {
  if (state.handing === undefined || state.awaiting === undefined) return undefined;
  if (command.kind === 'advance') return { send: { kind: 'advance', caseNo: state.awaiting } };
  if (command.kind === 'verdict') {
    return { error: `人の番です（${state.handing.task}）。済んだら Space、止めるなら Esc` };
  }
  return undefined;
}
