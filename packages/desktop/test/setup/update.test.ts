import { describe, expect, it } from 'vitest';

import { downloadPercent, foldDownload } from '../../src/setup/update.js';
import type { InstallProgress } from '../../src/setup/update.js';

/**
 * **新しい版を、その場で入れて再起動する**（2026-12-13・C124）。
 * 配布ページを開くだけでは入れ替わらなかった（この機械の git-qa は 0.2.0 のまま 2 週間）。
 */
describe('foldDownload', () => {
  const idle: InstallProgress = { kind: 'idle' };

  it('始まりで全体の大きさを覚え、進みを足していく', () => {
    const started = foldDownload(idle, { event: 'Started', data: { contentLength: 1000 } });
    expect(started).toEqual({ kind: 'downloading', downloaded: 0, total: 1000 });
    const half = foldDownload(started, { event: 'Progress', data: { chunkLength: 500 } });
    expect(half).toEqual({ kind: 'downloading', downloaded: 500, total: 1000 });
    expect(downloadPercent(half)).toBe(50);
  });

  /** 大きさを言わない相手もある。**0 を「0 バイト」と読まない。** */
  it('全体の大きさが分からなければ、百分率を作らない', () => {
    const started = foldDownload(idle, { event: 'Started', data: {} });
    const moved = foldDownload(started, { event: 'Progress', data: { chunkLength: 10 } });
    expect(moved).toEqual({ kind: 'downloading', downloaded: 10 });
    expect(downloadPercent(moved)).toBeUndefined();
    expect(
      downloadPercent(foldDownload(idle, { event: 'Started', data: { contentLength: 0 } })),
    ).toBeUndefined();
  });

  it('取り込みが終わったら「入れ替えている」になる', () => {
    expect(
      foldDownload({ kind: 'downloading', downloaded: 9, total: 9 }, { event: 'Finished' }),
    ).toEqual({
      kind: 'installing',
    });
  });

  it('百分率は 0〜100 に収める（相手が大きさを少なく言っても超えない）', () => {
    expect(downloadPercent({ kind: 'downloading', downloaded: 120, total: 100 })).toBe(100);
    expect(downloadPercent({ kind: 'idle' })).toBeUndefined();
  });
});
