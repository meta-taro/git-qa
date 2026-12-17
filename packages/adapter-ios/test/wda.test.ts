import { describe, expect, it } from 'vitest';

import {
  createWdaClient,
  findBack,
  findFieldRects,
  findTextRects,
  hasKeyboard,
  pickByText,
  sourceToLines,
  toPoints,
} from '../src/wda.js';

/**
 * **iPhone / iPad を押す口**（WebDriverAgent・2026-10-06 に作ると決めた・C99）。
 *
 * WebDriverAgent（WDA）は端末の中で動く HTTP の口。**押す・打つ**をここへ頼む。
 * 署名して端末へ入れるのは人の作業（Apple の開発者アカウント）。git-qa はその口を使うだけ。
 *
 * 試験では WDA を偽の `fetch` で置き換え、**何を頼んだか**を見る。
 */
type Sent = { method: string; path: string; body?: unknown };

const fakeWda = (scale = 3) => {
  const sent: Sent[] = [];
  const fetchImpl = (url: string, init?: { method?: string; body?: string }) => {
    const path = new URL(url).pathname;
    const method = init?.method ?? 'GET';
    sent.push({
      method,
      path,
      ...(init?.body === undefined ? {} : { body: JSON.parse(init.body) }),
    });
    const reply = (value: unknown) =>
      Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(value) });
    if (path === '/status') return reply({ value: { ready: true } });
    if (path === '/session' && method === 'POST')
      return reply({ sessionId: 'S1', value: { sessionId: 'S1' } });
    if (path.endsWith('/wda/screen')) return reply({ value: { scale } });
    if (path.endsWith('/window/size')) return reply({ value: { width: 402, height: 874 } });
    return reply({ value: null });
  };
  return { sent, fetchImpl };
};

describe('toPoints', () => {
  /** 映像は画素、WDA はポイントを受け取る。**倍率で割る**（iPhone はふつう 3 倍）。 */
  it('画素をポイントに直す', () => {
    expect(toPoints({ x: 603, y: 1311 }, 3)).toEqual({ x: 201, y: 437 });
  });
});

describe('pickByText', () => {
  const ocr = [
    '設定\t600\t300\t90\t40',
    'Wi-Fi の設定\t600\t900\t300\t40',
    '設定\t200\t2000\t60\t30',
  ].join('\n');

  it('完全一致を先に、その中でいちばん小さいもの', () => {
    expect(pickByText(ocr, '設定')).toEqual({ x: 200, y: 2000, width: 60, height: 30 });
  });

  it('完全一致が無ければ部分一致', () => {
    expect(pickByText(ocr, 'Wi-Fi')).toEqual({ x: 600, y: 900, width: 300, height: 40 });
  });

  it('無ければ undefined（当てずっぽうで押さない）', () => {
    expect(pickByText(ocr, '一般')).toBeUndefined();
  });
});

describe('createWdaClient', () => {
  it('口が生きているかを聞く', async () => {
    const { fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await expect(wda.ready()).resolves.toBe(true);
  });

  it('押すのは、ポイントの座標で「指を置いて離す」', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.tap({ x: 201, y: 437 });

    const actions = sent.find((one) => one.path === '/session/S1/actions');
    expect(actions?.method).toBe('POST');
    expect(JSON.stringify(actions?.body)).toContain('"pointerType":"touch"');
    expect(JSON.stringify(actions?.body)).toContain('"x":201');
    expect(JSON.stringify(actions?.body)).toContain('"y":437');
  });

  /**
   * **画面の大きさを聞く**（2026-11-10・iPhone 17 の席で「画面の大きさが分からない」と止まった）。
   * `「X」が見えるまで送る` は画面の大きさからなぞる所を決めるので、WDA だけの形でも要る。
   */
  it('画面の大きさ（ポイント）を聞く', async () => {
    const { sent, fetchImpl } = fakeWda();
    const client = createWdaClient('http://127.0.0.1:8100', fetchImpl);
    const size = await client.windowSize();
    expect(sent.map((s) => s.path)).toContain('/session/S1/window/size');
    expect(size).toEqual({ width: 402, height: 874 });
  });

  it('倍率を聞く', async () => {
    const { fetchImpl } = fakeWda(2);
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await expect(wda.scale()).resolves.toBe(2);
  });

  it('文字は、いま焦点のある欄へ打つ', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.type('テスト太郎');

    const keys = sent.find((one) => one.path === '/session/S1/wda/keys');
    expect(keys?.body).toEqual({ value: ['テ', 'ス', 'ト', '太', '郎'] });
  });

  /** **口が生きていなければ、そう言う。**押せたことにしない。 */
  it('口が返事をしなければ、理由を言って落ちる', async () => {
    const wda = createWdaClient('http://127.0.0.1:8100', () =>
      Promise.reject(new Error('connect ECONNREFUSED')),
    );

    await expect(wda.tap({ x: 1, y: 1 })).rejects.toThrow(/WebDriverAgent.*ECONNREFUSED/);
  });
});

