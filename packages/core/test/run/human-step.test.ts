import { describe, expect, it } from 'vitest';

import { createFakeAdapter } from '../../src/adapter/fake.js';
import type { TargetSession } from '../../src/adapter/types.js';
import {
  EXPECTATION_COLUMN,
  STEPS_COLUMN,
  createSheetCaseRunner,
} from '../../src/run/case-runner.js';
import type { CaseContext, HumanHand } from '../../src/run/execute.js';
import { planSteps } from '../../src/run/steps.js';

/**
 * **「ここは人がやる」行**（C147）。`（人）ログインする` と書いた行で人へ渡し、
 * 人が済ませたら次の行から機械が続ける。
 */
describe('planSteps — 人がやる行（C147）', () => {
  it('（人）で始まる行は、人へ渡す手順になる', () => {
    expect(planSteps('1. （人）ログインする', { humanHand: true })).toEqual([
      { kind: 'human', text: '（人）ログインする', task: 'ログインする' },
    ]);
  });

  it('「人:」「人：」「(人)」でも書ける', () => {
    const planned = planSteps('人: 二段階認証のコードを入れる\n人：同意する\n(人) 写真を選ぶ', {
      humanHand: true,
    });
    expect(planned.map((s) => (s.kind === 'human' ? s.task : s.kind))).toEqual([
      '二段階認証のコードを入れる',
      '同意する',
      '写真を選ぶ',
    ]);
  });

  it('人へ渡す口が無い実行（自動）では、保留になる', () => {
    const [step] = planSteps('（人）ログインする');
    expect(step?.kind).toBe('hold');
    expect(step?.kind === 'hold' ? step.reason : '').toContain('人が見ている実行');
  });

  it('中身の無い（人）は読めない', () => {
    const [step] = planSteps('（人）', { humanHand: true });
    expect(step?.kind).toBe('hold');
  });
});

const context = (
  session: TargetSession,
  steps: string,
  expected: string,
  extra: Partial<CaseContext> = {},
): CaseContext => {
  const cells = { [STEPS_COLUMN]: steps, [EXPECTATION_COLUMN]: expected };
  return {
    subject: {
      no: 1,
      title: 'ログインしたあとの画面',
      row: { index: 0, line: 5, cells, rawCells: cells, raw: '' },
    },
    session,
    step: () => undefined,
    ...extra,
  };
};

const runner = (screen: () => string) =>
  createSheetCaseRunner({
    readScreenText: () => Promise.resolve(screen()),
    expectation: { waitMs: 0, stepMs: 1 },
  });

describe('createSheetCaseRunner — 人がやる行（C147）', () => {
  it('人が済ませたら、次の行から機械が続ける', async () => {
    const session = await createFakeAdapter({ kind: 'android' }).connect();
    let screen = 'ログイン';
    const asked: string[] = [];
    const notes: string[] = [];
    const handToHuman = (task: string): Promise<HumanHand> => {
      asked.push(task);
      screen = 'マイページ 設定';
      return Promise.resolve({ done: true, by: 'qa-handle' });
    };
    const verdict = await runner(() => screen)(
      context(
        session,
        '1. （人）ログインする\n2. 「設定」をタップする',
        '「マイページ」と表示される',
        {
          handToHuman,
          note: (detail) => notes.push(detail),
          byHuman: (by) => notes.push(`by:${by}`),
        },
      ),
    );
    expect(asked).toEqual(['ログインする']);
    expect(notes).toContain('by:qa-handle');
    expect(verdict.aiResult).toBe('PASS');
  });

  it('人が済ませなかったら、その行で止めて判断保留', async () => {
    const session = await createFakeAdapter({ kind: 'android' }).connect();
    const verdict = await runner(() => 'ログイン')(
      context(session, '（人）ログインする', '「マイページ」と表示される', {
        handToHuman: () => Promise.resolve({ done: false, reason: '止めた' }),
      }),
    );
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('「（人）ログインする」');
    expect(verdict.note).toContain('止めた');
  });

  it('人へ渡す口が無ければ、触る前に判断保留', async () => {
    const session = await createFakeAdapter({ kind: 'android' }).connect();
    const verdict = await runner(() => 'ログイン')(
      context(session, '（人）ログインする\n「設定」をタップする', '「マイページ」と表示される'),
    );
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('人が見ている実行');
  });
});
