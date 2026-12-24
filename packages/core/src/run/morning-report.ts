import { CASE_RESULTS } from './types.js';
import type { CaseResult, Run, RunCase, RunMode } from './types.js';

/**
 * **夜に流した結果を、朝に 1 枚で読む**（`pnpm report:run`）。
 *
 * 無人の実行（`--no-ui`）は「落ちた行と証跡だけを朝に人が見る」ためにある。
 * 読む形が `run.json` しか無いと、どれを見ればよいかを人が JSON から拾うことになる。
 *
 * - 件数は結果ごと。**`VERIFIED` と `AUTO_PASS` を 1 つに潰さない**
 * - 並べるのは**落ちた件と保留の件だけ**（朝に見る所）。理由と画面の場所を添える
 * - 画面の場所は `run.json` の置き場所から数える（`runs` の置き場所は機械ごとに変えられる）
 */
export function renderMorningReport(run: Run): string {
  const lines = [
    `# ${run.sheet.title ?? run.sheet.path}（${run.runId}）`,
    '',
    `- 実行：${MODE_SAYS[run.mode]}`,
    `- ${run.finishedAt === undefined ? '**終わっていない**（途中で止まったか、まだ走っている）' : `${run.startedAt} 〜 ${run.finishedAt}`}`,
    `- ${counts(run.cases)}`,
  ];
  if (run.precondition?.met === false) {
    lines.push(`- **前提を満たさず止まった**：${oneLine(run.precondition.reason ?? '')}`);
  }
  lines.push('', ...toLook(run.cases));
  return `${lines.join('\n')}\n`;
}

const MODE_SAYS: Record<RunMode, string> = {
  auto: '**誰も見ていない**（auto）。人の判定は無い',
  watched: '人は見ていたが、押さなくても進んだ（鑑賞）',
  assisted: '人が見て、押して進めた',
  manual: '人が全部操作した',
};

/** 朝に見る結果。 */
const TO_LOOK: readonly CaseResult[] = ['FAIL', 'BLOCKED'];

function counts(cases: readonly RunCase[]): string {
  const parts = CASE_RESULTS.map(
    (result) => `${result} ${String(cases.filter((c) => c.result === result).length)}`,
  );
  return `全 ${String(cases.length)} 件：${parts.join('・')}`;
}

function toLook(cases: readonly RunCase[]): string[] {
  const picked = cases.filter((c) => TO_LOOK.includes(c.result));
  if (picked.length === 0) return ['見る件は無い（落ちた件・保留の件が 0）'];
  return [
    `## 見る件（${String(picked.length)}）`,
    '',
    '| No. | 項目 | 結果 | 理由 | 画面 |',
    '|---|---|---|---|---|',
    ...picked.map(
      (c) =>
        `| ${String(c.no)} | ${cell(c.title)} | ${c.result} | ${cell(c.note ?? '')} | ${
          c.screenshot?.state === 'saved' ? cell(c.screenshot.file) : ''
        } |`,
    ),
  ];
}

/** 表の 1 マス。区切りの `|` を逃がし、改行は空白にする（表を崩さない）。 */
function cell(text: string): string {
  return oneLine(text).replaceAll('|', '\\|');
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, ' ').trim();
}
