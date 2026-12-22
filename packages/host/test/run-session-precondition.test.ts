import { describe, expect, it } from 'vitest';

import { parseTestSpecTsv } from '@git-qa/core';
import type { SessionState } from '@git-qa/core/session';
import type { LiveBridge, LiveBridgeOptions } from '@git-qa/live-bridge';

import { startRunSession } from '../src/index.js';
import { stubAdapter } from './stub-adapter.js';

/**
 * **前提が満たされていなければ、人の画面に理由を出して止まる**（C145・束 F）。
 * 0 件で黙って終わると、流した人には何が起きたか分からない。
 */
const sheet = parseTestSpecTsv(
  [
    '#! md-business:test-spec-tsv/v1',
    '# 前提: 「接続済み」と表示される',
    'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
    '1\tページが出る\tページを開く\t「ようこそ」と表示される',
    '',
  ].join('\n'),
);

function fakeBridge(): {
  start: (options: LiveBridgeOptions) => Promise<LiveBridge>;
  states: SessionState[];
} {
  const states: SessionState[] = [];
  const bridge: LiveBridge = {
    url: 'http://127.0.0.1:65000/live/token.h264',
    controlUrl: 'http://127.0.0.1:65000/live/token/control',
    port: 65000,
    publish: (state) => states.push(state as SessionState),
    onInput: () => () => true,
    onViewer: () => () => true,
    close: () => Promise.resolve(),
  };
  return { start: () => Promise.resolve(bridge), states };
}

describe('startRunSession — 前提（C145）', () => {
  it('満たしていなければ、どの件も流さず、理由を画面の状態に載せる', async () => {
    const bridge = fakeBridge();
    const session = await startRunSession({
      afterActionMs: 0,
      adapter: stubAdapter({}),
      sheet,
      sheetRef: { path: 'test.tsv', sha256: '0'.repeat(64) },
      runId: '20261223-010000',
      operator: { handle: 'octocat' },
      readScreenText: () => Promise.resolve('接続できません'),
      startBridge: bridge.start,
      expectation: { waitMs: 0, stepMs: 1 },
    });
    const run = await session.done;
    await session.close();

    expect(run.cases).toEqual([]);
    expect(run.precondition?.met).toBe(false);
    expect(bridge.states.at(-1)?.preconditionUnmet).toContain('「接続済み」と表示される');
  });
});
