import { describe, expect, it } from 'vitest';

import { parseTestSpecTsv } from '@git-qa/core';
import type { SessionState } from '@git-qa/core/session';
import type { LiveBridge, LiveBridgeOptions } from '@git-qa/live-bridge';

import { startRunSession } from '../src/index.js';
import { fakeScreen } from './fake-screen.js';
import { stubAdapter } from './stub-adapter.js';

/**
 * **人の番**（C147・`（人）ログインする`）。件の途中で人へ渡し、Space で済んだら
 * 同じ件の次の行から機械が続ける。人の番の間に届いた判定のキーは、判定にしない。
 */
const SHEET = parseTestSpecTsv(
  [
    '#! md-business:test-spec-tsv/v1',
    'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
    '1\tログインのあと\t1. （人）ログインする\\n2. 保存をタップする\t「保存しました」と表示される',
    '',
  ].join('\n'),
);

/** 橋の代わり。**publish された状態と、送り込む打鍵を握る。** */
function fakeBridge(): {
  start: (options: LiveBridgeOptions) => Promise<LiveBridge>;
  states: SessionState[];
  send: (input: unknown) => void;
  viewer: (kind: 'joined' | 'left') => void;
  frames: () => AsyncIterable<Uint8Array>;
} {
  const states: SessionState[] = [];
  const handlers = new Set<(input: unknown) => void>();
  const watchers = new Set<(kind: 'joined' | 'left') => void>();
  let source: (() => AsyncIterable<Uint8Array>) | undefined;

  const bridge: LiveBridge = {
    url: 'http://127.0.0.1:65000/live/token.h264',
    controlUrl: 'http://127.0.0.1:65000/live/token/control',
    port: 65000,
    publish: (state) => states.push(state as SessionState),
    onInput: (handler) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    onViewer: (handler) => {
      watchers.add(handler);
      return () => watchers.delete(handler);
    },
    close: () => Promise.resolve(),
  };

  return {
    start: (options) => {
      source = options.source;
      return Promise.resolve(bridge);
    },
    frames: () => source?.() ?? { async *[Symbol.asyncIterator]() {} },
    states,
    send: (input) => {
      for (const handler of handlers) handler(input);
    },
    viewer: (kind) => {
      for (const watcher of watchers) watcher(kind);
    },
  };
}

/**
 * 条件が満たされるまで待つ。満たされなければ、何を待っていたかを言って落ちる。
 *
 * **回数ではなく時計で待つ**（2026-09-14）。前は 400 回 × 5 ms で数えていたが、
 * **込み合った機械では `setTimeout(5)` が 5 ms で返らない。**
 * 待っている中身は速いのに、**数え終わってしまって落ちていた**（CI でだけ出た）。
 *
 * **検査が遅い機械で落ちるのは、検査の作りのほう。**
 */
async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const until = Date.now() + 10_000;
  while (Date.now() < until) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`待っても起きなかった: ${label}`);
}

const start = (bridge: ReturnType<typeof fakeBridge>) =>
  startRunSession({
    afterActionMs: 0,
    adapter: stubAdapter({}),
    sheet: SHEET,
    sheetRef: { path: 'test.tsv', sha256: '0'.repeat(64) },
    runId: '20261223-130000',
    operator: { handle: 'octocat' },
    readScreenText: fakeScreen('保存しました'),
    startBridge: bridge.start,
    expectation: { waitMs: 0, stepMs: 1 },
  });

const handing = (bridge: ReturnType<typeof fakeBridge>) => () =>
  bridge.states.at(-1)?.handing?.task === 'ログインする';

describe('startRunSession — 人の番（C147）', () => {
  it('やることを画面に出し、Space で済んだら次の行から続け、足跡に人を残す', async () => {
    const bridge = fakeBridge();
    const session = await start(bridge);

    await waitFor(handing(bridge), '人の番');
    expect(bridge.states.at(-1)).toMatchObject({ phase: 'waiting', awaiting: 1 });
    // **人の番の間の判定のキーは、判定にしない**（まだ機械の判定が無い）。
    bridge.send({ kind: 'verdict', caseNo: 1, humanResult: 'VERIFIED' });
    expect(bridge.states.at(-1)?.handing).toBeDefined();

    bridge.send({ kind: 'advance', caseNo: 1 });
    await waitFor(
      () =>
        bridge.states.at(-1)?.handing === undefined &&
        bridge.states.at(-1)?.cases[0]?.aiResult !== undefined,
      '人の番のあとの判定待ち',
    );
    bridge.send({ kind: 'verdict', caseNo: 1, humanResult: 'VERIFIED' });

    const run = await session.done;
    await session.close();
    expect(run.cases[0]?.aiResult).toBe('PASS');
    expect(run.cases[0]?.result).toBe('VERIFIED');
    expect(run.cases[0]?.steps[0]).toMatchObject({
      label: '（人）ログインする',
      humanBy: 'octocat',
    });
  });

  it('人の番で止めたら、その件は判断保留', async () => {
    const bridge = fakeBridge();
    const session = await start(bridge);

    await waitFor(handing(bridge), '人の番');
    bridge.send({ kind: 'stop', caseNo: 1 });

    const run = await session.done;
    await session.close();
    expect(run.cases[0]?.aiResult).toBe('BLOCKED');
    expect(run.cases[0]?.note).toContain('人が済ませなかった');
  });
});
