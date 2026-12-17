import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { parseTestSpecTsv, saveRunProgress } from '@git-qa/core';

import { startRunSession } from '../src/index.js';
import { fakeBridge } from './fake-bridge.js';
import { fakeScreenPerCase } from './fake-screen.js';
import { stubAdapter } from './stub-adapter.js';

/**
 * **人が撮って残す絵**（C138・12 月の改善案）。
 *
 * 判定の絵は AI が判定を出した時点の 1 枚。人が見ている間に出た札（許可の問い・エラーの帯）は、
 * 人が撮らなければ残らず、**撮って貼る手間が人に残っていた。**
 * 人の番に `p` を押すと、その時点の画面を判定の絵とは別の名前で置き、`run.json` に並べる。
 */
const SHEET = parseTestSpecTsv(
  [
    '#! md-business:test-spec-tsv/v1',
    'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
    '1\tメモを保存できる\t保存をタップする\t「保存しました」と表示される',
    '2\tメモを削除できる\t削除をタップする\t「保存しました」と表示される',
    '',
  ].join('\n'),
);

const RUN_ID = '20261217-090000';

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function waitFor(predicate: () => boolean, label: string): Promise<void> {
  const until = Date.now() + 10_000;
  while (Date.now() < until) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`待っても起きなかった: ${label}`);
}

const start = async (bridge: ReturnType<typeof fakeBridge>, runsRoot: string) =>
  startRunSession({
    afterActionMs: 0,
    adapter: stubAdapter({}),
    sheet: SHEET,
    sheetRef: { path: 'test.tsv', sha256: '0'.repeat(64) },
    runId: RUN_ID,
    runsRoot,
    operator: { handle: 'octocat' },
    readScreenText: fakeScreenPerCase('保存しました'),
    startBridge: bridge.start,
    expectation: { waitMs: 0, stepMs: 1 },
    // **本物と同じ保存の道を通す**（スキーマの検証つき）。実機では、ここで新しい欄が落とされていた。
    saveRun: (run) => saveRunProgress(runsRoot, run),
  });

describe('startRunSession — 人が撮って残す（p）', () => {
  it('人の番に撮ると、判定の絵とは別の名前で置き、run.json に並ぶ', async () => {
    const runsRoot = await mkdtemp(join(tmpdir(), 'git-qa-shots-'));
    made.push(runsRoot);
    const bridge = fakeBridge();
    const session = await start(bridge, runsRoot);

    await waitFor(() => bridge.states.at(-1)?.awaiting === 1, '1 件目の打鍵待ち');
    bridge.send({ kind: 'shot', caseNo: 1 });
    await waitFor(() => bridge.states.at(-1)?.cases[0]?.shots === 1, '1 枚目が数えられる');
    bridge.send({ kind: 'shot', caseNo: 1 });
    await waitFor(() => bridge.states.at(-1)?.cases[0]?.shots === 2, '2 枚目が数えられる');
    bridge.send({ kind: 'verdict', caseNo: 1, humanResult: 'VERIFIED' });

    await waitFor(() => bridge.states.at(-1)?.awaiting === 2, '2 件目の打鍵待ち');
    session.abort('検査の後始末');
    const run = await session.done;
    await session.close();

    const shots = run.cases[0]?.humanShots ?? [];
    expect(shots).toHaveLength(2);
    expect(shots.map((s) => s.shot)).toEqual([
      { state: 'saved', file: 'case-001/human-1.png' },
      { state: 'saved', file: 'case-001/human-2.png' },
    ]);
    expect(shots[0]?.at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    await expect(stat(join(runsRoot, RUN_ID, 'case-001', 'human-1.png'))).resolves.toBeDefined();
    // **判定の絵はそのまま。**人が撮っても上書きされない。
    expect(run.cases[0]?.screenshot).toEqual({ state: 'saved', file: 'case-001/screen.png' });
    // 撮っていないケースには足さない。
    expect(run.cases[1]?.humanShots).toBeUndefined();
    // **書かれた run.json にも在る。**画面に出た枚数が、証跡には無い、を作らない。
    expect(bridge.states.at(-1)?.saveError).toBeUndefined();
    const written = JSON.parse(await readFile(join(runsRoot, RUN_ID, 'run.json'), 'utf8')) as {
      cases: { humanShots?: unknown[] }[];
    };
    expect(written.cases[0]?.humanShots).toHaveLength(2);
  });

  it('待っていないケース宛ては撮らない（画面はもうそのケースのものではない）', async () => {
    const runsRoot = await mkdtemp(join(tmpdir(), 'git-qa-shots-'));
    made.push(runsRoot);
    const bridge = fakeBridge();
    const session = await start(bridge, runsRoot);

    await waitFor(() => bridge.states.at(-1)?.awaiting === 1, '1 件目の打鍵待ち');
    bridge.send({ kind: 'shot', caseNo: 2 });
    await new Promise((r) => setTimeout(r, 30));
    bridge.send({ kind: 'verdict', caseNo: 1, humanResult: 'VERIFIED' });
    await waitFor(() => bridge.states.at(-1)?.awaiting === 2, '2 件目の打鍵待ち');
    session.abort('検査の後始末');
    const run = await session.done;
    await session.close();

    expect(run.cases[0]?.humanShots).toBeUndefined();
    expect(run.cases[1]?.humanShots).toBeUndefined();
  });
});
