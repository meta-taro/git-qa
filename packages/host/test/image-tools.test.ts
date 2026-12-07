import { describe, expect, it } from 'vitest';

import { findOnPath, pickImageTools } from '../src/image-tools.js';

/**
 * webp にする道具を探す（2026-09-11）。
 *
 * **入っていないことを理由に止めない。**無ければ、撮れた形のまま置く。
 * **こちらから入れさせない** —— §12 の「依存を足すときは確認する」に従い、
 * 前提を増やさず、**在れば使う**形にする。
 */
describe('pickImageTools', () => {
  it('見つかったものだけを持つ', () => {
    const tools = pickImageTools((name) =>
      name === 'cwebp' ? '/opt/homebrew/bin/cwebp' : undefined,
    );

    expect(tools).toEqual({ cwebp: '/opt/homebrew/bin/cwebp' });
  });

  it('両方あれば両方持つ', () => {
    const tools = pickImageTools((name) => `/x/${name}`);

    expect(tools).toEqual({ cwebp: '/x/cwebp', ffmpeg: '/x/ffmpeg' });
  });

  /** **無いものを持たない。**空のキーを置くと、在ると勘違いされる。 */
  it('どちらも無ければ空', () => {
    expect(pickImageTools(() => undefined)).toEqual({});
  });
});

/**
 * **PATH は自分で歩く**（2026-12-07）。
 *
 * それまで `/usr/bin/which` を起こして探していた。**Windows には無い**ので、
 * ffmpeg を入れてあっても必ず「持っていない」になり、**Windows の録画は絵（jpg）のまま、
 * webp にもならなかった。**録画の仕組み（絵を溜めて繋ぐ）は Windows にも繋いであったのに、
 * 繋ぐ道具だけが一度も見つかっていなかった。
 */
describe('findOnPath', () => {
  const only =
    (...files: string[]) =>
    (path: string): boolean =>
      files.includes(path);

  it('PATH の順に見て、最初に在ったものを返す', () => {
    const found = findOnPath(
      'ffmpeg',
      { PATH: '/usr/bin:/opt/homebrew/bin' },
      'darwin',
      only('/opt/homebrew/bin/ffmpeg'),
    );

    expect(found).toBe('/opt/homebrew/bin/ffmpeg');
  });

  /** **Windows は区切りが `;`、実行ファイルには `.exe` が付く。**`ffmpeg` という名の素のファイルは無い。 */
  it('Windows では PATHEXT の拡張子を付けて探す', () => {
    const found = findOnPath(
      'ffmpeg',
      { Path: 'C:\\Windows\\System32;C:\\tools\\ffmpeg\\bin', PATHEXT: '.COM;.EXE;.BAT;.CMD' },
      'win32',
      only('C:\\tools\\ffmpeg\\bin\\ffmpeg.exe'),
    );

    expect(found).toBe('C:\\tools\\ffmpeg\\bin\\ffmpeg.exe');
  });

  /** PATHEXT が無い環境でも `.exe` は見る（無いことは稀だが、無いと何も見つからなくなる）。 */
  it('Windows で PATHEXT が無ければ .exe を見る', () => {
    const found = findOnPath(
      'cwebp',
      { Path: 'C:\\tools\\webp' },
      'win32',
      only('C:\\tools\\webp\\cwebp.exe'),
    );

    expect(found).toBe('C:\\tools\\webp\\cwebp.exe');
  });

  /** **macOS / Linux で `.exe` を探しに行かない。**PATHEXT が紛れていても無視する。 */
  it('Windows 以外では名前そのままだけを見る', () => {
    const found = findOnPath(
      'ffmpeg',
      { PATH: '/usr/local/bin', PATHEXT: '.EXE' },
      'linux',
      only('/usr/local/bin/ffmpeg.exe'),
    );

    expect(found).toBeUndefined();
  });

  it('どこにも無ければ undefined（在る・無いの判断は呼ぶ側）', () => {
    expect(findOnPath('ffmpeg', { PATH: '/usr/bin:/bin' }, 'darwin', () => false)).toBeUndefined();
  });

  /** PATH が無い・空の環境でも落ちない（配布版をアイコンから起こすと、PATH が痩せていることがある）。 */
  it('PATH が無くても落ちずに undefined', () => {
    expect(findOnPath('ffmpeg', {}, 'darwin', () => true)).toBeUndefined();
    expect(findOnPath('ffmpeg', { PATH: '' }, 'win32', () => true)).toBeUndefined();
  });
});