/**
 * **セッションが無効になったら、作り直して 1 回だけやり直す**（2026-10-07・実機で踏んだ）。
 * WDA はセッションを 1 つしか持てない。別の誰かが作ると前のものは消え、押すと 404 になった。
 */
describe('createWdaClient — セッションの作り直し', () => {
  it('404 が返ったら、セッションを作り直してやり直す', async () => {
    const sent: string[] = [];
    let sessions = 0;
    const fetchImpl = (url: string, init?: { method?: string; body?: string }) => {
      const path = new URL(url).pathname;
      sent.push(`${init?.method ?? 'GET'} ${path}`);
      const reply = (status: number, value: unknown) =>
        Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(value) });
      if (path === '/session') {
        sessions += 1;
        return reply(200, { sessionId: `S${String(sessions)}` });
      }
      // 1 本目のセッションは、もう消えている。
      if (path.startsWith('/session/S1/'))
        return reply(404, { value: { error: 'invalid session id' } });
      return reply(200, { value: null });
    };
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.tap({ x: 1, y: 2 });

    expect(sessions).toBe(2);
    expect(sent.filter((one) => one.endsWith('/actions'))).toEqual([
      'POST /session/S1/actions',
      'POST /session/S2/actions',
    ]);
  });
});

/** **なぞる**（2026-10-07）。指を置いて、間を取りながら動かして離す。 */
describe('createWdaClient — なぞる', () => {
  it('指を置いて動かして離す（ポイントの座標で）', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.swipe({ x: 180, y: 600 }, { x: 180, y: 250 }, 300);

    const body = JSON.stringify(sent.find((one) => one.path === '/session/S1/actions')?.body);
    expect(body).toContain('"x":180,"y":600');
    expect(body).toContain('"duration":300,"x":180,"y":250');
  });
});

/**
 * **画面の絵を WDA から取る**（2026-10-07・実機で踏んだ）。
 * USB で映す口は、前のプロセスが手放した直後に 10 秒以上見えなくなり、手順ごとに撮ると必ず落ちた。
 * WDA があるなら、絵も WDA から取る（PNG を base64 で返す）。
 */
describe('createWdaClient — 画面の絵', () => {
  it('base64 の PNG を、そのままの bytes に戻す', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const fetchImpl = (url: string) => {
      const path = new URL(url).pathname;
      const value = path === '/screenshot' ? png.toString('base64') : null;
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ value }) });
    };
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    const got = await wda.screenshot();

    expect([...got]).toEqual([...png]);
  });
});

describe('createWdaClient — 起動とホーム', () => {
  it('識別子でアプリを起動する', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.launch('com.apple.Preferences');

    expect(sent.find((one) => one.path === '/session/S1/wda/apps/launch')?.body).toEqual({
      bundleId: 'com.apple.Preferences',
    });
  });

  it('起動の前にいったん止める（前に開いていた画面から始めない）', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.launch('com.apple.Preferences');

    const apps = sent.filter((one) => one.path.startsWith('/session/S1/wda/apps/'));
    expect(apps.map((one) => one.path)).toEqual([
      '/session/S1/wda/apps/terminate',
      '/session/S1/wda/apps/launch',
    ]);
    expect(apps[0]?.body).toEqual({ bundleId: 'com.apple.Preferences' });
  });

  it('ホーム画面へ戻る', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);

    await wda.home();

    expect(sent.some((one) => one.path === '/wda/homescreen' && one.method === 'POST')).toBe(true);
  });
});

