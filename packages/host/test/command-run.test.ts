import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseTestSpecTsv, validateRun } from '@git-qa/core';

import { runCommandSheet } from '../src/command-run.js';

/**
 * **画面の無い相手の入口**（C146）。端末で全文を見せて聞き、流し、機械の判定を見せて人が置く。
 */
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'git-qa-cmdrun-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const sheet = parseTestSpecTsv(
  [
    '#! md-business:test-spec-tsv/v1',
    '# タイトル: 画面の無い相手',
    'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
    '1\t挨拶が出る\t「echo hello」を流す\t出力に「hello」が出る',
    '2\t落ちる\t「exit 3」を流す\t終了コードが 0',
  ].join('\r\n'),
);

const run = (answers: string[], sheetToRun = sheet) => {
  const asked: string[] = [];
  const written: string[] = [];
  return {
    asked,
    written,
    done: runCommandSheet({
      sheet: sheetToRun,
      sheetRef: { path: 'cli.tsv', sha256: '0'.repeat(64) },
      runId: '20261223-040000',
      runsRoot: join(dir, 'runs'),
      cwd: dir,
      operator: { handle: 'octocat' },
      source: 'example/cli-tool',
      timeoutMs: 5000,
      ask: (question) => {
        asked.push(question);
        return Promise.resolve(answers.shift() ?? '');
      },
      write: (text) => {
        written.push(text);
      },
    }),
  };
};

describe('runCommandSheet', () => {
  it('毎回全文を見せて聞き、押されたら流し、人が判定を置く', async () => {
    // 1 件目：流す → 人は VERIFIED。2 件目：流す → 人は FAIL。
    const { asked, done } = run(['y', 'v', 'y', 'f']);
    const result = await done;

    expect(asked.filter((q) => q.includes('echo hello'))).toHaveLength(1);
    expect(asked.filter((q) => q.includes('exit 3'))).toHaveLength(1);
    expect(result.mode).toBe('assisted');
    expect(result.cases.map((c) => [c.aiResult, c.result])).toEqual([
      ['PASS', 'VERIFIED'],
      ['FAIL', 'FAIL'],
    ]);
    expect(result.cases[0]?.commands?.[0]?.command).toBe('echo hello');
    expect(result.target).toEqual({
      kind: 'command',
      build: { source: 'example/cli-tool', label: 'command' },
    });
    expect(validateRun(result).errors).toEqual([]);
    // 証跡はファイルに書かれている。
    const saved = JSON.parse(
      await readFile(join(dir, 'runs', '20261223-040000', 'run.json'), 'utf8'),
    ) as { cases: unknown[] };
    expect(saved.cases).toHaveLength(2);
  });

  /** 押さなければ流さない。その件は人へ回る（機械は合格を出さない）。 */
  it('流さないと答えたら、その件は流さずに判断保留', async () => {
    const { done } = run(['n', 's', 'y', 'f']);
    const result = await done;
    expect(result.cases[0]?.aiResult).toBe('BLOCKED');
    expect(result.cases[0]?.note).toContain('流さなかった');
    expect(result.cases[0]?.result).toBe('SKIP');
  });

  /** **人がやる行**（C147）。端末で人の番を出し、済んだと答えたら次の行から流す。 */
  it('（人）の行は人の番を出し、済んだら続けて、足跡に人のハンドルを残す', async () => {
    const withHuman = parseTestSpecTsv(
      [
        '#! md-business:test-spec-tsv/v1',
        '# タイトル: 人の番がある',
        'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
        '1\tログインのあと\t1. （人）ログインする\\n2. 「echo ok」を流す\t出力に「ok」が出る',
      ].join('\r\n'),
    );
    const { asked, done } = run(['y', 'y', 'v'], withHuman);
    const result = await done;
    expect(asked[0]).toContain('人の番');
    expect(asked[0]).toContain('ログインする');
    expect(result.cases[0]?.result).toBe('VERIFIED');
    expect(result.cases[0]?.steps[0]).toEqual(
      expect.objectContaining({ label: '（人）ログインする', humanBy: 'octocat' }),
    );
  });

  it('人の番で済んでいないと答えたら、その件は判断保留', async () => {
    const withHuman = parseTestSpecTsv(
      [
        '#! md-business:test-spec-tsv/v1',
        '# タイトル: 人の番がある',
        'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
        '1\tログインのあと\t（人）ログインする\t出力に「ok」が出る',
      ].join('\r\n'),
    );
    const { done } = run(['n', 'b'], withHuman);
    const result = await done;
    expect(result.cases[0]?.aiResult).toBe('BLOCKED');
    expect(result.cases[0]?.note).toContain('人が済ませなかった');
  });
});
