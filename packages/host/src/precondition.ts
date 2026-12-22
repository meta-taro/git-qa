import { sheetPreconditionCheck } from '@git-qa/core';
import type { RunPrecondition, TargetSession } from '@git-qa/core';

/**
 * **前提を 1 件目の前に見る**（C145）。満たしていなければ、どの件も走らせずに理由を出す。
 * 黙って 0 件で終わると、流した人には何が起きたか分からない。
 */
export function preconditionOf(
  meta: Record<string, string>,
  read: (session: TargetSession) => Promise<string>,
  wait: { readonly waitMs?: number; readonly stepMs?: number } = {},
): (session: TargetSession) => Promise<RunPrecondition | undefined> {
  const check = sheetPreconditionCheck(meta, read, wait);
  return async (session) => {
    const result = await check(session);
    if (result?.met === false) {
      console.error(
        `[git-qa] 前提が満たされていないので、どの件も流さない: ${result.reason ?? ''}`,
      );
    }
    return result;
  };
}
