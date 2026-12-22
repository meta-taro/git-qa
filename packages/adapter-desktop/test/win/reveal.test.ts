import { beforeEach, describe, expect, it } from 'vitest';

import { createWindowsDesktopAdapter } from '../../src/win/adapter.js';

/**
 * **窓の下端に半分だけ見えているボタンは、押す前に見える所まで送る**（12 月の改善案・Windows／Electron）。
 *
 * 真ん中が窓の外に出ていると、本物のクリックは窓の縁や別の窓に当たる。
 * UI Automation の `ScrollItem`（`reveal`）で送ってから読み直して押す。送れない相手なら、
 * 見えている部分の真ん中を押す（窓の外は押さない）。
 */
const WINDOW_LINE = ['4242', '100', 'C:\\app\\app.exe', 'app', '0', '0', '800', '600'].join('\t');
const build = { source: 'app', label: 'test' };

let sent: string[][];
let revealed: boolean;
let revealFails: boolean;

const runTool = (args: readonly string[]): Promise<string> => {
  sent.push([...args]);
  if (args[0] === 'windows') return Promise.resolve(`${WINDOW_LINE}\n`);
  if (args[0] === 'text') {
    const y = revealed ? 500 : 590;
    return Promise.resolve(
      `見出し\t400\t30\t200\t20\tText\n送信\t400\t${String(y)}\t120\t40\tButton\n`,
    );
  }
  if (args[0] === 'reveal') {
    if (revealFails) return Promise.reject(new Error('送る口（ScrollItem）が無い'));
    revealed = true;
    return Promise.resolve('revealed');
  }
  return Promise.resolve('');
};

beforeEach(() => {
  sent = [];
  revealed = false;
  revealFails = false;
});

const connect = () =>
  createWindowsDesktopAdapter({
    app: 'app',
    toolPath: '（試験では起こさない）',
    build,
    runTool,
  }).connect();

describe('Windows：窓の縁で切れているボタン', () => {
  it('下端で切れていれば、見える所まで送ってから、読み直した位置を押す', async () => {
    const session = await connect();

    await session.act({ kind: 'tap', target: { at: 'element', ref: '送信' } });

    expect(sent.find((c) => c[0] === 'reveal')).toEqual(['reveal', '4242', '400', '585']);
    expect(sent.find((c) => c[0] === 'press')).toEqual(['press', '4242', '400', '500']);
  });

  it('送れない相手なら、見えている部分の真ん中を押す（窓の外は押さない）', async () => {
    revealFails = true;
    const session = await connect();

    await session.act({ kind: 'tap', target: { at: 'element', ref: '送信' } });

    expect(sent.find((c) => c[0] === 'press')).toEqual(['press', '4242', '400', '585']);
  });

  it('全部見えていれば、送らずにそのまま押す', async () => {
    const session = await connect();

    await session.act({ kind: 'tap', target: { at: 'element', ref: '見出し' } });

    expect(sent.some((c) => c[0] === 'reveal')).toBe(false);
    expect(sent.find((c) => c[0] === 'press')).toEqual(['press', '4242', '400', '30']);
  });
});
