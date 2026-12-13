import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { captureCaseShot } from '../../src/run/case-shot.js';
import { decodePng, encodePng } from '../../src/run/png-paint.js';
import type {
  FieldBoxes,
  Screenshot,
  ScreenshotOptions,
  TargetSession,
} from '../../src/adapter/types.js';

/**
 * **伏せる欄は、残る絵で黒く塗る**（2026-12-13・3 席から同じ要望）。
 *
 * 秘密の値はシートに書けない。書けるのは欄の名前だけ（`# 伏せる: 氏名`）。
 * 相手（アダプタ）がその欄の枠を絵の座標で言い、core が塗って置く。塗った場所は証跡に残る。
 *
 * **塗れないなら、絵を残さない。**伏せると書いた人は、伏せた絵が残ることを前提に証跡を置く。
 */
const made: string[] = [];
const tempDir = async (): Promise<string> => {
  const dir = await mkdtemp(join(tmpdir(), 'git-qa-mask-'));
  made.push(dir);
  return dir;
};
afterEach(async () => {
  for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true });
});

const WIDTH = 6;
const HEIGHT = 4;
const picture = (): Uint8Array => {
  const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let i = 0; i < WIDTH * HEIGHT; i += 1) pixels.set([200, 100, 50, 255], i * 4);
  return encodePng({ width: WIDTH, height: HEIGHT, colorType: 6, pixels });
};

type Session = Pick<TargetSession, 'screenshot' | 'fieldBoxes'>;
const sessionWith = (
  boxes: Record<string, FieldBoxes>,
  shot: (options?: ScreenshotOptions) => Promise<Screenshot> = () =>
    Promise.resolve({ format: 'png', bytes: picture(), capturedAt: '2026-12-13T10:00:00.000Z' }),
): Session => ({
  screenshot: shot,
  fieldBoxes: (ref) => Promise.resolve(boxes[ref] ?? { state: 'absent' }),
});

const shoot = async (session: Session, masks: readonly string[]) => {
  const root = await tempDir();
  const result = await captureCaseShot({ session, runsRoot: root, runId: 'r', caseNo: 1, masks });
  return { root, result };
};

describe('captureCaseShot — 伏せる', () => {
  it('欄の枠を黒く塗って置き、塗った場所と欄の名前を返す', async () => {
    const { root, result } = await shoot(
      sessionWith({ 氏名: { state: 'found', boxes: [{ x: 1, y: 1, width: 2, height: 1 }] } }),
      ['氏名'],
    );

    expect(result).toEqual({
      state: 'saved',
      file: 'case-001/screen.png',
      masked: [{ label: '氏名', x: 1, y: 1, width: 2, height: 1 }],
    });
    const saved = decodePng(
      new Uint8Array(await readFile(join(root, 'r', 'case-001', 'screen.png'))),
    );
    const at = (x: number, y: number): number[] =>
      Array.from(saved.pixels.subarray((y * WIDTH + x) * 4, (y * WIDTH + x) * 4 + 4));
    expect(at(1, 1)).toEqual([0, 0, 0, 255]);
    expect(at(2, 1)).toEqual([0, 0, 0, 255]);
    expect(at(0, 0)).toEqual([200, 100, 50, 255]);
    expect(at(3, 1)).toEqual([200, 100, 50, 255]);
  });

  /** 欄がこの画面に無いなら、それは秘密が写っていないということ。**残してよいが、無かったと書く。** */
  it('欄が画面に無ければ、そのまま置いて「画面に無かった」と残す', async () => {
    const { result } = await shoot(sessionWith({}), ['氏名']);
    expect(result).toEqual({
      state: 'saved',
      file: 'case-001/screen.png',
      masked: [],
      notOnScreen: ['氏名'],
    });
  });

  /** **塗れないなら、絵を残さない。**伏せたつもりの絵が残るのが、いちばん悪い形。 */
  it('相手が欄の枠を言えなければ、絵を残さずに理由を返す', async () => {
    const root = await tempDir();
    const result = await captureCaseShot({
      session: {
        screenshot: () =>
          Promise.resolve({
            format: 'png' as const,
            bytes: picture(),
            capturedAt: '2026-12-13T10:00:00.000Z',
          }),
      },
      runsRoot: root,
      runId: 'r',
      caseNo: 1,
      masks: ['氏名'],
    });
    expect(result.state).toBe('failed');
    expect(result.state === 'failed' && result.reason).toMatch(/欄の枠/);
    await expect(readFile(join(root, 'r', 'case-001', 'screen.png'))).rejects.toThrow();
  });

  it('塗れる形（png）で撮れなければ、絵を残さずに理由を返す', async () => {
    const { root, result } = await shoot(
      sessionWith({ 氏名: { state: 'found', boxes: [{ x: 0, y: 0, width: 1, height: 1 }] } }, () =>
        Promise.resolve({ format: 'webp', bytes: new Uint8Array([1]), capturedAt: 'x' }),
      ),
      ['氏名'],
    );
    expect(result.state).toBe('failed');
    expect(result.state === 'failed' && result.reason).toMatch(/png/);
    await expect(readFile(join(root, 'r', 'case-001', 'screen.webp'))).rejects.toThrow();
  });

  /** 塗るときは、相手に **png で**と頼む（ブラウザは既定で webp を出す）。 */
  it('伏せる欄があるときだけ、png で撮るよう頼む', async () => {
    const asked: (ScreenshotOptions | undefined)[] = [];
    const session = sessionWith(
      { 氏名: { state: 'found', boxes: [{ x: 0, y: 0, width: 1, height: 1 }] } },
      (o) => {
        asked.push(o);
        return Promise.resolve({ format: 'png', bytes: picture(), capturedAt: 'x' });
      },
    );
    await shoot(session, ['氏名']);
    await shoot(session, []);
    expect(asked).toEqual([{ format: 'png' }, undefined]);
  });

  it('伏せる欄が無ければ、いままでどおり（塗った場所の欄も付かない）', async () => {
    const { result } = await shoot(sessionWith({}), []);
    expect(result).toEqual({ state: 'saved', file: 'case-001/screen.png' });
  });
});
