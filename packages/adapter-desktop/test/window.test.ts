import { describe, expect, it } from 'vitest';

import {
  anyWindowScript,
  missingTitledWindowMessage,
  parseTitles,
  raiseWindowScript,
  windowByTitleScript,
  windowTitlesScript,
  captureArgs,
  missingWindowMessage,
  parseWindow,
  tooManyWindowsMessage,
  windowScript,
} from '../src/window.js';

/**
 * 見る窓を決めて、撮る（C55）。
 *
 * **見るほうは段が要らない。**どのアプリでも同じ手で撮れる
 * （実測 2026-09-06: 118 ms / 枚・約 8.5 fps）。
 * 段が要るのは触るほうだけ。
 */

describe('windowScript', () => {
  it('アプリ名をそのまま埋め込まない（引用符を閉じられると別の命令になる）', () => {
    // product-baseline §21。JXA の中で走る文なので、閉じられると何でもできる。
    expect(windowScript('ev"il')).toContain(JSON.stringify('ev"il'));
    expect(windowScript('ev"il')).not.toContain('"ev"il"');
  });

  it('日本語のアプリ名も落とさない（メモ・計算機など）', () => {
    expect(windowScript('計算機')).toContain(JSON.stringify('計算機'));
  });

  it('窓の一覧を OS へ直接聞く', () => {
    expect(windowScript('メモ')).toContain('CGWindowListCopyWindowInfo');
  });

  it('メニューバーや Dock を掴まない（layer 0 の窓だけ）', () => {
    expect(windowScript('メモ')).toContain('kCGWindowLayer');
  });
});

describe('parseWindow', () => {
  /**
   * **持ち主の番号（pid）も読む**（2026-09-07）。
   *
   * 押すのを「画面のこの座標」ではなく「**このアプリのこの座標**」へ送るようにしたので、
   * 相手の pid が要る。これで前面に出さずに押せるようになった。
   */
  it('番号と持ち主と位置と大きさを読む', () => {
    expect(parseWindow('217, 1398, 100, 50, 800, 600')).toEqual({
      id: 217,
      pid: 1398,
      x: 100,
      y: 50,
      width: 800,
      height: 600,
      // **窓の数が無い返り**（古い形）は 1 つとして読む（2026-09-24）。
      sameName: 1,
    });
  });

  it('見つからなければ undefined（当て推量で撮らない）', () => {
    expect(parseWindow('missing value')).toBeUndefined();
    expect(parseWindow('')).toBeUndefined();
    expect(parseWindow('217, 100')).toBeUndefined();
  });

  it('持ち主の番号が取れなければ押せないので undefined', () => {
    expect(parseWindow('217, 0, 100, 50, 800, 600')).toBeUndefined();
  });

  it('大きさの無い窓は撮らない（畳まれている・出来かけ）', () => {
    expect(parseWindow('217, 1398, 0, 0, 0, 0')).toBeUndefined();
  });
});

/**
 * **画面の四角ではなく窓そのものを撮る。**
 * 2026-09-04、`-R x,y,w,h` で撮っていたら手前に重なった別アプリが写った（`app_screenshot`）。
 * 同じ間違いをここで繰り返さない。
 */
describe('captureArgs', () => {
  it('窓の番号を指して撮る（音も影も無し）', () => {
    expect(captureArgs(217, '/tmp/a.jpg')).toEqual([
      '-x',
      '-o',
      '-t',
      'jpg',
      '-l',
      '217',
      '/tmp/a.jpg',
    ]);
  });

  it('画面の四角で切らない（手前に重なった窓を写さない）', () => {
    expect(captureArgs(217, '/tmp/a.jpg')).not.toContain('-R');
  });

  it('塗るときは png で撮る（jpg は塗った縁がにじむ）', () => {
    expect(captureArgs(217, '/tmp/a.png', 'png')).toEqual([
      '-x',
      '-o',
      '-t',
      'png',
      '-l',
      '217',
      '/tmp/a.png',
    ]);
  });
});

/**
 * **2026-09-07、人がライブビューを押しても何も起きなかった。**
 *
 * ログにはこれが 16 回並んでいた。
 *
 *   窓が見つからなくなった: Electron（閉じられていないかを見る）
 *
 * **閉じてはいなかった。**`kCGWindowListOptionOnScreenOnly` は
 * 「いま画面に出ている窓」しか返さない。別のデスクトップ（Space）に居る・
 * 最小化されている・フルスクリーンの裏、のいずれでも消える。
 * **「無い」と「見えていない」を同じ文言にしない。**
 */
