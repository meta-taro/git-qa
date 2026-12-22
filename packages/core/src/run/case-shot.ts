import { mkdir } from 'node:fs/promises';

import type { FieldBoxes, Screenshot, ScreenshotOptions } from '../adapter/types.js';
import type { ImageTools } from '../adapter/to-webp.js';

import { caseDir, caseDirName } from './layout.js';
import { paintBoxes } from './png-paint.js';
import { saveAsWebp } from './shot-webp.js';
import type { CaseScreenshot, MaskedBox } from './types.js';

/**
 * **判定を置く時点の画面を残す**（2026-09-11・人の指示）。
 *
 * 人は画面を眺めて AI のテストを見守り、AI 側は判定時のキャプチャと動画を撮っていく、
 * という使い方。
 *
 * それまで証跡フォルダには `run.json` しか無かった（実測。10 件の実行すべて）。
 * **「あとで見直す」と言っていた材料が、1 枚も残っていなかった。**
 *
 * **撮れなかったときは、撮らなかったのか失敗したのかを分ける**（`recording` と同じ考え方）。
 * 黙って空にすると、読む人は「そういう実行だった」と受け取ってしまう。
 */

/** 撮る口だけを借りる。**セッション全部を知らなくてよい。** */
type Shooter = {
  /** 画面の無い相手（`command`・C146）には撮る画面が無い。 */
  target?: { readonly kind: string };
  screenshot?: (options?: ScreenshotOptions) => Promise<Screenshot>;
  fieldBoxes?: (ref: string) => Promise<FieldBoxes>;
};

export interface CaptureCaseShotOptions {
  readonly session: Shooter;
  /** 証跡の置き場所。**無ければ撮らない**（失敗ではない）。 */
  readonly runsRoot?: string;
  readonly runId: string;
  readonly caseNo: number;
  /**
   * webp にする道具の場所。**無ければ、撮れた形のまま置く**（2026-09-11）。
   * `sips` は webp を書けないので、外の道具が要る。
   */
  readonly tools?: ImageTools;
  /** 外の道具を呼ぶ。**検査では差し替える。** */
  readonly run?: (command: string, args: readonly string[]) => Promise<void>;
  /**
   * **黒く塗る欄の名前**（`# 伏せる:`・2026-12-13）。
   * 在れば png で撮り、相手に枠を聞いて塗ってから置く。**塗れないなら絵を残さない。**
   */
  readonly masks?: readonly string[];
  /**
   * ファイル名（拡張子より前）。**既定は `screen`**（判定の絵）。
   * 人が撮った絵は `human-N` で置き、判定の絵を上書きしない（C138）。
   */
  readonly base?: string;
}

export async function captureCaseShot(options: CaptureCaseShotOptions): Promise<CaseScreenshot> {
  const { session, runsRoot, runId, caseNo } = options;

  // **置き場所が無いなら、撮らない。**呼び側が渡していないだけで、失敗ではない。
  if (runsRoot === undefined) return { state: 'not_requested' };

  // **画面の無い相手**（C146）。撮れなかったのではなく、撮る画面が無い。出力は `commands` に残る。
  if (session.target?.kind === 'command') {
    return { state: 'unsupported', reason: '画面の無い相手（出力は run.json の commands に残る）' };
  }
  if (session.screenshot === undefined) {
    return { state: 'unsupported', reason: 'この相手は画面を撮る口を持っていない' };
  }

  const masks = options.masks ?? [];
  // **伏せる欄があるのに枠を言えない相手。**塗れない絵を残すより、残さないほうがよい。
  if (masks.length > 0 && session.fieldBoxes === undefined) {
    return {
      state: 'failed',
      reason: '伏せる欄があるのに、この相手は欄の枠を言えないので絵を残さなかった',
    };
  }

  try {
    const shot = await session.screenshot(masks.length > 0 ? { format: 'png' } : undefined);
    const concealed = masks.length > 0 ? await conceal(shot, masks, session) : undefined;
    const dir = caseDir(runsRoot, runId, caseNo);
    await mkdir(dir, { recursive: true });

    // **できれば webp、できなければ撮れた形のまま。**名前と中身は必ず一致する。
    const saved = await saveAsWebp({
      dir,
      bytes: concealed?.bytes ?? shot.bytes,
      format: shot.format,
      tools: options.tools ?? {},
      run: options.run ?? runTool,
      ...(options.base === undefined ? {} : { base: options.base }),
    });

    // 証跡フォルダからの相対で残す。**読む人が動かしても辿れる。**
    const file = `${caseDirName(caseNo)}/${saved.name}`;
    if (concealed === undefined) return { state: 'saved', file };
    return {
      state: 'saved',
      file,
      masked: concealed.masked,
      ...(concealed.notOnScreen.length === 0 ? {} : { notOnScreen: concealed.notOnScreen }),
    };
  } catch (error: unknown) {
    // 握り潰さない。撮れなかったことと、撮らなかったことは別。
    return {
      state: 'failed',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** 外の道具を 1 つ呼ぶ。**出た文字はそのまま理由に載せる。** */
async function runTool(command: string, args: readonly string[]): Promise<void> {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  await promisify(execFile)(command, [...args]);
}

/**
 * **欄を黒く塗る。**相手に枠を聞き、絵の上で塗る。
 * 塗れない形（png でない）・読めない絵は投げる —— 呼び側が `failed` にして、**絵を残さない。**
 */
async function conceal(
  shot: Screenshot,
  masks: readonly string[],
  session: Shooter,
): Promise<{ bytes: Uint8Array; masked: MaskedBox[]; notOnScreen: string[] }> {
  if (shot.format !== 'png') {
    throw new Error(
      `伏せる欄があるのに、塗れる形（png）で撮れなかった（${shot.format}）ので絵を残さなかった`,
    );
  }
  if (session.fieldBoxes === undefined) throw new Error('この相手は欄の枠を言えない');
  const masked: MaskedBox[] = [];
  const notOnScreen: string[] = [];
  for (const label of masks) {
    const found = await session.fieldBoxes(label);
    if (found.state === 'absent') {
      notOnScreen.push(label);
      continue;
    }
    for (const box of found.boxes) masked.push({ label, ...box });
  }
  const bytes = paintBoxes(shot.bytes, masked);
  return { bytes, masked, notOnScreen };
}
