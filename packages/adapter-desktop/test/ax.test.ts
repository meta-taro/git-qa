import { describe, expect, it } from 'vitest';

import {
  DEPTH_CUT,
  axScript,
  fieldBoxesIn,
  textBoxesIn,
  findInElements,
  ofKind,
  withoutKind,
  missingElementMessage,
  axTreeArgs,
  parseElements,
  wasCutOff,
} from '../src/ax.js';

/**
 * 触れ方の**段 1** —— アクセシビリティ（C55）。
 *
 * 名前で触れるので、シートに「「保存」をクリックする」とそのまま書ける。
 * **段 1 が空でも諦めない。**その先は絵から文字を読む（`ocr.ts`）。
 */

describe('axScript', () => {
  it('アプリ名をそのまま埋め込まない（引用符を閉じられると別の命令になる）', () => {
    expect(axScript('ev"il')).toContain(JSON.stringify('ev"il'));
    expect(axScript('ev"il')).not.toContain('"ev"il"');
  });

  it('位置と大きさも一緒に取る（触る場所を決めるのに要る）', () => {
    const script = axScript('メモ');

    expect(script).toContain('position');
    expect(script).toContain('size');
  });
});

describe('parseElements', () => {
  const line = (...parts: (string | number)[]): string => parts.join('\t');

  it('1 行 1 要素として読む', () => {
    const stdout = [
      line('AXButton', '保存', 100, 200, 80, 30),
      line('AXStaticText', '保存しました', 10, 20, 200, 20),
    ].join('\n');

    expect(parseElements(stdout)).toEqual([
      { role: 'AXButton', name: '保存', x: 100, y: 200, width: 80, height: 30 },
      { role: 'AXStaticText', name: '保存しました', x: 10, y: 20, width: 200, height: 20 },
    ]);
  });

  it('欠けた行は捨てる（半端な値で触らない）', () => {
    expect(parseElements('AXButton\t保存\t100')).toEqual([]);
    expect(parseElements('')).toEqual([]);
  });

  it('名前の無い要素は捨てる（名前で触るための一覧なので）', () => {
    expect(parseElements(line('AXGroup', '', 0, 0, 10, 10))).toEqual([]);
  });

  /** **見えない要素は触らない。**大きさが無いものを押しても何も起きない。 */
  it('大きさの無い要素は捨てる', () => {
    expect(parseElements(line('AXButton', '保存', 10, 10, 0, 0))).toEqual([]);
  });
});

describe('findInElements', () => {
  const elements = [
    { role: 'AXGroup', name: '保存の欄', x: 0, y: 0, width: 300, height: 100 },
    { role: 'AXButton', name: '保存', x: 100, y: 200, width: 80, height: 30 },
    { role: 'AXStaticText', name: '保存しました', x: 10, y: 300, width: 200, height: 20 },
  ];

  /**
   * 真ん中と、**その大きさ**を返す。
   * 大きさは、指す矢印をその外へ置くのに要る（2026-09-08・要望シート No.1）。
   */
  it('完全に一致するものを先に選ぶ', () => {
    expect(findInElements(elements, '保存')).toEqual({ x: 140, y: 215, width: 80, height: 30 });
  });

  it('完全一致が無ければ、含むもののうち小さいほうを選ぶ', () => {
    // **大きい親を押すと、別の所が反応する。**
    expect(findInElements(elements, '保存し')).toEqual({
      x: 110,
      y: 310,
      width: 200,
      height: 20,
    });
  });

  it('見つからなければ undefined（次の段へ降りるため）', () => {
    expect(findInElements(elements, '削除')).toBeUndefined();
    expect(findInElements([], '保存')).toBeUndefined();
  });
});

/**
 * **WebView を使うアプリは、素の AppKit より 2〜3 段深い**（外部レビュー meta-taro/git-qa#11）。
 *
 * > このアプリの操作できる部品は、全部 深さ 7 にあります。
 * > 窓 → AXGroup → AXScrollArea → AXWebArea → … と潜るので、
 * > 6 は AppKit のアプリなら妥当でも、Tauri / Electron には届きません。
 *
 * 実際、**押したいものが軒並み 1 段外**だった。届いていたのは一覧だけ。
 */
