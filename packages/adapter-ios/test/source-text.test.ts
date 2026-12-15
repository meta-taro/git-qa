import { describe, expect, it } from 'vitest';

import { pickByText, sourceToLines } from '../src/wda.js';

/**
 * **絵から読む道具が無くても、口（WDA）から画面の文字を読む**（2026-10-13・Windows の席で踏んだ）。
 *
 * 絵から読む道具（`git-qa-ocr`）は macOS の Vision で、Windows には無い。
 * 無いと「文字が読めない」ので、AI は押す所を探せず BLOCKED、判定は FAIL になっていた。
 * WDA は画面の部品の名前と位置（ポイント）を返す。**絵から読んだ文字と同じ形**
 * （`文字 \t x \t y \t 幅 \t 高さ`・画素・x / y は真ん中）に直して、同じ道で使う。
 */
const tree = {
  type: 'Application',
  label: '設定',
  isVisible: '1',
  rect: { x: 0, y: 0, width: 375, height: 812 },
  children: [
    {
      type: 'NavigationBar',
      label: '一般',
      isVisible: '1',
      rect: { x: 0, y: 44, width: 375, height: 52 },
      children: [],
    },
    {
      type: 'Cell',
      label: '情報',
      isVisible: '1',
      rect: { x: 16, y: 200, width: 343, height: 44 },
      children: [
        {
          type: 'StaticText',
          label: '情報',
          isVisible: '1',
          rect: { x: 60, y: 210, width: 40, height: 24 },
        },
      ],
    },
    {
      type: 'StaticText',
      label: '画面の外',
      isVisible: '0',
      rect: { x: 60, y: 2000, width: 40, height: 24 },
    },
    { type: 'StaticText', label: '', isVisible: '1', rect: { x: 1, y: 1, width: 1, height: 1 } },
  ],
};

describe('sourceToLines', () => {
  it('見えている部品の名前を、画素の真ん中の座標で並べる', () => {
    const lines = sourceToLines(tree, 3).split('\n');
    expect(lines).toContain(
      // ナビゲーションバーの題は棒の中なので、6 つ目の欄に印が付く（棒に隠れている扱いにしない）。
      `一般\t${String(187.5 * 3)}\t${String(70 * 3)}\t${String(375 * 3)}\t${String(52 * 3)}\tbar`,
    );
    expect(lines).toContain(
      `情報\t${String(80 * 3)}\t${String(222 * 3)}\t${String(40 * 3)}\t${String(24 * 3)}`,
    );
  });

  it('見えていない部品と、名前の無い部品は入れない', () => {
    const said = sourceToLines(tree, 3);
    expect(said).not.toContain('画面の外');
    expect(said.split('\n').every((line) => !line.startsWith('\t'))).toBe(true);
  });

  it('アプリそのもの（画面全体）は入れない', () => {
    expect(
      sourceToLines(tree, 3)
        .split('\n')
        .some((line) => line.startsWith('設定\t')),
    ).toBe(false);
  });

  it('同じ名前が重なるなら、押す所はいちばん小さい部品（文字そのもの）になる', () => {
    const found = pickByText(sourceToLines(tree, 3), '情報');
    expect(found).toEqual({ x: 80 * 3, y: 222 * 3, width: 40 * 3, height: 24 * 3 });
  });

  it('isVisible が真偽値でも読める', () => {
    const said = sourceToLines(
      {
        type: 'StaticText',
        label: '開始',
        isVisible: true,
        rect: { x: 0, y: 0, width: 10, height: 10 },
      },
      2,
    );
    expect(said).toBe('開始\t10\t10\t20\t20');
  });
});

/**
 * **欄に打った文字も、画面の文字として読む**（2026-10-20・実機の iPhone 17 で踏んだ）。
 *
 * 設定の検索欄へ「モバイル通信」を打つと、画面には出ているのに、読んだ文字には無かった。
 * WDA は打たれた文字を部品の名前（label）ではなく値（value）に置く。
 * 絵から読む道具が無い Windows では、「欄に〜が入っている」を確かめられなかった。
 */
describe('sourceToLines — 欄の中身', () => {
  const field = (type: string, value: unknown, label = '検索') => ({
    type,
    label,
    value,
    isVisible: '1',
    rect: { x: 8, y: 525, width: 326, height: 28 },
  });

  it('検索欄・入力欄・文章欄に打たれた文字を、欄の位置で並べる', () => {
    for (const type of ['SearchField', 'TextField', 'TextView']) {
      const lines = sourceToLines(field(type, 'モバイル通信'), 1).split('\n');
      expect(lines).toContain('モバイル通信\t171\t539\t326\t28');
      expect(lines).toContain('検索\t171\t539\t326\t28');
    }
  });

  it('値が名前と同じ（空の欄の案内文）なら、重ねて入れない', () => {
    expect(sourceToLines(field('SearchField', '検索'), 1).split('\n')).toHaveLength(1);
  });

  /** 伏せ字の欄は、中身を読まない。 */
  it('パスワードの欄の値は入れない', () => {
    expect(sourceToLines(field('SecureTextField', '••••', 'パスワード'), 1)).not.toContain('••••');
  });

  it('ボタンなど、欄でない部品の値は入れない', () => {
    expect(sourceToLines(field('Switch', '1', 'Wi-Fi'), 1)).toBe('Wi-Fi\t171\t539\t326\t28');
  });
});

/**
 * **iOS の `SecureField` / `TextField` は、部品の木に `label` が無く、`placeholderValue` にしか文字が無い**
 * （2026-11-10・iPhone 17・iOS 27 の席で踏んだ）。案内文は画面に見えているので、画面の文字に入れる。
 */
