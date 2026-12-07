import { statSync } from 'node:fs';
import { posix, win32 } from 'node:path';

import type { ImageTools } from '@git-qa/core';

/**
 * webp にする道具を探す（2026-09-11・人の指示で webp 出力を入れた）。
 *
 * **前提を増やさない。**在れば使い、無ければ撮れた形のまま置く。
 * macOS の `sips` は webp を**書けない**ので、外の道具でしか作れない
 * （`sips --formats` に `Writable` が付いていない・実測）。
 *
 * **こちらから入れさせない。**案内には「あると webp になる」とだけ書く。
 */
export function pickImageTools(find: (name: string) => string | undefined): ImageTools {
  const cwebp = find('cwebp');
  const ffmpeg = find('ffmpeg');
  return {
    ...(cwebp === undefined ? {} : { cwebp }),
    ...(ffmpeg === undefined ? {} : { ffmpeg }),
  };
}

/** Windows で PATHEXT が無いときに見る拡張子。**無いことは稀だが、無いと何も見つからない。** */
const DEFAULT_WIN_EXTENSIONS = ['.exe', '.cmd', '.bat', '.com'];

/**
 * **PATH を自分で歩く**（2026-12-07）。
 *
 * それまで `/usr/bin/which` を起こして探していた。**Windows には無い**ので、ffmpeg を入れてあっても
 * 必ず「持っていない」になり、**Windows の録画は絵（jpg）のまま、webp にもならなかった。**
 * 録画の仕組み（絵を溜めて繋ぐ・`frame-recording.ts`）は Windows にも繋いであったのに、
 * 繋ぐ道具だけが一度も見つかっていなかった。
 *
 * Windows は区切りが `;`、実行ファイルには `PATHEXT` の拡張子が付く。**名前そのままのファイルは無い。**
 * `exists` は**ファイルかどうか**まで見る —— 道具と同じ名前のフォルダが PATH の下に在ることがある。
 */
export function findOnPath(
  name: string,
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  exists: (path: string) => boolean,
): string | undefined {
  const onWindows = platform === 'win32';
  const path = onWindows ? win32 : posix;
  // Windows の環境変数は大文字小文字を区別しないが、**ここへ来る値は区別する**（検査では素の object）。
  const dirs = (env['PATH'] ?? env['Path'] ?? '').split(path.delimiter).filter((d) => d !== '');
  const names = onWindows ? withWindowsExtensions(name, env['PATHEXT']) : [name];

  for (const dir of dirs) {
    for (const file of names) {
      const candidate = path.join(dir, file);
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

/** `ffmpeg` → `ffmpeg.exe` / `ffmpeg.cmd` …。**拡張子は小文字で付ける**（Windows のファイル名は区別しない）。 */
function withWindowsExtensions(name: string, pathext: string | undefined): string[] {
  const extensions = (pathext ?? '')
    .split(';')
    .map((ext) => ext.trim().toLowerCase())
    .filter((ext) => ext.startsWith('.'));
  const list = extensions.length === 0 ? DEFAULT_WIN_EXTENSIONS : extensions;
  return list.map((ext) => `${name}${ext}`);
}

/** ファイルとして在るか。**フォルダは在っても使えない**（同じ名前のフォルダは起こせない）。 */
const isFile = (path: string): boolean => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** PATH から探す。**見つからないのは普通のこと**なので、黙って `undefined`。 */
export function whichTool(name: string): string | undefined {
  return findOnPath(name, process.env, process.platform, isFile);
}

/** 探し終えた道具。**起動のたびに 1 度だけ数える。** */
export const imageTools = (): ImageTools => pickImageTools(whichTool);