describe('axScript — どこまで潜るか', () => {
  it('WebView のアプリに届く深さまで潜る', () => {
    const depth = Number(/depth > (\d+)/.exec(axScript('x'))?.[1] ?? 0);

    // 実物で測った結果、WebView のアプリは 12 まで要った（素の作りは 9 で足りる）。
    expect(depth).toBeGreaterThanOrEqual(12);
  });

  /**
   * **打ち切ったことを、読む側へ伝える。**
   *
   * > いまの「画面に見つからない要素」は、*無い*のか*届かなかった*のかを区別しません。
   * > 私はこれを「名前が違うのだろう」と読んで、しばらく別の名前を試しました。
   */
  it('打ち切ったら、そう分かる印を出す', () => {
    expect(axScript('x')).toContain(DEPTH_CUT);
  });
});

describe('parseElements — 打ち切りの印', () => {
  it('印があれば、打ち切られたと分かる', () => {
    const said = ['AXButton\t保存\t10\t20\t30\t40', DEPTH_CUT].join('\n');

    expect(wasCutOff(said)).toBe(true);
  });

  it('印が無ければ、最後まで見ている', () => {
    expect(wasCutOff('AXButton\t保存\t10\t20\t30\t40')).toBe(false);
  });

  /** **印そのものは部品ではない。**一覧に混ぜない。 */
  it('印を部品として数えない', () => {
    const said = ['AXButton\t保存\t10\t20\t30\t40', DEPTH_CUT].join('\n');

    expect(parseElements(said)).toHaveLength(1);
  });
});

/**
 * **「無い」と「届かなかった」を分けて言う**（外部レビュー meta-taro/git-qa#11）。
 *
 * > 私はこれを「名前が違うのだろう」と読んで、しばらく別の名前を試しました。
 * > 「深さ 6 まで見て見つからなかった」と出ていれば、すぐ分かりました。
 */
describe('missingElementMessage', () => {
  it('最後まで見て無かったなら、そう言う', () => {
    const said = missingElementMessage('保存', false);

    expect(said).toContain('保存');
    expect(said).not.toContain('深さ');
  });

  it('打ち切っていたら、そう言う', () => {
    const said = missingElementMessage('保存', true);

    expect(said).toContain('深さ');
    // **次に何をすればよいかまで言う。**
    expect(said).toContain('GIT_QA_AX_DEPTH');
  });

  /**
   * **実際に打ち切った深さを言う。**既定値を出すと、環境変数で下げているときに
   * **食い違った数字を人へ見せる**ことになる（2026-09-14・実物で気づいた）。
   */
  it('実際に打ち切った深さを言う', () => {
    expect(missingElementMessage('保存', true, { GIT_QA_AX_DEPTH: '3' })).toContain('深さ 3');
  });
});

/**
 * **部品 1 つずつ聞かない**（2026-09-14・実物で測った）。
 *
 * 1 つの部品につき `name` `description` `value` `position` `size` `role` を
 * 別々に聞いていた。**部品の数だけ 6 往復する。**実物（Tauri アプリ・部品 74 個）で
 * **11.6 秒**かかっていた。コメントには「4 段で 793 ms」と書いてあったが、
 * **深く潜るようにした時点で、そこは当てはまらなくなっていた。**
 *
 * 親ごとにまとめて取ると **7.1 秒**（同じ 76 個）。**往復の数が減る。**
 */
describe('axScript — まとめて取る', () => {
  it('属性を 1 つずつ聞かない', () => {
    const said = axScript('x');

    // まとめ取りの形（`uiElements.name()` など）で聞いていること。
    expect(said).toContain('uiElements.name()');
    expect(said).toContain('uiElements.position()');
  });

  /** **名前が無いものは、説明 → 値の順に見る**（テキスト欄の中身はここに入る）。 */
  it('名前が無ければ、説明と値まで見る', () => {
    const said = axScript('x');

    expect(said).toContain('uiElements.description()');
    expect(said).toContain('uiElements.value()');
  });
});