describe('findBack', () => {
  /**
   * **iPhone の「戻る」は、画面左上の「<」**（2026-10-15・Windows の席で BACK を断られた）。
   * 部品の木から、ナビゲーションバーの左寄りのボタンを探す。座標はポイント（WDA が受け取る単位）。
   */
  const app = (children: unknown[]) => ({
    type: 'Application',
    rect: { x: 0, y: 0, width: 402, height: 874 },
    children,
  });
  const navBar = (buttons: unknown[]) => ({
    type: 'NavigationBar',
    isVisible: '1',
    rect: { x: 0, y: 62, width: 402, height: 54 },
    children: buttons,
  });
  const button = (label: string, x: number, isVisible: string = '1') => ({
    type: 'Button',
    label,
    isVisible,
    rect: { x, y: 70, width: 60, height: 40 },
  });

  it('ナビゲーションバーの左寄りのボタンを返し、画面の大きさも返す', () => {
    const found = findBack(app([navBar([button('編集', 330), button('設定', 8)])]));
    expect(found).toEqual({
      back: { x: 38, y: 90 },
      width: 402,
      height: 874,
      bars: [{ x: 0, y: 62, width: 402, height: 54 }],
      barItems: [
        { x: 330, y: 70, width: 60, height: 40 },
        { x: 8, y: 70, width: 60, height: 40 },
      ],
    });
  });

  it('右寄りのボタンしか無ければ、戻るボタンは無いとする', () => {
    expect(findBack(app([navBar([button('編集', 330)])])).back).toBeUndefined();
  });

  it('見えていないボタンは数えない', () => {
    expect(findBack(app([navBar([button('設定', 8, '0')])])).back).toBeUndefined();
  });

  it('ナビゲーションバーが無ければ、戻るボタンは無いとする', () => {
    expect(findBack(app([button('設定', 8)])).back).toBeUndefined();
  });

  /**
   * **画面に浮いている棒（タブバー・ツールバー・ナビゲーションバー）の位置も返す**
   * （2026-11-11・iPhone 17 の席で、タブバーの裏に半分隠れた行の真ん中を押してタブバーに当たった）。
   * 押す前に、見つけた部品がこれらに隠れていないかを見るのに要る。見えていない棒は数えない。
   */
  it('見えている棒（タブバー・ツールバー・ナビゲーションバー）の矩形を返す', () => {
    const tabBar = {
      type: 'TabBar',
      isVisible: '1',
      rect: { x: 0, y: 790, width: 402, height: 60 },
    };
    const hidden = {
      type: 'Toolbar',
      isVisible: '0',
      rect: { x: 0, y: 700, width: 402, height: 44 },
    };
    const found = findBack(app([navBar([]), tabBar, hidden]));
    expect(found.bars).toEqual([
      { x: 0, y: 62, width: 402, height: 54 },
      { x: 0, y: 790, width: 402, height: 60 },
    ]);
  });

  it('棒が無ければ、bars は空', () => {
    expect(findBack(app([button('設定', 8)])).bars).toEqual([]);
  });

  /**
   * **画面と同じ大きさの棒は、何も覆っていない**（2026-11-19・iPhone 17・iOS 27 の席）。
   * iOS 26 以降の SwiftUI は、ナビゲーションのツールバー用に**画面全体の大きさの `Toolbar`**
   * （中身は空）を木に置く。これを棒と数えると、タブバーの項目まで「上の棒に隠れている」になる。
   */
  it('画面の半分より高い棒（全画面の Toolbar）は、棒として数えない', () => {
    const fullScreen = {
      type: 'Toolbar',
      isVisible: '1',
      rect: { x: 0, y: 0, width: 402, height: 874 },
      children: [{ type: 'Other', isVisible: '1', rect: { x: 0, y: 0, width: 402, height: 874 } }],
    };
    const tabBar = {
      type: 'TabBar',
      isVisible: '1',
      rect: { x: 0, y: 791, width: 402, height: 83 },
      children: [button('設定', 279)],
    };
    const found = findBack(app([fullScreen, tabBar]));
    expect(found.bars).toEqual([{ x: 0, y: 791, width: 402, height: 83 }]);
  });

  /**
   * **棒の中の部品の位置も返す**（2026-11-19）。絵から読んだ文字には「棒の中」の印が付かないので、
   * 押す前に、見つけた文字が棒の中の部品に当たるかを矩形で見る。全画面の Toolbar の中身は入れない。
   */
  it('棒の中の、名前のある部品の矩形を barItems に返す（全画面の Toolbar の中身は入れない）', () => {
    const fullScreen = {
      type: 'Toolbar',
      isVisible: '1',
      rect: { x: 0, y: 0, width: 402, height: 874 },
      children: [
        {
          type: 'Button',
          label: '全体',
          isVisible: '1',
          rect: { x: 0, y: 0, width: 402, height: 874 },
        },
      ],
    };
    const tabBar = {
      type: 'TabBar',
      isVisible: '1',
      rect: { x: 0, y: 791, width: 402, height: 83 },
      children: [
        {
          type: 'Button',
          label: '設定',
          isVisible: '1',
          rect: { x: 279, y: 795, width: 98, height: 54 },
        },
        {
          type: 'Button',
          label: '',
          isVisible: '1',
          rect: { x: 100, y: 795, width: 98, height: 54 },
        },
        {
          type: 'Button',
          label: '隠れた',
          isVisible: '0',
          rect: { x: 10, y: 795, width: 60, height: 54 },
        },
      ],
    };
    const found = findBack(app([fullScreen, tabBar]));
    expect(found.barItems).toEqual([{ x: 279, y: 795, width: 98, height: 54 }]);
  });
});