describe('anyWindowScript', () => {
  it('画面に出ていない窓も数える（見えていないだけ、を見分けるため）', () => {
    const script = anyWindowScript('Electron');

    // 0 = 全部（1 は「いま画面に出ているものだけ」）
    expect(script).toContain('CGWindowListCopyWindowInfo(0, 0)');
    expect(script).toContain('"Electron"');
  });
});

describe('missingWindowMessage', () => {
  it('本当に無いなら、起動を促す', () => {
    const message = missingWindowMessage('Electron', 0);

    expect(message).toContain('起動');
    expect(message).not.toContain('デスクトップ');
  });

  it('あるのに見えていないなら、そう言う', () => {
    const message = missingWindowMessage('Electron', 1);

    expect(message).toContain('画面に出ていない');
    expect(message).toContain('デスクトップ');
    expect(message).toContain('最小化');
  });
});

/**
 * **同じ名前の窓が 2 つあると、黙って前の窓を選んでいた**（2026-09-24・実物で踏んだ）。
 *
 * 同じアプリを 2 つ開いていると、`CGWindowList` は**前にあるほう**を先に返す。
 * **前後が入れ替わるたびに、見る窓が変わる。**
 *
 * 実際に起きたこと —— 枠が一瞬で消える、映像の中でアプリが下へずれて白い帯が出る、
 * 押しても効かない。**どれも「別の窓を見ていた」で説明が付いた。**
 *
 * **試験導入先でも、同じアプリを 2 つ開いていることは普通にある**（人の指摘）。
 */
describe('同じ名前の窓が 2 つ（2026-09-24）', () => {
  it('窓を数えて返す', () => {
    expect(parseWindow('12, 345, 0, 0, 800, 600, 1')?.sameName).toBe(1);
    expect(parseWindow('12, 345, 0, 0, 800, 600, 2')?.sameName).toBe(2);
  });

  it('数が無い古い返りでも読める（1 つとして扱う）', () => {
    expect(parseWindow('12, 345, 0, 0, 800, 600')?.sameName).toBe(1);
  });

  it('数える JXA を出す', () => {
    expect(windowScript('メモ')).toContain('hit.length');
  });
});

describe('tooManyWindowsMessage', () => {
  it('どちらを見るか決められない、と言う', () => {
    const said = tooManyWindowsMessage('メモ', 2);

    expect(said).toContain('メモ');
    expect(said).toContain('2');
    // **どうすればよいかまで言う。**「決められません」だけだと人は困る。
    expect(said).toMatch(/1 つ|閉じ/);
  });
});

/**
 * **2 つ目の窓を見る**（2026-12-16・束 E）。`「設定」の窓を前に出す` で、題でその窓を選ぶ。
 * 同じアプリの窓が 2 つあっても、題を言われていれば「どれを見るか決められない」にはならない。
 */
describe('windowByTitleScript', () => {
  it('アプリ名も題もそのまま埋め込まない', () => {
    const script = windowByTitleScript('メモ', '設"定');
    expect(script).toContain('"メモ"');
    expect(script).toContain(JSON.stringify('設"定'));
    expect(script).not.toContain('"設"定"');
  });

  it('題を含む窓だけに絞り、同じ形（番号・持ち主・位置・数）で返す', () => {
    const script = windowByTitleScript('メモ', '設定');
    expect(script).toContain('kCGWindowName');
    expect(script).toContain('indexOf');
    expect(script).toContain('hit.length');
    expect(parseWindow('12, 345, 0, 0, 800, 600, 1')).toMatchObject({ id: 12, sameName: 1 });
  });
});

describe('windowTitlesScript / parseTitles', () => {
  it('いま出ている窓の題を 1 行ずつ返す', () => {
    expect(windowTitlesScript('メモ')).toContain('kCGWindowName');
    expect(parseTitles('設定\n無題\n')).toEqual(['設定', '無題']);
    expect(parseTitles('')).toEqual([]);
  });
});

describe('raiseWindowScript', () => {
  it('持ち主の番号と題で、その窓を前に出す（アプリ全体を前面に出さない）', () => {
    const script = raiseWindowScript(345, '設定');
    expect(script).toContain('345');
    expect(script).toContain(JSON.stringify('設定'));
    expect(script).toContain('AXRaise');
    expect(script).not.toContain('activate');
  });
});

describe('missingTitledWindowMessage', () => {
  it('その題の窓が無ければ、いま出ている窓の題を並べる', () => {
    const said = missingTitledWindowMessage('メモ', '設定', ['無題', '無題 2']);
    expect(said).toContain('「設定」');
    expect(said).toContain('無題 2');
  });

  it('窓が 1 つも出ていなければ、そう言う', () => {
    expect(missingTitledWindowMessage('メモ', '設定', [])).toMatch(/出ていない|無い/);
  });
});
