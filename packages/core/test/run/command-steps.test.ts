import { describe, expect, it } from 'vitest';

import { planExpectation, planSteps } from '../../src/index.js';

/**
 * **画面の無い相手**（C146）。コマンドを流し、出力・終了コード・ファイルの末尾を見る。
 * コマンドを流せるのは、流せると名乗った相手（画面の無い相手の入口）だけ。
 */
describe('planSteps — コマンドを流す', () => {
  it('流せる相手なら、鉤括弧の中をそのままコマンドにする', () => {
    expect(planSteps('1. 「cargo test --quiet」を流す', { commands: true })).toEqual([
      { kind: 'command', text: '「cargo test --quiet」を流す', command: 'cargo test --quiet' },
    ]);
    expect(planSteps('「ls」を実行する', { commands: true })[0]).toMatchObject({
      kind: 'command',
      command: 'ls',
    });
  });

  /** 画面のある相手でシートからコマンドを流させない（流す前に人が全文を見る口が無い）。 */
  it('流せると名乗っていない相手では、人へ回す', () => {
    const [step] = planSteps('「rm -rf build」を流す');
    expect(step?.kind).toBe('hold');
    expect(step).toMatchObject({ reason: expect.stringMatching(/run:sheet:cli/) as unknown });
  });
});

describe('planExpectation — 出力・終了コード・ファイルの末尾', () => {
  it('出力に「X」が出る／出ない', () => {
    expect(planExpectation('出力に「test result: ok」が出る')).toEqual({
      kind: 'contains',
      text: 'test result: ok',
      source: 'output',
    });
    expect(planExpectation('出力に「error」が出ない')).toEqual({
      kind: 'absent',
      text: 'error',
      source: 'output',
    });
  });

  it('終了コードが N', () => {
    expect(planExpectation('終了コードが 0')).toEqual({ kind: 'exit', code: 0 });
    expect(planExpectation('終了コードが 2 になる')).toEqual({ kind: 'exit', code: 2 });
  });

  it('ファイル「名」の末尾に「X」', () => {
    expect(planExpectation('ファイル「logs/out.log」の末尾に「完了」が出る')).toEqual({
      kind: 'fileTail',
      path: 'logs/out.log',
      text: '完了',
    });
  });

  /** 画面の文字の言い方は今まで通り（出力を画面の文字として読む相手でも同じ）。 */
  it('今までの言い方は変わらない', () => {
    expect(planExpectation('「ok」と表示される')).toEqual({ kind: 'contains', text: 'ok' });
  });
});
