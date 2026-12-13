import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  type ExecuteRunOptions,
  type RecordingControl,
  type SheetRef,
  type TargetSession,
  createFakeAdapter,
  executeRun,
  parseTestSpecTsv,
} from '../../src/index.js';
import { encodePng } from '../../src/run/png-paint.js';

/**
 * **伏せる欄のあるシートは、絵を塗り、動画は残さない**（2026-12-13）。
 *
 * 絵は塗れるが、動画は塗れない。塗れない証跡を残すと、伏せたつもりの値が残る。
 */
const SHEET = (masks: string) =>
  [
    '#! md-business:test-spec-tsv/v1',
    '# タイトル: 伏せる',
    ...(masks === '' ? [] : [`# 伏せる: ${masks}`]),
    'No.:number!\t項目!\t手順:multiline!\t期待結果:multiline!',
    '1\t登録\t1. 「氏名」に「太郎」と入力する\t「保存」と表示される',
  ].join('\n');

const made: string[] = [];
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

const png = (): Uint8Array => {
  const pixels = new Uint8Array(4 * 4 * 4).fill(200);
  return encodePng({ width: 4, height: 4, colorType: 6, pixels });
};

const spyRecording = (): RecordingControl & { readonly calls: string[] } => {
  const calls: string[] = [];
  return {
    calls,
    requested: true,
    start(caseNo: number) {
      calls.push(`start:${String(caseNo)}`);
      return Promise.resolve();
    },
    stop() {
      calls.push('stop');
      return Promise.resolve({
        state: 'recorded' as const,
        file: 'case-001/screen.webm',
        durationMs: 1000,
      });
    },
  };
};

const run = async (masks: string, recording: RecordingControl) => {
  const text = SHEET(masks);
  const sheetRef: SheetRef = {
    path: 'x.tsv',
    sha256: createHash('sha256').update(text).digest('hex'),
  };
  const runsRoot = await mkdtemp(join(tmpdir(), 'git-qa-execute-mask-'));
  made.push(runsRoot);
  const adapter = createFakeAdapter({ screenshot: png() });
  const base = await adapter.connect();
  const session: TargetSession = {
    ...base,
    screenshot: (o) => base.screenshot(o),
    fieldBoxes: (ref) =>
      Promise.resolve(
        ref === '氏名'
          ? { state: 'found', boxes: [{ x: 0, y: 0, width: 2, height: 2 }] }
          : { state: 'absent' },
      ),
  };
  const options: ExecuteRunOptions = {
    runId: '20261213-100000',
    sheet: parseTestSpecTsv(text),
    sheetRef,
    session,
    operator: { handle: 'octocat' },
    mode: 'auto',
    recording,
    runsRoot,
    runCase: () => Promise.resolve({ aiResult: 'PASS' as const }),
  };
  return executeRun(options);
};

describe('executeRun — 伏せる欄', () => {
  it('絵の欄を塗り、塗った場所を証跡に残す', async () => {
    const result = await run('氏名', spyRecording());
    const shot = result.cases[0]?.screenshot;
    expect(shot?.state).toBe('saved');
    expect(shot?.state === 'saved' && shot.masked).toEqual([
      { label: '氏名', x: 0, y: 0, width: 2, height: 2 },
    ]);
  });

  it('動画は録らず、理由を残す', async () => {
    const recording = spyRecording();
    const result = await run('氏名', recording);
    expect(recording.calls).toEqual([]);
    expect(result.cases[0]?.recording).toEqual({
      state: 'unsupported',
      reason: '伏せる欄が在るので動画は残さない（動画は塗れない）',
    });
  });

  it('伏せる欄が無ければ、いままでどおり録る', async () => {
    const recording = spyRecording();
    const result = await run('', recording);
    expect(recording.calls).toEqual(['start:1', 'stop']);
    expect(result.cases[0]?.recording.state).toBe('recorded');
    expect(
      result.cases[0]?.screenshot?.state === 'saved' && 'masked' in result.cases[0].screenshot,
    ).toBe(false);
  });
});
