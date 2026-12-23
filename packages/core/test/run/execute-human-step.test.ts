import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  type ExecuteRunOptions,
  type SheetRef,
  createFakeAdapter,
  executeRun,
  parseTestSpecTsv,
  validateRun,
} from '../../src/index.js';

/**
 * **人がやる行を、証跡に「人がした」と残す**（C147）。
 * 「ログインは人がした」が run.json から読めないと、機械が通したのか人が通したのか分からない。
 */
const SHEET_TEXT = [
  '#! md-business:test-spec-tsv/v1',
  '# タイトル: サンプル 検証シート',
  'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
  '1\tログインしたあと\t1. （人）ログインする\tマイページが出る',
].join('\r\n');

const options = (overrides: Partial<ExecuteRunOptions> = {}): ExecuteRunOptions => ({
  runId: '20261223-120000',
  sheet: parseTestSpecTsv(SHEET_TEXT),
  sheetRef: {
    path: 'docs/001.tsv',
    sha256: createHash('sha256').update(SHEET_TEXT).digest('hex'),
  } satisfies SheetRef,
  adapter: createFakeAdapter({ recording: { requested: false } }),
  operator: { handle: 'octocat' },
  mode: 'assisted',
  askHuman: () => Promise.resolve(undefined),
  runCase: async (ctx) => {
    ctx.step('（人）ログインする');
    const hand = await ctx.handToHuman?.('ログインする');
    if (hand?.done === true) ctx.byHuman?.(hand.by);
    return { aiResult: 'PASS' as const };
  },
  ...overrides,
});

const withoutAskHuman = (o: ExecuteRunOptions): ExecuteRunOptions => {
  const { askHuman: _drop, ...rest } = o;
  return rest;
};

describe('executeRun — 人がやる行（C147）', () => {
  it('人へ渡し、済ませた人のハンドルを足跡に残す', async () => {
    const asked: string[] = [];
    const run = await executeRun(
      options({
        askHumanStep: (ctx, task) => {
          asked.push(`${String(ctx.subject.no)}:${task}`);
          return Promise.resolve({ done: true, by: 'octocat' });
        },
      }),
    );
    expect(asked).toEqual(['1:ログインする']);
    expect(run.cases[0]?.steps).toEqual([
      expect.objectContaining({ label: '（人）ログインする', humanBy: 'octocat' }),
    ]);
    expect(validateRun(run).errors).toEqual([]);
  });

  it('人へ渡す口が無ければ、件は人へ渡す口を持たない', async () => {
    let seen: unknown = 'unset';
    await executeRun(
      options({
        runCase: (ctx) => {
          seen = ctx.handToHuman;
          return Promise.resolve({ aiResult: 'PASS' as const });
        },
      }),
    );
    expect(seen).toBeUndefined();
  });

  it('自動の実行には、人へ渡す口を渡せない', async () => {
    await expect(
      executeRun({
        ...withoutAskHuman(options()),
        mode: 'auto',
        askHumanStep: () => Promise.resolve({ done: true, by: 'octocat' }),
      }),
    ).rejects.toThrow(/askHumanStep/);
  });
});
