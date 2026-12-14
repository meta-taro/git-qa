import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';

/**
 * **試験 1 本を、1 つのフォルダにまとめる**（2026-09-12・人の指示）。
 *
 * 試験 1 本のシート・画像・動画を 1 つのワークスペースにまとめたい。試験単位の git 管理もしやすくなる。
 *
 * ```
 * <ワークスペース>/
 *   git-qa.json          ← ここが 1 本の試験だという印
 *   <検証シート>.tsv
 *   runs/
 *     20260912-090000/
 *       run.json
 *       case-001/screen.webp · screen.webm
 * ```
 *
 * **印が無ければ、今までどおり**（打った場所の `runs/`）。既にある使い方を壊さない。
 * 印を置くかどうかは人が決める —— **勝手に人のフォルダへファイルを作らない。**
 */

/** ここが 1 本の試験だ、という印。 */
export const WORKSPACE_FILE = 'git-qa.json';

/**
 * **際限なく遡らない。**
 *
 * 家の一番上まで登ると、**別の試験の印を拾う。**シートを `docs/` や
 * `docs/test-specs/` に置く人が居るので、そのぶんは見る。
 */
const MAX_UP = 4;

/**
 * シートの場所から、その試験のワークスペースを探す。**無ければ `undefined`。**
 *
 * **いちばん近い印が勝つ**（試験の中に試験を置いた人が居ても、近い方）。
 */
export function findWorkspace(
  sheetPath: string,
  exists: (path: string) => boolean,
): string | undefined {
  let dir = dirname(sheetPath);
  for (let up = 0; up <= MAX_UP; up += 1) {
    if (exists(join(dir, WORKSPACE_FILE))) return dir;
    const parent = dirname(dir);
    // 根まで来た。これ以上は上が無い。
    if (parent === dir) return undefined;
    dir = parent;
  }
  return undefined;
}

/** 証跡の置き場。**シートと同じフォルダの下**に置く（まとめて渡せるように）。 */
/** 印の中身を読む役。**無ければ `undefined`**（印の無い家は無いので、ふつうは在る）。検査では差し替える。 */
export type MarkerReader = (path: string) => string | undefined;

const readMarker: MarkerReader = (path) => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    // 印が消えていた・読めない → 既定の runs/ へ（置き場の指定が無いのと同じ）。
    return undefined;
  }
};

/**
 * 証跡の置き場。**既定はワークスペースの `runs/`。**
 *
 * **印（`git-qa.json`）の `runs` で、別の場所にできる**（2026-12-14・12 月の改善案）。
 * 映像と絵は大きく、試験のフォルダを git で管理する人は証跡を git の外へ置きたい。
 * 相対なら印の在るフォルダから、絶対ならそのまま、`~/` は家から。
 *
 * ```json
 * { "schemaVersion": "git-qa/workspace/v1", "title": "…", "runs": "../git-qa-runs/この試験" }
 * ```
 *
 * **書き間違いは黙って既定に倒さない**（人は「指定した所」に証跡を探しに行く）。
 * 印が JSON として読めない・`runs` が文字でない・空なら、理由を言って止まる。
 */
export function runsRootIn(workspace: string, read: MarkerReader = readMarker): string {
  const marker = join(workspace, WORKSPACE_FILE);
  const text = read(marker);
  if (text === undefined) return join(workspace, 'runs');
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error: unknown) {
    const why = error instanceof Error ? error.message : String(error);
    throw new Error(`試験の印が JSON として読めない: ${marker}（${why}）`);
  }
  const runs =
    typeof parsed === 'object' && parsed !== null ? (parsed as { runs?: unknown }).runs : undefined;
  if (runs === undefined) return join(workspace, 'runs');
  if (typeof runs !== 'string' || runs.trim() === '') {
    throw new Error(
      `試験の印の "runs" は、証跡を置くフォルダの場所（文字）で書く: ${marker}（例 "../git-qa-runs"）`,
    );
  }
  if (runs === '~' || runs.startsWith('~/')) return resolve(homedir(), runs.slice(2));
  return isAbsolute(runs) ? resolve(runs) : resolve(workspace, runs);
}

/**
 * **証跡に書く形に直す。**区切りは必ず `/`。
 *
 * `sheet.path` は `run.json` に入って**人の手を渡る。**Windows で走らせた証跡に
 * `docs\\検証.tsv` と書くと、**macOS では開けない。**
 * ケースのフォルダ（`case-001/screen.webp`）と同じで、**区切りは `/` に揃える。**
 *
 * **その機械の事情を、証跡へ持ち込まない。**
 */
export function toEvidencePath(path: string): string {
  return path.split('\\').join('/');
}

/**
 * 証跡に書くシートの場所。**ワークスペースからの相対にする。**
 *
 * いままでは選んだままの絶対パスが入っていた。実物がこれ ——
 *
 * ```
 * "path": "/Users/<個人名>/Documents/GitHub/git-qa/sheets/android-settings-ja.tsv"
 * ```
 *
 * **git で管理するなら、個人名が混ざる**（product-baseline §25）。
 * 相対にすれば、**誰の機械でも同じ形**になる。
 *
 * **外に在るシートは、そのまま。**`../../..` は相対でも持ち運べない。
 */
export function sheetPathIn(workspace: string, sheetPath: string): string {
  const rel = relative(workspace, sheetPath);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) return sheetPath;
  return toEvidencePath(rel);
}
