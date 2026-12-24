import { describe, expect, it } from 'vitest';

import { renderMorningReport } from '../../src/run/morning-report.js';
import { RUN_SCHEMA_VERSION } from '../../src/run/types.js';
import type { Run, RunCase } from '../../src/run/types.js';

/**
 * **夜に流した結果を、朝に 1 枚で読む。**
 *
 * 無人の実行（`--no-ui`）は「落ちた行と証跡だけを朝に人が見る」ためにある。
 * それなのに読む形が `run.json` しか無く、どれを見ればよいかを人が JSON から拾っていた。
 */
const kase = (no: number, result: RunCase['result'], extra: Partial<RunCase> = {}): RunCase => ({
  no,
  title: `件 ${String(no)}`,
  startedAt: '2026-12-24T15:00:00.000Z',
  result,
  steps: [],
  recording: { state: 'not_requested' },
  ...extra,
});

const run = (cases: RunCase[], extra: Partial<Run> = {}): Run => ({
  schemaVersion: RUN_SCHEMA_VERSION,
  runId: '20261225-000000',
  startedAt: '2026-12-24T15:00:00.000Z',
  finishedAt: '2026-12-24T15:10:00.000Z',
  operator: { handle: 'night' },
  mode: 'auto',
  sheet: { path: 'sheets/a.tsv', sha256: '0'.repeat(64), title: '夜の回帰' },
  target: { kind: 'web', destination: 'http://127.0.0.1:8731/', build: {} },
  recording: { requested: false },
  cases,
  findings: [],
  ...extra,
});

describe('renderMorningReport', () => {
  it('件数を結果ごとに数え、誰も見ていない実行だと言う', () => {
    const text = renderMorningReport(
      run([kase(1, 'AUTO_PASS'), kase(2, 'AUTO_PASS'), kase(3, 'FAIL'), kase(4, 'BLOCKED')]),
    );
    expect(text).toContain('夜の回帰');
    expect(text).toContain('20261225-000000');
    expect(text).toContain('誰も見ていない');
    expect(text).toMatch(/全 4 件/);
    expect(text).toMatch(/AUTO_PASS 2/);
    expect(text).toMatch(/FAIL 1/);
    expect(text).toMatch(/BLOCKED 1/);
  });

  /** 朝に見るのは落ちた件と保留の件だけ。AUTO_PASS は数だけにする。 */
  it('落ちた件と保留の件だけを、理由と画面の場所つきで並べる', () => {
    const text = renderMorningReport(
      run([
        kase(1, 'AUTO_PASS', { note: '見なくてよい' }),
        kase(3, 'FAIL', {
          note: '「保存しました」が無い',
          screenshot: { state: 'saved', file: 'case-003/screen.webp' },
        }),
        kase(4, 'BLOCKED', { note: '人が済ませなかった', screenshot: { state: 'not_requested' } }),
      ]),
    );
    expect(text).toContain('| 3 | 件 3 | FAIL | 「保存しました」が無い | case-003/screen.webp |');
    expect(text).toContain('| 4 | 件 4 | BLOCKED | 人が済ませなかった |  |');
    expect(text).not.toContain('見なくてよい');
  });

  it('見る件が無ければ、無いと言う（表を出さない）', () => {
    const text = renderMorningReport(run([kase(1, 'AUTO_PASS'), kase(2, 'VERIFIED')]));
    expect(text).toContain('見る件は無い');
    expect(text).not.toContain('| No. |');
  });

  /** 表の区切り（|）や改行が理由に入っていても、表が崩れない。 */
  it('理由の中の | と改行で表を崩さない', () => {
    const text = renderMorningReport(run([kase(1, 'FAIL', { note: 'a | b\nc' })]));
    expect(text).toContain('| 1 | 件 1 | FAIL | a \\| b c |  |');
  });

  it('終わっていない実行は、途中で止まったと言う', () => {
    const { finishedAt: _omit, ...unfinished } = run([kase(1, 'FAIL')]);
    expect(renderMorningReport(unfinished)).toContain('終わっていない');
  });

  /** 前提で止まった夜は、件が 0 でも理由がいちばん大事。 */
  it('前提を満たさず止まったなら、その理由を先に出す', () => {
    const text = renderMorningReport(
      run([], {
        precondition: {
          at: '2026-12-24T15:00:01.000Z',
          checked: ['「接続済み」と表示される'],
          met: false,
          reason: '「接続済み」が画面に無い',
        },
      }),
    );
    expect(text).toContain('前提を満たさず止まった');
    expect(text).toContain('「接続済み」が画面に無い');
  });
});
