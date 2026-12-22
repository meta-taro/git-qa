import { describe, expect, it } from 'vitest';

import type { CommandOutcome, TargetSession } from '../../src/adapter/types.js';
import { createFakeAdapter } from '../../src/adapter/fake.js';
import type { CaseContext } from '../../src/run/execute.js';
import {
  EXPECTATION_COLUMN,
  STEPS_COLUMN,
  createSheetCaseRunner,
} from '../../src/run/case-runner.js';

/**
 * **画面の無い相手の 1 件**（C146）。コマンドを流し、出力・終了コード・ファイルの末尾で判定する。
 */
const context = (session: TargetSession, steps: string, expected: string): CaseContext => {
  const cells = { [STEPS_COLUMN]: steps, [EXPECTATION_COLUMN]: expected };
  return {
    subject: {
      no: 1,
      title: '試験が通る',
      row: { index: 0, line: 5, cells, rawCells: cells, raw: '' },
    },
    session,
    step: () => undefined,
  };
};

/** コマンドを流せる偽の相手。流した全文を控える。 */
const commandSession = async (
  outcome: Partial<CommandOutcome>,
  files: Record<string, string> = {},
): Promise<{ session: TargetSession; ran: string[] }> => {
  const base = await createFakeAdapter({ kind: 'android' }).connect();
  const ran: string[] = [];
  const session: TargetSession = {
    target: base.target,
    liveView: base.liveView,
    recording: base.recording,
    get isClosed() {
      return base.isClosed;
    },
    act: (action) => base.act(action),
    observe: () => base.observe(),
    screenshot: () => base.screenshot(),
    close: () => base.close(),
    runCommand: (command) => {
      ran.push(command);
      return Promise.resolve({
        output: '',
        exitCode: 0,
        timedOut: false,
        durationMs: 10,
        ...outcome,
      });
    },
    readFileTail: (path) => {
      const text = files[path];
      return text === undefined ? Promise.reject(new Error('無い')) : Promise.resolve(text);
    },
  };
  return { session, ran };
};

// 画面の文字は、前の件の出力が残っている想定（押す前と比べる元にしないこと）。
const runner = () =>
  createSheetCaseRunner({
    readScreenText: () => Promise.resolve('test result: ok'),
    expectation: { waitMs: 0, stepMs: 1 },
  });

describe('createSheetCaseRunner — コマンドを流す（C146）', () => {
  it('鉤括弧の中をそのまま流し、出力に在れば PASS', async () => {
    const { session, ran } = await commandSession({ output: 'running 3 tests\ntest result: ok' });
    const verdict = await runner()(
      context(session, '1. 「cargo test」を流す', '出力に「test result: ok」が出る'),
    );
    expect(ran).toEqual(['cargo test']);
    expect(verdict.aiResult).toBe('PASS');
  });

  it('出力に無ければ FAIL で、出力の末尾を添える', async () => {
    const { session } = await commandSession({ output: 'test result: FAILED. 1 failed' });
    const verdict = await runner()(
      context(session, '「cargo test」を流す', '出力に「test result: ok」が出る'),
    );
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('1 failed');
  });

  it('終了コード', async () => {
    const ok = await commandSession({ exitCode: 0 });
    expect((await runner()(context(ok.session, '「make」を流す', '終了コードが 0'))).aiResult).toBe(
      'PASS',
    );
    const ng = await commandSession({ exitCode: 2 });
    const verdict = await runner()(context(ng.session, '「make」を流す', '終了コードが 0'));
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('終了コードは 2');
  });

  /** 製品が止まったのか上限が短いのかは、機械には分からない。 */
  it('時間切れは落第にせず人へ回す', async () => {
    const { session } = await commandSession({
      timedOut: true,
      exitCode: null,
      durationMs: 60_000,
    });
    const verdict = await runner()(context(session, '「make」を流す', '終了コードが 0'));
    expect(verdict.aiResult).toBe('BLOCKED');
  });

  /** 前の件の出力で通さない。 */
  it('その件でコマンドを流していなければ、出力では判定しない', async () => {
    const { session } = await commandSession({});
    const verdict = await runner()(context(session, '1. 「保存」をタップする', '終了コードが 0'));
    expect(verdict.aiResult).toBe('BLOCKED');
  });

  it('ファイルの末尾', async () => {
    const { session } = await commandSession({}, { 'out.log': 'start\n完了\n' });
    const pass = await runner()(
      context(session, '「make」を流す', 'ファイル「out.log」の末尾に「完了」が出る'),
    );
    expect(pass.aiResult).toBe('PASS');
    const missing = await runner()(
      context(session, '「make」を流す', 'ファイル「none.log」の末尾に「完了」が出る'),
    );
    expect(missing.aiResult).toBe('BLOCKED');
  });

  /** 出力を画面の文字として読む言い方も、前の件の出力を「押す前から在った」にしない。 */
  it('「…」と表示される も、前の件の出力に引っかからない', async () => {
    const { session } = await commandSession({ output: 'test result: ok' });
    const verdict = await runner()(
      context(session, '「cargo test」を流す', '「test result: ok」と表示される'),
    );
    expect(verdict.aiResult).toBe('PASS');
  });

  it('流せない相手では、触らずに人へ回す', async () => {
    const session = await createFakeAdapter({ kind: 'android' }).connect();
    const verdict = await runner()(context(session, '「cargo test」を流す', '終了コードが 0'));
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('run:sheet:cli');
  });
});

describe('証跡（C146）', () => {
  it('流したコマンドの全文・終わり方・出力が件に付き、run.json の形に合う', async () => {
    const { executeRun, parseTestSpecTsv, validateRun } = await import('../../src/index.js');
    const sheet = parseTestSpecTsv(
      [
        '#! md-business:test-spec-tsv/v1',
        'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
        '1\t試験が通る\t「cargo test」を流す\t終了コードが 0',
      ].join('\r\n'),
    );
    const { session } = await commandSession({ output: 'ok\n', exitCode: 0 });
    const run = await executeRun({
      runId: '20261223-030000',
      sheet,
      sheetRef: { path: 'a.tsv', sha256: '0'.repeat(64) },
      session,
      operator: { handle: 'octocat' },
      mode: 'auto',
      runCase: runner(),
    });
    expect(run.cases[0]?.commands).toEqual([
      { command: 'cargo test', exitCode: 0, timedOut: false, durationMs: 10, output: 'ok\n' },
    ]);
    expect(validateRun(run).errors).toEqual([]);
  });
});