describe('sourceToLines — 欄の案内文（placeholderValue）', () => {
  const field = (type: string, extra: Record<string, unknown>) => ({
    type,
    isVisible: '1',
    rect: { x: 8, y: 525, width: 326, height: 28 },
    ...extra,
  });

  it('名前の無い欄は、案内文を欄の位置で並べる（伏せ字の欄も案内文は読む）', () => {
    for (const type of ['TextField', 'SecureTextField']) {
      const lines = sourceToLines(field(type, { placeholderValue: 'パスワード' }), 1).split('\n');
      expect(lines).toEqual(['パスワード\t171\t539\t326\t28']);
    }
  });

  it('打ったあと（値がある）は、案内文はもう見えていないので入れない', () => {
    const lines = sourceToLines(
      field('TextField', { placeholderValue: 'ライセンスキー', value: 'ABC-123' }),
      1,
    ).split('\n');
    expect(lines).toEqual(['ABC-123\t171\t539\t326\t28']);
  });

  it('名前と案内文が同じなら重ねない', () => {
    expect(
      sourceToLines(field('TextField', { label: '検索', placeholderValue: '検索' }), 1).split('\n'),
    ).toHaveLength(1);
  });

  it('欄でない部品の案内文は入れない', () => {
    expect(sourceToLines(field('Button', { label: '次へ', placeholderValue: 'x' }), 1)).toBe(
      '次へ\t171\t539\t326\t28',
    );
  });
});

/**
 * **部品の種類で絞る**（2026-12-15・`「開く」ボタンをタップする` を iPhone でも）。
 * 種類は WDA の部品の木の `type` から。名前が子の StaticText に在る部品も、親の種類で拾う。
 */
describe('sourceToLines — 種類で絞る', () => {
  const kinds = {
    type: 'Application',
    label: 'App',
    isVisible: '1',
    rect: { x: 0, y: 0, width: 400, height: 800 },
    children: [
      {
        type: 'StaticText',
        label: '開く',
        isVisible: '1',
        rect: { x: 0, y: 0, width: 100, height: 20 },
      },
      {
        type: 'Button',
        label: '開く',
        isVisible: '1',
        rect: { x: 0, y: 100, width: 100, height: 40 },
        children: [
          {
            type: 'StaticText',
            label: '開く',
            isVisible: '1',
            rect: { x: 10, y: 110, width: 80, height: 20 },
          },
        ],
      },
      {
        type: 'Link',
        label: 'くわしく',
        isVisible: '1',
        rect: { x: 0, y: 200, width: 100, height: 20 },
      },
      {
        type: 'Switch',
        label: '同意する',
        isVisible: '1',
        rect: { x: 0, y: 300, width: 100, height: 30 },
      },
      {
        type: 'TabBar',
        label: '',
        isVisible: '1',
        rect: { x: 0, y: 700, width: 400, height: 80 },
        children: [
          {
            type: 'Button',
            label: '設定',
            isVisible: '1',
            rect: { x: 300, y: 710, width: 100, height: 60 },
          },
        ],
      },
      {
        type: 'Table',
        label: '',
        isVisible: '1',
        rect: { x: 0, y: 400, width: 400, height: 200 },
        children: [
          {
            type: 'Cell',
            label: '',
            isVisible: '1',
            rect: { x: 0, y: 400, width: 400, height: 50 },
            children: [
              {
                type: 'StaticText',
                label: '山田 太郎',
                isVisible: '1',
                rect: { x: 10, y: 410, width: 200, height: 30 },
              },
            ],
          },
        ],
      },
      {
        type: 'Menu',
        label: '',
        isVisible: '1',
        rect: { x: 0, y: 600, width: 200, height: 100 },
        children: [
          {
            type: 'MenuItem',
            label: 'その他',
            isVisible: '1',
            rect: { x: 0, y: 600, width: 200, height: 40 },
          },
          {
            type: 'Button',
            label: '削除',
            isVisible: '1',
            rect: { x: 0, y: 640, width: 200, height: 40 },
          },
        ],
      },
    ],
  };
  const names = (kind: Parameters<typeof sourceToLines>[2]): string[] =>
    sourceToLines(kinds, 1, kind)
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => line.split('\t')[0] ?? '');

  it('種類を書かなければ、今までどおり全部', () => {
    expect(names(undefined)).toEqual([
      '開く',
      '開く',
      '開く',
      'くわしく',
      '同意する',
      '設定',
      '山田 太郎',
      'その他',
      '削除',
    ]);
  });

  it('ボタン＝Button とその中の文字。地の文の「開く」は入らない・タブバーの項目もボタン', () => {
    expect(names('button')).toEqual(['開く', '開く', '設定', '削除']);
    // 押す所は、いちばん小さい「開く」（ボタンの中の文字・y=120）
    expect(pickByText(sourceToLines(kinds, 1, 'button'), '開く')).toMatchObject({ x: 50, y: 120 });
  });

  it('リンク・チェックボックス（Switch）・タブ（TabBar の中）・セル（Cell の中）・メニュー（Menu の中）', () => {
    expect(names('link')).toEqual(['くわしく']);
    expect(names('checkbox')).toEqual(['同意する']);
    expect(names('tab')).toEqual(['設定']);
    expect(names('cell')).toEqual(['山田 太郎']);
    expect(names('menuitem')).toEqual(['その他', '削除']);
  });

  it('その種類に無い名前は空（当てずっぽうで押さない）', () => {
    expect(pickByText(sourceToLines(kinds, 1, 'checkbox'), '開く')).toBeUndefined();
  });
});
