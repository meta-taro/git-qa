import { beforeEach, describe, expect, it } from 'vitest';

import { createWindowsDesktopAdapter } from '../../src/win/adapter.js';

/**
 * **UI Automation の HelpText も、押す先の名前の候補にする**（2026-12-17・12 月の改善案・md-business の席）。
 *
 * 絵だけのボタン（保存の床アイコンなど）は Name が空で、HelpText（ツールチップの文）にだけ名前が在る。
 * 道具は 7 列目に `help` を付けて返す。**画面に出ていない文字**なので、押す先を探すのには使い、
 * 期待結果の判定（画面の文字）には混ぜない（見えない字で「表示される」が通ってはいけない）。
 */
const WINDOW_LINE = [
  '4242',
  '100',
  'C:\\app\\md-business.exe',
  'md-business',
  '0',
  '0',
  '800',
  '600',
].join('\t');
const build = { source: 'md-business', label: 'test' };

let sent: string[][];
const TEXT = ['見出し\t400\t30\t200\t20\tText', '保存\t100\t50\t40\t20\tButton\thelp', ''].join(
  '\n',
);

const runTool = (args: readonly string[]): Promise<string> => {
  sent.push([...args]);
  if (args[0] === 'windows') return Promise.resolve(`${WINDOW_LINE}\n`);
  if (args[0] === 'text') return Promise.resolve(TEXT);
  return Promise.resolve('');
};

beforeEach(() => {
  sent = [];
});

const connect = () =>
  createWindowsDesktopAdapter({
    app: 'md-business',
    toolPath: '（試験では起こさない）',
    build,
    runTool,
  }).connect();

describe('Windows の HelpText', () => {
  it('HelpText だけに名前があるボタンを、その名前で押せる', async () => {
    const session = await connect();

    await session.act({ kind: 'tap', target: { at: 'element', ref: '保存' } });

    const press = sent.find((c) => c[0] === 'press');
    expect(press?.slice(0, 4)).toEqual(['press', '4242', '100', '50']);
  });

  it('画面の文字（判定に使う）には混ぜない', async () => {
    const session = await connect();

    const seen = await session.observe();
    const raw = seen.raw as { text: string; ocr: readonly { text: string }[] };

    expect(raw.text).toContain('見出し');
    expect(raw.text).not.toContain('保存');
    expect(raw.ocr.map((line) => line.text)).toEqual(['見出し']);
  });
});
