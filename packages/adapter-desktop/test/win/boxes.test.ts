import { describe, expect, it } from 'vitest';

import { createWindowsDesktopAdapter } from '../../src/win/adapter.js';

/**
 * **Windows でも「欄の中に出る」「ボタンの字は除く」「伏せる」を見る**（2026-12-22・束 C の Windows の残り）。
 *
 * 道具の行（UI Automation の Name・値・HelpText と、その枠と ControlType）を、mac の段 1 と同じ形に直して
 * 同じ判定を使う。道具の行は平らなので、**親子は枠の包み方で見る**（ボタンの中の字＝ボタンの枠の中の行）。
 * 座標は画面の画素。絵は窓だけを実寸で撮るので、**窓の左上を引けば絵の画素**になる。
 */
const WINDOW_LINE = ['4242', '100', 'C:\\app\\app.exe', 'app', '100', '50', '800', '600'].join(
  '\t',
);
const build = { source: 'app', label: 'test' };

// 名前・中心 x・中心 y・幅・高さ・ControlType（・help）
const TEXT = [
  '保存\t200\t100\t80\t30\tButton',
  '保存\t200\t100\t40\t16\tText',
  'メッセージ\t400\t300\t300\t100\tGroup',
  '保存しました\t400\t300\t120\t20\tText',
  '氏名\t150\t400\t60\t20\tText',
  '\t300\t400\t160\t24\tEdit',
  '山田\t300\t400\t160\t24\tEdit',
  '閉じる\t500\t100\t60\t30\tButton\thelp',
  '',
].join('\n');

const runTool = (args: readonly string[]): Promise<string> => {
  if (args[0] === 'windows') return Promise.resolve(`${WINDOW_LINE}\n`);
  if (args[0] === 'text') return Promise.resolve(TEXT);
  return Promise.resolve('');
};

const connect = () =>
  createWindowsDesktopAdapter({
    app: 'app',
    toolPath: '（試験では起こさない）',
    build,
    runTool,
  }).connect();

describe('Windows：文字と欄の枠', () => {
  it('文字の枠を、窓の左上を 0 にした絵の画素で返す', async () => {
    const session = await connect();

    const boxes = await session.textBoxes?.('保存しました');

    expect(boxes).toEqual([{ x: 240, y: 240, width: 120, height: 20 }]);
  });

  it('名前の付いた欄（入れ物）の枠を返す', async () => {
    const session = await connect();

    const found = await session.fieldBoxes?.('メッセージ');

    // 先頭がその部品。続く入力欄も入る（名札かもしれないので・mac の段 1 と同じ決め方）。
    expect(found?.state).toBe('found');
    expect(found?.state === 'found' ? found.boxes[0] : undefined).toEqual({
      x: 150,
      y: 200,
      width: 300,
      height: 100,
    });
  });

  it('名札に当たったら、続く入力欄（値の入る所）も枠に入れる', async () => {
    const session = await connect();

    const found = await session.fieldBoxes?.('氏名');

    expect(found).toEqual({
      state: 'found',
      boxes: [
        { x: 20, y: 340, width: 60, height: 20 },
        { x: 120, y: 338, width: 160, height: 24 },
      ],
    });
  });

  it('画面に無い名前の欄は absent', async () => {
    const session = await connect();

    expect(await session.fieldBoxes?.('住所')).toEqual({ state: 'absent' });
  });

  it('ボタンの字は、ボタンの中の字ごと除く。画面に出ていない名前（HelpText）も入れない', async () => {
    const session = await connect();

    const text = await session.textExcept?.('button');

    expect(text?.split('\n')).toEqual(['メッセージ', '保存しました', '氏名', '山田']);
  });
});
