import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

import { renderMorningReport } from '@git-qa/core';
import type { Run } from '@git-qa/core';

import { latestRunName } from './latest-run.js';
import { fromInvocationDir, runsDir } from './paths.js';

/**
 * **夜に流した結果を、朝に 1 枚で読む。**
 *
 *   pnpm report:run runs/20261225-000000          # フォルダでも
 *   pnpm report:run runs/20261225-000000/run.json # run.json でも
 *   pnpm report:run --latest                      # いちばん新しい実行（夜に時刻で回したもの）
 *   pnpm report:run --latest ../git-qa-runs/x     # 証跡の置き場を変えているなら、その場所
 *
 * 出すのは Markdown（そのまま割符・PR・メモに貼れる）。画面の場所は、その実行のフォルダから数える。
 * 終了コードは `--no-ui` と同じ：0 全部通った・1 落ちた件が在る・2 保留の件が在る。
 *
 * **ここは配線なので検査していない。**中身は `@git-qa/core` の `morning-report.ts` にあり、そちらは検査してある。
 */
const args = process.argv.slice(2);
const latest = args[0] === '--latest';
const given = latest ? args[1] : args[0];
if (!latest && given === undefined) {
  console.error(
    '使い方: pnpm report:run <runs/日時> ／ <runs/日時/run.json> ／ --latest [証跡の置き場]',
  );
  process.exit(2);
}

let resolved: string;
if (latest) {
  const root = given === undefined ? runsDir() : fromInvocationDir(given);
  const name = latestRunName(await readdir(root).catch(() => []));
  if (name === undefined) {
    console.error(`[git-qa] 実行が 1 つも無い: ${root}`);
    process.exit(2);
  }
  resolved = join(root, name);
} else {
  resolved = fromInvocationDir(given ?? '');
}
const isDir = await stat(resolved)
  .then((s) => s.isDirectory())
  .catch(() => false);
const runJson = isDir ? join(resolved, 'run.json') : resolved;

let run: Run;
try {
  run = JSON.parse(await readFile(runJson, 'utf8')) as Run;
} catch {
  console.error(`[git-qa] 証跡を読めない: ${runJson}`);
  process.exit(1);
}

process.stdout.write(renderMorningReport(run));
const results = run.cases.map((c) => c.result);
process.exit(results.includes('FAIL') ? 1 : results.includes('BLOCKED') ? 2 : 0);
