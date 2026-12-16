import { describe, expect, it } from 'vitest';

import type { BidiClient } from '../src/bidi.js';
import { fieldBoxesInImage, fieldBoxesScript, pngWidth, textBoxesInImage } from '../src/find.js';
import { createFirefoxSession } from '../src/firefox-adapter.js';
import { createSafariSession } from '../src/safari-adapter.js';
import type { WebDriverClient } from '../src/webdriver.js';

/**
 * **Firefox・Safari でも `# 伏せる:` の欄の枠を取る**（2026-12-15・12 月の改善案 B の残り）。
 *
 * Chrome は絵が端末の画素（devicePixelRatio 倍）と決まっているが、BiDi と WebDriver の絵は倍率を保証しない。
 * 枠は CSS の px で受け取り、**撮った絵の幅 ÷ 見える幅**で画素に合わせる。
 */

/** PNG の頭だけ（印 + IHDR）。幅を読むのに十分。 */
const pngHeader = (width: number, height = 10): Uint8Array => {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([73, 72, 68, 82], 12); // IHDR
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
};
const base64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');

describe('pngWidth / fieldBoxesInImage', () => {
  it('PNG の IHDR から幅を読む。PNG でなければ undefined', () => {
    expect(pngWidth(pngHeader(2560))).toBe(2560);
    expect(pngWidth(new Uint8Array([1, 2, 3]))).toBeUndefined();
  });

  it('CSS の px の枠を、絵の幅 ÷ 見える幅で画素にする', () => {
    const value = { boxes: [{ x: 10, y: 20, width: 100, height: 30 }], viewport: 1280 };
    expect(fieldBoxesInImage(value, 2560)).toEqual({
      state: 'found',
      boxes: [{ x: 20, y: 40, width: 200, height: 60 }],
    });
  });

  it('無ければ無い。絵の幅か見える幅が読めなければ「読めない」（undefined）', () => {
    expect(fieldBoxesInImage({ absent: true }, 2560)).toEqual({ state: 'absent' });
    expect(
      fieldBoxesInImage({ boxes: [{ x: 1, y: 2, width: 3, height: 4 }] }, 2560),
    ).toBeUndefined();
    expect(
      fieldBoxesInImage(
        { boxes: [{ x: 1, y: 2, width: 3, height: 4 }], viewport: 1280 },
        undefined,
      ),
    ).toBeUndefined();
  });

  it('CSS の px で返す台本は倍率を掛けず、見える幅を添える', () => {
    const css = fieldBoxesScript('APIキー', 'css');
    expect(css).toContain('const ratio = 1;');
    expect(css).toContain('viewport: window.innerWidth');
    expect(fieldBoxesScript('APIキー')).toContain('window.devicePixelRatio');
  });
});

const found = { boxes: [{ x: 10, y: 20, width: 100, height: 30 }], viewport: 1000 };

describe('Safari — 伏せる欄の枠', () => {
  const fakeClient = (reply: unknown, shot: Uint8Array | undefined): WebDriverClient => ({
    sessionId: 'fake',
    open: () => Promise.resolve(),
    close: () => Promise.resolve(),
    get: (path: string) =>
      Promise.resolve(path === '/screenshot' && shot ? base64(shot) : undefined),
    post: (_path: string, body: unknown) =>
      Promise.resolve(
        ((body as { script?: string }).script ?? '').includes(JSON.stringify('APIキー'))
          ? reply
          : undefined,
      ),
  });
  const session = (reply: unknown, shot: Uint8Array | undefined) =>
    createSafariSession({
      client: fakeClient(reply, shot),
      cleanup: () => Promise.resolve(),
      options: { build: { source: 'example/site', label: 'dev' }, settleMs: 0 },
      now: () => new Date('2026-12-15T00:00:00.000Z'),
      label: 'Safari',
    });

  it('CSS の px の枠を、撮った絵の幅で画素に合わせる（2 倍の絵なら 2 倍）', async () => {
    const boxes = await session(found, pngHeader(2000)).fieldBoxes?.('APIキー');
    expect(boxes).toEqual({ state: 'found', boxes: [{ x: 20, y: 40, width: 200, height: 60 }] });
  });

  it('無ければ撮らずに「無い」', async () => {
    expect(await session({ absent: true }, undefined).fieldBoxes?.('APIキー')).toEqual({
      state: 'absent',
    });
  });

  it('絵が撮れなければ、読めなかったと言って止まる（伏せずに残さない）', async () => {
    await expect(session(found, undefined).fieldBoxes?.('APIキー')).rejects.toThrow(
      /欄の枠を読めなかった/,
    );
  });
});

