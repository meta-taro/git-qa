import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import {
  type ExecuteRunOptions,
  type SheetRef,
  checkPreconditions,
  createFakeAdapter,
  executeRun,
  parseTestSpecTsv,
  sheetPreconditions,
  validateRun,
} from '../../src/index.js';

/**
 * **前提を機械が確かめる**（12 月の改善案の束 F）。
 *
 * `# 前提:` は文だけだった。建っているはずのサーバが落ちていると、全部の行が FAIL になり、
 * 製品の不具合と見分けが付かない。**期待結果と同じ言い方で書いた文だけ**を、1 件目の前に画面で見る。
 * 満たしていなければ、どの件も走らせずに止め、証跡に「前提が満たされていない」と残す。
 */

const sheetText = (precondition: string): string =>
  [
    '#! md-business:test-spec-tsv/v1',
    '# タイトル: 前提の試し',
    `# 前提: ${precondition}`,
    'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
    '1\t開ける\t1. 開く\t一覧が出る',
    '2\t保存できる\t1. 保存する\t一覧に出る',
  ].join('\r\n');

const sheetRef = (text: string): SheetRef => ({
  path: 'docs/001.tsv',
  sha256: createHash('sha256').update(text).digest('hex'),
});

const options = (
  precondition: string,
  overrides: Partial<ExecuteRunOptions> = {},
): ExecuteRunOptions => {
  const text = sheetText(precondition);
  return {
    runId: '20261223-090000',
    sheet: parseTestSpecTsv(text),
    sheetRef: sheetRef(text),
    adapter: createFakeAdapter({ recording: { requested: false } }),
    operator: { handle: 'octocat' },
    mode: 'auto',
    runCase: () => Promise.resolve({ aiResult: 'PASS' as const }),
    ...overrides,
  };
};

const screen = (text: string) => (): Promise<string> => Promise.resolve(text);

describe('sheetPreconditions — 確かめられる文だけを拾う', () => {
  it('期待結果の言い方の文だけを拾い、ほかの文は人が読む文のまま残す', () => {
    const found = sheetPreconditions({
      前提: '英語表示で起動していること。「接続済み」と表示される。「エラー」が表示されない',
    });
    expect(found.map((one) => one.text)).toEqual([
      '「接続済み」と表示される',
      '「エラー」が表示されない',
    ]);
  });

  it('前提が無い・文だけなら、何も拾わない', () => {
    expect(sheetPreconditions({})).toEqual([]);
    expect(sheetPreconditions({ 前提: '英語表示で起動していること' })).toEqual([]);
  });

  /** 前提で「押す前」と比べる言い方は意味を持たない。黙って通さず、シートを直させる。 */
  it('「新しく出る」「欄の中」は前提に書けない', () => {
    expect(() => sheetPreconditions({ 前提: '「未読」が新しく出る' })).toThrow(/前提/);
    expect(() =>
      sheetPreconditions({ 前提: '「保存しました」が「メッセージ」の中に表示される' }),
    ).toThrow(/前提/);
  });
});

describe('checkPreconditions — 画面で見る', () => {
  it('在る・無いの両方を満たせば met', async () => {
    const result = await checkPreconditions({
      checks: sheetPreconditions({ 前提: '「接続済み」と表示される。「エラー」が表示されない' }),
      read: screen('接続済み 一覧'),
      waitMs: 0,
      now: () => new Date('2026-12-23T00:00:00Z'),
    });
    expect(result).toEqual({
      at: '2026-12-23T00:00:00.000Z',
      checked: ['「接続済み」と表示される', '「エラー」が表示されない'],
      met: true,
    });
  });

  it('満たしていない文を理由に書く', async () => {
    const result = await checkPreconditions({
      checks: sheetPreconditions({ 前提: '「接続済み」と表示される' }),
      read: screen('接続できません'),
      waitMs: 0,
    });
    expect(result?.met).toBe(false);
    expect(result?.reason).toContain('「接続済み」と表示される');
  });

  /** 読めないことを満たしたことにしない。 */
  it('画面が読めなければ満たしていない', async () => {
    const result = await checkPreconditions({
      checks: sheetPreconditions({ 前提: '「接続済み」と表示される' }),
      read: () => Promise.reject(new Error('窓が無い')),
      waitMs: 0,
    });
    expect(result?.met).toBe(false);
    expect(result?.reason).toContain('窓が無い');
  });

  /** 遅れて出る画面（サーバの返事待ち）を、1 回読んだだけで不成立にしない。 */
  it('待つ長さの間は読み直す', async () => {
    let reads = 0;
    const result = await checkPreconditions({
      checks: sheetPreconditions({ 前提: '「接続済み」と表示される' }),
      read: () => {
        reads += 1;
        return Promise.resolve(reads < 3 ? '接続中' : '接続済み');
      },
      waitMs: 1000,
      stepMs: 1,
    });
    expect(result?.met).toBe(true);
  });
});

describe('executeRun — 前提が満たされていなければ走らせない', () => {
  it('どの件も走らせず、証跡に理由を残し、終わりの時刻を押さない', async () => {
    const ran: number[] = [];
    const run = await executeRun(
      options('「接続済み」と表示される', {
        precondition: (session) =>
          checkPreconditions({
            checks: sheetPreconditions({ 前提: '「接続済み」と表示される' }),
            read: () => session.observe().then(() => '接続できません'),
            waitMs: 0,
          }),
        runCase: (ctx) => {
          ran.push(ctx.subject.no);
          return Promise.resolve({ aiResult: 'PASS' as const });
        },
      }),
    );

    expect(ran).toEqual([]);
    expect(run.cases).toEqual([]);
    expect(run.precondition?.met).toBe(false);
    // 止まった実行は「途中」。直してから続きで流せる。
    expect(run.finishedAt).toBeUndefined();
    expect(validateRun(run).errors).toEqual([]);
  });

  it('満たしていれば、いつも通り走らせ、確かめた文を残す', async () => {
    const run = await executeRun(
      options('「接続済み」と表示される', {
        precondition: () =>
          checkPreconditions({
            checks: sheetPreconditions({ 前提: '「接続済み」と表示される' }),
            read: screen('接続済み'),
            waitMs: 0,
          }),
      }),
    );

    expect(run.cases.map((c) => c.no)).toEqual([1, 2]);
    expect(run.precondition).toMatchObject({ met: true, checked: ['「接続済み」と表示される'] });
    expect(run.finishedAt).toBeDefined();
    expect(validateRun(run).errors).toEqual([]);
  });

  it('確かめる前提が無ければ、証跡に欄を作らない', async () => {
    const run = await executeRun(options('英語表示で起動していること'));
    expect(run.precondition).toBeUndefined();
  });
});