/**
 * **同じ木を、osascript を通さずに読む。**
 *
 * `axScript` は System Events（Apple Event）を通るので、部品の数だけ往復が要る。
 * まとめて取る形にしても **実測 1.7〜3.0 秒**（2026-09-15・実物 2 つ）。
 * `git-qa-input` は既に AX の C の口を直に叩いているので、**同じ道で木も読む。**
 *
 * **出す形は変えない。**役割・名前・x・y・幅・高さのタブ区切りと、打ち切りの印。
 * 形を揃えてあるので、`parseElements` / `wasCutOff` はそのまま両方に効く。
 */
describe('axTreeArgs — 道具に直接聞く', () => {
  it('プロセス番号と深さを渡す', () => {
    expect(axTreeArgs(1234, {})).toEqual(['tree', '1234', '12']);
  });

  /** **2 つの道で深さが食い違わない。**同じ環境変数を、同じように見る。 */
  it('深さの指定は osascript の道と同じものに従う', () => {
    const env = { GIT_QA_AX_DEPTH: '20' } as unknown as NodeJS.ProcessEnv;

    expect(axTreeArgs(1234, env)).toEqual(['tree', '1234', '20']);
  });

  /** プロセス番号は整数で渡す。**小数を渡すと道具側で弾かれる。** */
  it('プロセス番号を整数にする', () => {
    expect(axTreeArgs(1234.7, {})).toEqual(['tree', '1235', '12']);
  });
});

/**
 * **開いている選択肢は、窓の中に居ない**（外部レビュー meta-taro/git-qa#32・
 * 人の指摘「プルダウン選べないし、**選択するたびにアプリが前面に来て操作できない**」）。
 *
 * macOS の `<select>` は `NSMenu` で、**アプリ直下の `AXMenu`** として出る。
 * 窓（`AXWindows[0]`）だけを見ていたので見つからず、**座標で押す道へ落ちていた** ——
 * **その道は相手を前面へ出す**ので、出した拍子に選択肢が畳まれる。
 *
 * 道具（Rust）が木に `AXMenu` を入れるようになったので、**読む側は変えていない。**
 * ここで縛るのは**出す形が変わっていないこと** —— 1 行 1 件のタブ区切り。
 */
describe('parseElements — 開いている選択肢（#32）', () => {
  it('選択肢の中身も、ふつうの部品として読む', () => {
    const said = [
      'AXMenu\t選択肢\t100\t200\t180\t120',
      'AXMenuItem\t定休日\t110\t210\t160\t22',
    ].join('\n');

    expect(parseElements(said)).toEqual([
      { role: 'AXMenu', name: '選択肢', x: 100, y: 200, width: 180, height: 120 },
      { role: 'AXMenuItem', name: '定休日', x: 110, y: 210, width: 160, height: 22 },
    ]);
  });

  /** **小さいほうを選ぶ**ので、枠ではなく中身が当たる（親を押すと別の所が反応する）。 */
  it('枠と中身が両方あれば、中身を押す', () => {
    const found = findInElements(
      [
        { role: 'AXMenu', name: '定休日など', x: 100, y: 200, width: 180, height: 120 },
        { role: 'AXMenuItem', name: '定休日', x: 110, y: 210, width: 160, height: 22 },
      ],
      '定休日',
    );

    expect(found).toMatchObject({ width: 160, height: 22 });
  });
});