describe('Firefox — 伏せる欄の枠', () => {
  /** BiDi の型つきの返りにする。 */
  const remote = (value: unknown): unknown => {
    if (Array.isArray(value)) return { type: 'array', value: value.map(remote) };
    if (typeof value === 'object' && value !== null)
      return { type: 'object', value: Object.entries(value).map(([k, v]) => [k, remote(v)]) };
    if (typeof value === 'number') return { type: 'number', value };
    if (typeof value === 'boolean') return { type: 'boolean', value };
    return { type: 'string', value: String(value) };
  };
  const fakeBidi = (reply: unknown, shot: Uint8Array | undefined): BidiClient => ({
    send: (method: string, params?: Record<string, unknown>) => {
      if (method === 'browsingContext.captureScreenshot')
        return shot
          ? Promise.resolve({ data: base64(shot) })
          : Promise.reject(new Error('撮れない'));
      if (
        method === 'script.evaluate' &&
        String(params?.['expression']).includes(JSON.stringify('APIキー'))
      )
        return Promise.resolve({ result: remote(reply) });
      return Promise.resolve({});
    },
    on: () => () => undefined,
    close: () => Promise.resolve(),
  });
  const session = (reply: unknown, shot: Uint8Array | undefined) =>
    createFirefoxSession({
      bidi: fakeBidi(reply, shot),
      context: 'ctx',
      cleanup: () => Promise.resolve(),
      options: { build: { source: 'example/site', label: 'dev' }, settleMs: 0 },
      now: () => new Date('2026-12-15T00:00:00.000Z'),
      binary: '/usr/bin/false',
      label: 'Firefox',
    });

  it('CSS の px の枠を、撮った絵の幅で画素に合わせる', async () => {
    const boxes = await session(found, pngHeader(1500)).fieldBoxes?.('APIキー');
    expect(boxes).toEqual({ state: 'found', boxes: [{ x: 15, y: 30, width: 150, height: 45 }] });
  });

  it('無ければ「無い」・絵が撮れなければ読めなかったと言う', async () => {
    expect(await session({ absent: true }, undefined).fieldBoxes?.('APIキー')).toEqual({
      state: 'absent',
    });
    await expect(session(found, undefined).fieldBoxes?.('APIキー')).rejects.toThrow(
      /欄の枠を読めなかった/,
    );
  });
});

/** **この欄の中に出る**（2026-12-16・束 C）。文字の枠も CSS の px で受け取り、撮った絵の幅で画素に合わせる。 */
describe('textBoxesInImage', () => {
  it('CSS の px の枠を、絵の幅 ÷ 見える幅で画素にする。無ければ空。読めなければ undefined', () => {
    expect(textBoxesInImage(found, 2000)).toEqual([{ x: 20, y: 40, width: 200, height: 60 }]);
    expect(textBoxesInImage({ boxes: [], viewport: 1000 }, 2000)).toEqual([]);
    expect(
      textBoxesInImage({ boxes: [{ x: 1, y: 2, width: 3, height: 4 }] }, 2000),
    ).toBeUndefined();
    expect(textBoxesInImage(found, undefined)).toBeUndefined();
  });
});

describe('Safari・Firefox — 文字の枠', () => {
  const fakeClient = (reply: unknown, shot: Uint8Array | undefined): WebDriverClient => ({
    sessionId: 'fake',
    open: () => Promise.resolve(),
    close: () => Promise.resolve(),
    get: (path: string) =>
      Promise.resolve(path === '/screenshot' && shot ? base64(shot) : undefined),
    post: (_path: string, body: unknown) =>
      Promise.resolve(
        ((body as { script?: string }).script ?? '').includes(JSON.stringify('APIキー'))
          ? reply
          : undefined,
      ),
  });
  const safari = (reply: unknown, shot: Uint8Array | undefined) =>
    createSafariSession({
      client: fakeClient(reply, shot),
      cleanup: () => Promise.resolve(),
      options: { build: { source: 'example/site', label: 'dev' }, settleMs: 0 },
      now: () => new Date('2026-12-16T00:00:00.000Z'),
      label: 'Safari',
    });

  it('Safari：CSS の px の枠を撮った絵の幅で画素に合わせる。無ければ撮らずに空', async () => {
    expect(await safari(found, pngHeader(2000)).textBoxes?.('APIキー')).toEqual([
      { x: 20, y: 40, width: 200, height: 60 },
    ]);
    expect(await safari({ boxes: [], viewport: 1000 }, undefined).textBoxes?.('APIキー')).toEqual(
      [],
    );
    await expect(safari(found, undefined).textBoxes?.('APIキー')).rejects.toThrow(
      /文字の枠を読めなかった/,
    );
  });

  const remote = (value: unknown): unknown => {
    if (Array.isArray(value)) return { type: 'array', value: value.map(remote) };
    if (typeof value === 'object' && value !== null)
      return { type: 'object', value: Object.entries(value).map(([k, v]) => [k, remote(v)]) };
    if (typeof value === 'number') return { type: 'number', value };
    if (typeof value === 'boolean') return { type: 'boolean', value };
    return { type: 'string', value: String(value) };
  };
  const fakeBidi = (reply: unknown, shot: Uint8Array | undefined): BidiClient => ({
    send: (method: string, params?: Record<string, unknown>) => {
      if (method === 'browsingContext.captureScreenshot')
        return shot
          ? Promise.resolve({ data: base64(shot) })
          : Promise.reject(new Error('撮れない'));
      if (
        method === 'script.evaluate' &&
        String(params?.['expression']).includes(JSON.stringify('APIキー'))
      )
        return Promise.resolve({ result: remote(reply) });
      return Promise.resolve({});
    },
    on: () => () => undefined,
    close: () => Promise.resolve(),
  });
  const firefox = (reply: unknown, shot: Uint8Array | undefined) =>
    createFirefoxSession({
      bidi: fakeBidi(reply, shot),
      context: 'ctx',
      cleanup: () => Promise.resolve(),
      options: { build: { source: 'example/site', label: 'dev' }, settleMs: 0 },
      now: () => new Date('2026-12-16T00:00:00.000Z'),
      binary: '/usr/bin/false',
      label: 'Firefox',
    });

  it('Firefox：CSS の px の枠を撮った絵の幅で画素に合わせる。無ければ空', async () => {
    expect(await firefox(found, pngHeader(1500)).textBoxes?.('APIキー')).toEqual([
      { x: 15, y: 30, width: 150, height: 45 },
    ]);
    expect(await firefox({ boxes: [], viewport: 1000 }, undefined).textBoxes?.('APIキー')).toEqual(
      [],
    );
  });
});