/**
 * **棒の中の部品には印を付ける**（2026-11-12・iPhone 17 の席）。
 * C118 は棒に隠れた部品を見分けるが、棒の中の項目（タブバーの「設定」）まで隠れている扱いにしていた。
 */
describe('sourceToLines / pickByText — 棒の中の印', () => {
  const node = (
    type: string,
    label: string,
    rect: { x: number; y: number; width: number; height: number },
    children: unknown[] = [],
  ) => ({
    type,
    label,
    rect,
    isVisible: '1',
    children,
  });
  const tree = node('Application', 'app', { x: 0, y: 0, width: 402, height: 874 }, [
    node('Button', '回線の設定', { x: 0, y: 700, width: 402, height: 53 }),
    node('TabBar', '', { x: 0, y: 790, width: 402, height: 84 }, [
      node('Button', '設定', { x: 300, y: 798, width: 80, height: 48 }),
    ]),
  ]);

  it('棒の中の部品の行には 6 つ目の欄に印が付き、外の部品には付かない', () => {
    const lines = sourceToLines(tree, 1).split('\n');

    expect(lines.find((l) => l.startsWith('設定\t'))).toBe('設定\t340\t822\t80\t48\tbar');
    expect(lines.find((l) => l.startsWith('回線の設定\t'))).toBe('回線の設定\t201\t726.5\t402\t53');
  });

  it('pickByText は印を inBar として返す（印の無い行は false）', () => {
    const text = sourceToLines(tree, 1);

    expect(pickByText(text, '設定')?.inBar).toBe(true);
    expect(pickByText(text, '回線の設定')?.inBar).toBeUndefined();
  });
});

/**
 * **前面に居るアプリ**（C121）。共有の実機を別の人が使い始めていないかを、操作の前後で見比べるのに要る。
 */
describe('createWdaClient — 前面のアプリ', () => {
  it('activeAppInfo の bundleId を返す', async () => {
    const { sent, fetchImpl } = fakeWda();
    const asking = (url: string, init?: { method?: string; body?: string }) => {
      if (new URL(url).pathname === '/wda/activeAppInfo') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ value: { bundleId: 'com.apple.Preferences', pid: 12 } }),
        });
      }
      return fetchImpl(url, init);
    };
    const wda = createWdaClient('http://127.0.0.1:8100', asking);

    expect(await wda.activeApp()).toBe('com.apple.Preferences');
    expect(sent.some((one) => one.path === '/wda/activeAppInfo')).toBe(false);
  });

  it('bundleId が無ければ undefined（読めなかったことを、どこかのアプリと言わない）', async () => {
    const { fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);
    expect(await wda.activeApp()).toBeUndefined();
  });
});