describe('fieldBoxesIn — 伏せる欄の枠', () => {
  /** 段 1 の見本。座標は画面のポイント。窓は (100, 50) から。倍率 2（Retina）。 */
  const WINDOW = { x: 100, y: 50 };
  const ELEMENTS = parseElements(
    [
      'AXStaticText\t氏名\t120\t100\t80\t20',
      'AXTextField\t山田 太郎\t120\t130\t400\t28',
      'AXStaticText\tメール\t120\t180\t80\t20',
      'AXTextField\tメールアドレス\t120\t210\t400\t28',
      'AXButton\t保存\t120\t260\t100\t32',
    ].join('\n'),
  );

  it('名札に当たったら、名札と、そのあとに続く入力欄の両方を、絵の画素（窓の左上が 0）で返す', () => {
    expect(fieldBoxesIn(ELEMENTS, '氏名', WINDOW, 2)).toEqual([
      { x: 40, y: 100, width: 160, height: 40 },
      { x: 40, y: 160, width: 800, height: 56 },
    ]);
  });

  it('入力欄そのものに当たったら、その枠だけ', () => {
    expect(fieldBoxesIn(ELEMENTS, 'メールアドレス', WINDOW, 2)).toEqual([
      { x: 40, y: 320, width: 800, height: 56 },
    ]);
  });

  it('画面に無ければ空（秘密は写っていない）', () => {
    expect(fieldBoxesIn(ELEMENTS, '電話番号', WINDOW, 2)).toEqual([]);
    expect(fieldBoxesIn(ELEMENTS, '', WINDOW, 2)).toEqual([]);
  });

  it('倍率 1 の画面ではポイントがそのまま画素', () => {
    expect(fieldBoxesIn(ELEMENTS, '保存', WINDOW, 1)).toEqual([
      { x: 20, y: 210, width: 100, height: 32 },
    ]);
  });

  /** システム設定の検索欄（2026-12-14 実測）：名札（虫眼鏡）が欄の中に在り、次の欄は無い。 */
  it('名札が欄の中に在れば、その欄そのものを塗る（あとに続く欄は探さない）', () => {
    const search = parseElements(
      [
        'AXTextField\t検索テキストフィールド\t110\t60\t200\t28',
        'AXButton\t検索\t113\t61\t25\t26',
        'AXTextField\t別の欄\t110\t200\t200\t28',
      ].join('\n'),
    );
    expect(fieldBoxesIn(search, '検索', WINDOW, 1)).toEqual([
      { x: 13, y: 11, width: 25, height: 26 },
      { x: 10, y: 10, width: 200, height: 28 },
    ]);
  });

  it('伏せ字の欄・複数行の欄・組み合わせの欄も入力欄と数える', () => {
    const more = parseElements(
      [
        'AXStaticText\t暗証番号\t120\t100\t80\t20',
        'AXSecureTextField\t••••\t120\t130\t400\t28',
      ].join('\n'),
    );
    expect(fieldBoxesIn(more, '暗証番号', WINDOW, 1)).toEqual([
      { x: 20, y: 50, width: 80, height: 20 },
      { x: 20, y: 80, width: 400, height: 28 },
    ]);
  });
});

/**
 * **部品の種類で絞る**（2026-12-15・`「開く」ボタンをクリックする` を mac のデスクトップでも）。
 * 段 1（AX）の role から。絵から読んだ文字（段 2）に種類は無いので、種類を書いたときは段 1 だけ。
 */
describe('ofKind — 種類で絞る', () => {
  const elements = [
    { role: 'AXStaticText', name: '開く', x: 0, y: 0, width: 100, height: 20 },
    { role: 'AXButton', name: '開く', x: 0, y: 100, width: 100, height: 40 },
    { role: 'AXLink', name: 'くわしく', x: 0, y: 200, width: 100, height: 20 },
    { role: 'AXCheckBox', name: '同意する', x: 0, y: 300, width: 100, height: 30 },
    { role: 'AXRadioButton', name: '一般', x: 0, y: 400, width: 100, height: 30 },
    { role: 'AXMenuItem', name: 'その他', x: 0, y: 500, width: 100, height: 30 },
    { role: 'AXCell', name: '山田 太郎', x: 0, y: 600, width: 300, height: 30 },
    { role: 'AXRow', name: '佐藤 花子', x: 0, y: 650, width: 300, height: 30 },
    { role: 'AXPopUpButton', name: '並べ替え', x: 0, y: 700, width: 100, height: 30 },
  ];
  const names = (kind: Parameters<typeof ofKind>[1]): string[] =>
    ofKind(elements, kind).map((el) => el.name);

  it('ボタン＝AXButton と AXPopUpButton。地の文の「開く」は入らない', () => {
    expect(names('button')).toEqual(['開く', '並べ替え']);
    expect(findInElements(ofKind(elements, 'button'), '開く')).toEqual({
      x: 50,
      y: 120,
      width: 100,
      height: 40,
    });
  });

  it('リンク・チェックボックス・タブ（AXRadioButton）・メニュー・セル（AXCell と AXRow）', () => {
    expect(names('link')).toEqual(['くわしく']);
    expect(names('checkbox')).toEqual(['同意する']);
    expect(names('tab')).toEqual(['一般']);
    expect(names('menuitem')).toEqual(['その他']);
    expect(names('cell')).toEqual(['山田 太郎', '佐藤 花子']);
  });

  it('その種類に無ければ空（当てずっぽうで押さない）', () => {
    expect(findInElements(ofKind(elements, 'checkbox'), '開く')).toBeUndefined();
  });
});

