import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline/promises';

import { CASE_RESULTS, parseTestSpecTsv, sheetDigest } from '@git-qa/core';

import { positional } from './argv.js';
import { runCommandSheet } from './command-run.js';
import { runHomeFor } from './paths.js';

/**
 * **画面の無い相手のシートを、端末で流す**（C146）。
 *
 *   pnpm run:sheet:cli <検証シート.tsv>
 *
 * 手順の `「…」を流す` を、シートの置き場所でシェルへ渡す。**流す前に毎回全文を見せて聞く。**
 * 出力はこの端末へそのまま流れ、件ごとに機械の判定を見せて、人が判定を置く。
 * **無人では流さない**（`--no-ui` は受けない・端末につながっていなければ止める）。
 *
 * ここは配線なので検査していない。判断のある所は `command-run.ts` と `command-session.ts`。
 */

/** 1 本の上限（既定 10 分）。`GIT_QA_COMMAND_TIMEOUT` に秒で書けば変えられる。 */
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;

const sheetPath = positional(process.argv, 0);
if (sheetPath === undefined) {
  console.error('使い方: pnpm run:sheet:cli <検証シート.tsv>');
  process.exit(1);
}
if (process.argv.includes('--no-ui') || process.stdin.isTTY !== true) {
  console.error(
    '[git-qa] 画面の無い相手のシートは、人が端末で全文を見て押してから流す。無人では流さない' +
      '（--no-ui は受けない・端末から打つ）',
  );
  process.exit(1);
}

const runIdFrom = (at: Date): string => {
  const pad = (n: number): string => String(n).padStart(2, '0');
  const date = `${String(at.getFullYear())}${pad(at.getMonth() + 1)}${pad(at.getDate())}`;
  return `${date}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
};

const home = runHomeFor(sheetPath);
let text: string;
try {
  text = await readFile(home.sheetPath, 'utf8');
} catch {
  console.error(`[git-qa] 検証シートを開けない: ${home.sheetPath}`);
  process.exit(1);
}
const sheet = parseTestSpecTsv(text);
const timeoutSeconds = Number(process.env['GIT_QA_COMMAND_TIMEOUT']);
const timeoutMs =
  Number.isFinite(timeoutSeconds) && timeoutSeconds > 0
    ? timeoutSeconds * 1000
    : DEFAULT_TIMEOUT_MS;

const terminal = createInterface({ input: process.stdin, output: process.stdout });
const runId = runIdFrom(new Date());
try {
  const run = await runCommandSheet({
    sheet,
    sheetRef: {
      path: home.sheetRefPath,
      sha256: sheetDigest(text),
      ...(sheet.meta['タイトル'] === undefined ? {} : { title: sheet.meta['タイトル'] }),
      ...(sheet.meta['文書番号'] === undefined ? {} : { documentNumber: sheet.meta['文書番号'] }),
    },
    runId,
    runsRoot: home.runsRoot,
    cwd: dirname(home.sheetPath),
    operator: { handle: process.env['GIT_QA_OPERATOR'] ?? 'unknown' },
    // **何を検証したか**は、起こした人が渡したもの → シートの `# 対象:` の順（他の入口と同じ環境変数）。
    source: process.env['GIT_QA_APP_SOURCE'] ?? sheet.meta['対象'] ?? 'unknown',
    timeoutMs,
    ask: (question) => terminal.question(question),
    write: (chunk) => {
      process.stdout.write(chunk);
    },
  });
  const counts = CASE_RESULTS.map(
    (result) => `${result} ${String(run.cases.filter((one) => one.result === result).length)}`,
  ).join(' / ');
  console.log(`\n[git-qa] ${String(run.cases.length)} 件 — ${counts}`);
  console.log(`[git-qa] 証跡: ${home.runsRoot}/${run.runId}/run.json`);
} finally {
  terminal.close();
}