describe('findFieldRects — 伏せる欄の枠', () => {
  /** 部品の木の見本：名札（StaticText）と、そのあとの入力欄。座標はポイント・倍率 3。 */
  const FORM = {
    type: 'Application',
    rect: { x: 0, y: 0, width: 402, height: 874 },
    children: [
      {
        type: 'Other',
        rect: { x: 0, y: 100, width: 402, height: 400 },
        children: [
          { type: 'StaticText', label: '氏名', rect: { x: 20, y: 120, width: 80, height: 20 } },
          {
            type: 'TextField',
            label: '',
            value: '山田 太郎',
            rect: { x: 20, y: 150, width: 362, height: 44 },
          },
          { type: 'StaticText', label: 'メール', rect: { x: 20, y: 220, width: 80, height: 20 } },
          {
            type: 'TextField',
            label: '',
            placeholderValue: 'メールアドレス',
            rect: { x: 20, y: 250, width: 362, height: 44 },
          },
          { type: 'Button', label: '保存', rect: { x: 20, y: 320, width: 362, height: 44 } },
          {
            type: 'StaticText',
            label: '氏名',
            isVisible: '0',
            rect: { x: 20, y: 900, width: 80, height: 20 },
          },
        ],
      },
    ],
  };

  it('名札に当たったら、名札と、そのあとに続く入力欄の両方を、画素で返す', () => {
    expect(findFieldRects(FORM, '氏名', 3)).toEqual([
      { x: 60, y: 360, width: 240, height: 60 },
      { x: 60, y: 450, width: 1086, height: 132 },
    ]);
  });

  it('入力欄そのもの（案内文）に当たったら、その枠だけ', () => {
    expect(findFieldRects(FORM, 'メールアドレス', 3)).toEqual([
      { x: 60, y: 750, width: 1086, height: 132 },
    ]);
  });

  it('画面に無ければ空（秘密は写っていない）。見えていない部品は数えない', () => {
    expect(findFieldRects(FORM, '電話番号', 3)).toEqual([]);
    expect(findFieldRects(FORM, '', 3)).toEqual([]);
    expect(findFieldRects(undefined, '氏名', 3)).toEqual([]);
  });

  it('倍率が読めなければ 1 として扱う（ポイントのまま）', () => {
    expect(findFieldRects(FORM, 'メールアドレス', 0)).toEqual([
      { x: 20, y: 250, width: 362, height: 44 },
    ]);
  });

  it('同じ枠は 1 つに数える（名札と欄が同じ部品）', () => {
    const one = {
      type: 'Application',
      rect: { x: 0, y: 0, width: 402, height: 874 },
      children: [
        { type: 'TextField', label: '氏名', rect: { x: 20, y: 150, width: 362, height: 44 } },
      ],
    };
    expect(findFieldRects(one, '氏名', 2)).toEqual([{ x: 40, y: 300, width: 724, height: 88 }]);
  });
});

describe('createWdaClient — 伏せる欄の枠', () => {
  it('部品の木を読んで、倍率を掛けた枠を返す', async () => {
    const { sent, fetchImpl } = fakeWda(3);
    const client = createWdaClient('http://127.0.0.1:8100', (url, init) => {
      if (new URL(url).pathname.endsWith('/source')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              value: {
                type: 'Application',
                rect: { x: 0, y: 0, width: 402, height: 874 },
                children: [
                  {
                    type: 'TextField',
                    label: '氏名',
                    rect: { x: 10, y: 20, width: 100, height: 40 },
                  },
                ],
              },
            }),
        });
      }
      return fetchImpl(url, init);
    });
    expect(await client.fieldRects('氏名')).toEqual([{ x: 30, y: 60, width: 300, height: 120 }]);
    expect(sent.some((s) => s.path.endsWith('/wda/screen'))).toBe(true);
  });
});

/** **キーボードを閉じる口**（2026-12-15）。iPhone には閉じるキーが無いので、閉じる意味のキーの名前を渡す。 */
describe('createWdaClient — キーボード', () => {
  it('閉じるときは、完了・Done などのキーの名前を渡す（改行は渡さない）', async () => {
    const { sent, fetchImpl } = fakeWda();
    const wda = createWdaClient('http://127.0.0.1:8100', fetchImpl);
    await wda.dismissKeyboard();
    const asked = sent.find((one) => one.path === '/session/S1/wda/keyboard/dismiss');
    expect(asked?.method).toBe('POST');
    const names = (asked?.body as { keyNames: string[] }).keyNames;
    expect(names[0]).toBe('完了');
    expect(names).toContain('Done');
    expect(names).not.toContain('改行');
    expect(names).not.toContain('return');
  });

  it('出ているかは、部品の木に見えている Keyboard が在るかで見る', () => {
    const tree = (shown: string) => ({
      type: 'Application',
      isVisible: '1',
      rect: { x: 0, y: 0, width: 400, height: 800 },
      children: [
        { type: 'Keyboard', isVisible: shown, rect: { x: 0, y: 500, width: 400, height: 300 } },
      ],
    });
    expect(hasKeyboard(tree('1'))).toBe(true);
    expect(hasKeyboard(tree('0'))).toBe(false);
    expect(hasKeyboard({ type: 'Application', children: [] })).toBe(false);
  });
});

