import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

/**
 * **版を出す前の確かめ**（2026-12-15・docs/release-checklist.md）。
 * 版の揃い・README と配布ページのリンク・入れ方の命令は、このリポのいまの状態で通る。
 * タグの版が package.json と違えば止まる（出せない）。
 */
const script = resolve(import.meta.dirname, '../../../scripts/release-check.mjs');
const run = (env: Record<string, string>): { code: number; out: string } => {
  try {
    const out = execFileSync('node', [script], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
      stdio: 'pipe',
    });
    return { code: 0, out };
  } catch (error) {
    const failed = error as { status?: number; stdout?: string; stderr?: string };
    return { code: failed.status ?? 1, out: `${failed.stdout ?? ''}${failed.stderr ?? ''}` };
  }
};

describe('release-check', () => {
  it('いまのリポは、版の揃い・リンク・入れ方の命令が通る', () => {
    const { code, out } = run({ GIT_QA_RELEASE: '' });
    expect(out).toContain('問題なし');
    expect(code).toBe(0);
  });

  it('タグの版が package.json と違えば止まる', () => {
    const { code, out } = run({ GIT_QA_RELEASE: 'v9.9.9' });
    expect(code).toBe(1);
    expect(out).toContain('v9.9.9');
    expect(out).toContain('違う');
  });
});