/** **この欄の中に出る**（2026-12-16・束 C）。文字を含む部品の枠を、絵の画素（窓の左上が 0）で返す。 */
describe('textBoxesIn — 文字の枠', () => {
  const WINDOW = { x: 100, y: 50 };
  const ELEMENTS = parseElements(
    [
      'AXStaticText\t氏名\t120\t100\t80\t20',
      'AXTextField\t山田 太郎\t120\t130\t400\t28',
      'AXStaticText\t必須です\t120\t160\t120\t20',
    ].join('\n'),
  );

  it('名前にその文字を含む部品の枠を返す（含む、で探す）', () => {
    expect(textBoxesIn(ELEMENTS, '太郎', WINDOW, 2)).toEqual([
      { x: 40, y: 160, width: 800, height: 56 },
    ]);
    expect(textBoxesIn(ELEMENTS, '必須', WINDOW, 2)).toEqual([
      { x: 40, y: 220, width: 240, height: 40 },
    ]);
  });

  it('無ければ空', () => {
    expect(textBoxesIn(ELEMENTS, '電話', WINDOW, 2)).toEqual([]);
    expect(textBoxesIn(ELEMENTS, '', WINDOW, 2)).toEqual([]);
  });
});

/**
 * **ボタンの字は除く**（2026-12-17・束 C）。段 1 の一覧から、その種類の部品と**その中の部品**を除く。
 * 中の部品を知るため、段 1 の行に 7 つ目の欄（先祖の role・`,` 区切り）が付く。
 */
describe('withoutKind — 種類の字を除く', () => {
  const said = [
    'AXStaticText\t保存しました\t0\t0\t100\t20\t',
    'AXButton\t保存\t0\t100\t100\t40\t',
    // Electron・ウェブの中身：ボタンの字は子の AXStaticText に在る
    'AXStaticText\t閉じる\t0\t150\t60\t20\tAXButton,AXGroup',
    'AXRadioButton\t一般\t0\t400\t100\t30\tAXTabGroup',
    'AXStaticText\t山田 太郎\t0\t600\t300\t30\tAXCell,AXTable',
  ].join('\n');
  const elements = parseElements(said);

  it('7 つ目の欄を先祖として読む（無ければ空）', () => {
    expect(elements[0]?.ancestors).toEqual([]);
    expect(elements[2]?.ancestors).toEqual(['AXButton', 'AXGroup']);
  });

  it('ボタンを除くと、ボタンそのものと、ボタンの中の字が消える', () => {
    expect(withoutKind(elements, 'button').map((el) => el.name)).toEqual([
      '保存しました',
      '一般',
      '山田 太郎',
    ]);
  });

  it('タブ・セルも先祖で見る', () => {
    expect(withoutKind(elements, 'tab').map((el) => el.name)).not.toContain('一般');
    expect(withoutKind(elements, 'cell').map((el) => el.name)).not.toContain('山田 太郎');
  });

  it('段 1 を読む文は、先祖の role を 7 つ目の欄に出す', () => {
    expect(axScript('Dictionary')).toContain('ancestors');
  });
});