/** **この欄の中に出る**（2026-12-16・束 C）。その文字を含む部品（label・value・案内文）の枠を画素で返す。 */
describe('findTextRects — 文字の枠', () => {
  const TREE = {
    type: 'Application',
    rect: { x: 0, y: 0, width: 402, height: 874 },
    children: [
      { type: 'StaticText', label: '必須です', rect: { x: 20, y: 200, width: 100, height: 20 } },
      {
        type: 'TextField',
        label: '',
        value: '山田 太郎',
        rect: { x: 20, y: 150, width: 362, height: 44 },
      },
      {
        type: 'StaticText',
        label: '必須です',
        isVisible: '0',
        rect: { x: 20, y: 900, width: 100, height: 20 },
      },
      { type: 'Button', label: '保存', rect: { x: 20, y: 320, width: 0, height: 44 } },
    ],
  };

  it('label・value に含む部品の枠を、倍率を掛けた画素で返す（見えないもの・大きさの無いものは返さない）', () => {
    expect(findTextRects(TREE, '必須', 3)).toEqual([{ x: 60, y: 600, width: 300, height: 60 }]);
    expect(findTextRects(TREE, '太郎', 3)).toEqual([{ x: 60, y: 450, width: 1086, height: 132 }]);
  });

  it('無ければ空', () => {
    expect(findTextRects(TREE, '電話', 3)).toEqual([]);
    expect(findTextRects(TREE, '', 3)).toEqual([]);
    expect(findTextRects(undefined, '必須', 3)).toEqual([]);
  });
});

/**
 * **ボタンの字は除く**（2026-12-17・束 C）。部品の木から、その種類の部品（と、その中の字）を飛ばして並べる。
 * 種類は押すときと同じ `isKind`（部品の型か先祖の型）。
 */
describe('sourceToLines — 種類の字を除く', () => {
  const node = (
    type: string,
    label: string,
    rect: { x: number; y: number; width: number; height: number },
    children: unknown[] = [],
  ) => ({ type, label, rect, isVisible: '1', children });
  const tree = node('Application', 'app', { x: 0, y: 0, width: 402, height: 874 }, [
    node('StaticText', '保存しました', { x: 0, y: 100, width: 402, height: 20 }),
    node('Button', '', { x: 0, y: 700, width: 402, height: 53 }, [
      node('StaticText', '保存', { x: 10, y: 710, width: 100, height: 20 }),
    ]),
    node('TabBar', '', { x: 0, y: 790, width: 402, height: 84 }, [
      node('Button', '設定', { x: 300, y: 798, width: 80, height: 48 }),
    ]),
  ]);

  it('ボタンを除くと、ボタンの中の字も消える（タブバーのボタンも）', () => {
    const names = sourceToLines(tree, 1, undefined, 'button')
      .split('\n')
      .map((l) => l.split('\t')[0]);
    expect(names).toEqual(['保存しました']);
  });

  it('タブを除くと、タブバーの中だけ消える', () => {
    const names = sourceToLines(tree, 1, undefined, 'tab')
      .split('\n')
      .map((l) => l.split('\t')[0]);
    expect(names).toEqual(['保存しました', '保存']);
  });

  it('口は /source を読んで、その種類を除いた文字を返す', async () => {
    const { fetchImpl } = fakeWda(1);
    const wda = createWdaClient('http://127.0.0.1:8100', (url, init) =>
      new URL(url).pathname.endsWith('/source')
        ? Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ value: tree }) })
        : fetchImpl(url, init),
    );
    const text = await wda.textExcept('button');
    expect(text.split('\n').map((l) => l.split('\t')[0])).toEqual(['保存しました']);
  });
});
