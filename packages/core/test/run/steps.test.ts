import { describe, expect, it } from 'vitest';

import {
  judgeExpectation,
  judgeWithin,
  planExpectation,
  planSteps,
  readNumber,
  settlesExpectation,
} from '../../src/run/steps.js';

/**
 * 検証シートの日本語の手順を、操作へ落とす所。
 *
 * **落とせないものは落とせないと言う。**推測で操作すると、
 * 画面の別の場所を触ったまま `AUTO_PASS` が積み上がる（Issue 004 の「判断保留」）。
 */

describe('planSteps — 手順を操作へ落とす', () => {
  it('番号付きの複数行を 1 手順ずつに割る', () => {
    const steps = planSteps('1. 保存をタップする\n2. 完了をタップする');

    expect(steps).toHaveLength(2);
    expect(steps.map((s) => s.kind)).toEqual(['action', 'action']);
  });

  it('空行と前後の空白を捨てる', () => {
    expect(planSteps('  1. 保存をタップする  \n\n')).toHaveLength(1);
  });

  it('「X をタップする」を tap に落とす', () => {
    const [step] = planSteps('1. 保存をタップする');

    expect(step).toEqual({
      kind: 'action',
      text: '保存をタップする',
      action: { kind: 'tap', target: { at: 'element', ref: '保存' } },
    });
  });

  it('鉤括弧付きの指定でも中身だけを見る', () => {
    const [step] = planSteps('「+」をタップする');

    expect(step).toMatchObject({
      action: { kind: 'tap', target: { at: 'element', ref: '+' } },
    });
  });

  /**
   * **実物の検証シートは「押す」と書く**（2026-09-07）。
   *
   * 実物の検証シート 55 行（あるデスクトップアプリのもの）を通したら、
   * 「「⚙ 管理」を押す」のような行が全部落ちた。**日本語の button は「押す」。**
   */
  it('鉤括弧付きの「押す」も tap に落とす', () => {
    const [step] = planSteps('「⚙ 管理」を押す');

    expect(step).toMatchObject({
      action: { kind: 'tap', target: { at: 'element', ref: '⚙ 管理' } },
    });
  });

  it('「押下する」も同じ', () => {
    const [step] = planSteps('「保存」を押下する');

    expect(step).toMatchObject({
      action: { kind: 'tap', target: { at: 'element', ref: '保存' } },
    });
  });

  /**
   * **鉤括弧の無い「押す」は受けない。**
   *
   * 「Win+← を押す」「Enter を押す」は**キーの話**で、画面の文字ではない。
   * 「クリック」なら鉤括弧が無くても要素だと決まるが、「押す」は決まらない。
   * **決まらないものを当てにいくと、無い要素を探して別の理由で落ちる。**
   */
  it('鉤括弧の無い「押す」は保留にする（キー操作と区別できない）', () => {
    const [step] = planSteps('3. Win+← を押す');

    expect(step).toMatchObject({ kind: 'hold' });
  });

  it('「X に「Y」と入力する」を type に落とす', () => {
    const [step] = planSteps('1. 本文に「abc」と入力する');

    expect(step).toMatchObject({
      action: { kind: 'type', text: 'abc', target: { at: 'element', ref: '本文' } },
    });
  });

  it('非 ASCII の入力は判断保留にする（端末の input text は IME を通らない）', () => {
    const [step] = planSteps('1. 本文に「あいうえお」と入力する');

    expect(step?.kind).toBe('hold');
    // 送れない文字列を理由に含める。人が読んで「自分で打てばよい」と分かる形にする。
    expect(step?.kind === 'hold' && step.reason).toContain('あいうえお');
  });

  it('操作の語彙に無い動作は判断保留にする', () => {
    const [step] = planSteps('1. メモを長押しする');

    expect(step?.kind).toBe('hold');
    expect(step?.text).toBe('メモを長押しする');
    expect(step?.kind === 'hold' && step.reason).toContain('メモを長押しする');
  });

  it('手順が空なら判断保留を 1 件返す（空の操作列にして通さない）', () => {
    const steps = planSteps('   ');

    expect(steps).toHaveLength(1);
    expect(steps[0]?.kind).toBe('hold');
  });

  it('「何も入力せずに保存をタップする」は、その文字列の要素を探す形に落ちる', () => {
    // **ここは意図した挙動。**文を読み解いて「保存」だけを取り出すような推測はしない。
    // 画面にその要素が無ければ実行時に見つからず、判断保留として人へ渡る。
    const [step] = planSteps('2. 何も入力せずに保存をタップする');

    expect(step).toMatchObject({
      action: { kind: 'tap', target: { at: 'element', ref: '何も入力せずに保存' } },
    });
  });
});

describe('planExpectation — 期待結果を、機械で見られる形に落とす', () => {
  it('鉤括弧の中身を、画面に在るかどうかの検査にする', () => {
    expect(planExpectation('「本文を入力してください」と表示され、保存されない')).toEqual({
      kind: 'contains',
      text: '本文を入力してください',
    });
  });

  it('鉤括弧が無ければ判断保留（機械では決められない）', () => {
    expect(planExpectation('ホーム画面が表示される')).toMatchObject({ kind: 'hold' });
  });

  it('鉤括弧が 2 つ以上あれば判断保留（どれを見ればよいか決められない）', () => {
    expect(planExpectation('「あ」と「い」が並ぶ')).toMatchObject({ kind: 'hold' });
  });

  it('空の期待結果は判断保留', () => {
    expect(planExpectation('  ')).toMatchObject({ kind: 'hold' });
  });
});

describe('judgeExpectation — 画面の文字と突き合わせる', () => {
  const check = { kind: 'contains', text: 'あいうえお' } as const;

  it('在れば PASS', () => {
    expect(judgeExpectation(check, 'メモ一覧 あいうえお 2 件')).toBe('PASS');
  });

  it('無ければ FAIL', () => {
    expect(judgeExpectation(check, 'メモ一覧 0 件')).toBe('FAIL');
  });
});

/**
 * **実物の検証シートは、ほぼ必ず 1 行目が「アプリを起動する」で始まる。**
 * ここが落とせないと、どのシートを持ってきても 1 件目で止まる
 * （2026-09-02 の実行記録は 5 件とも BLOCKED だった）。
 *
 * ただし**アプリ名からパッケージを当てにいかない。**「設定」がどのパッケージかは
 * 端末と地域で変わる。当てて別のアプリを起動すると、画面は動くので通ったように見える。
 * **起動先はシートに書いてあるものだけを使う。**
 */
describe('planSteps — 起動', () => {
  it('「アプリを起動する」を、シートが宣言したパッケージの launch に落とす', () => {
    const [step] = planSteps('1. アプリを起動する', { app: 'com.android.settings' });

    expect(step).toEqual({
      kind: 'action',
      text: 'アプリを起動する',
      action: { kind: 'launch', app: 'com.android.settings' },
    });
  });

  it('パッケージ名を直接書いてもよい', () => {
    expect(planSteps('「com.android.settings」を起動する')).toEqual([
      {
        kind: 'action',
        text: '「com.android.settings」を起動する',
        action: { kind: 'launch', app: 'com.android.settings' },
      },
    ]);
  });

  it('宣言が無ければ、何を書けばよいかを添えて止まる', () => {
    const [step] = planSteps('アプリを起動する');

    expect(step).toMatchObject({ kind: 'hold' });
    expect((step as { reason: string }).reason).toContain('# 対象:');
  });

  it('宣言がパッケージ名の形でなければ止まる（推測で起動しない）', () => {
    const [step] = planSteps('アプリを起動する', { app: 'example/sample-notes-app@main' });

    expect(step).toMatchObject({ kind: 'hold' });
    expect((step as { reason: string }).reason).toContain('example/sample-notes-app@main');
  });

  it('アプリ名を書かれても当てにいかない', () => {
    // 「設定」がどのパッケージかは端末と地域で変わる。**当てない。**
    const [step] = planSteps('設定を起動する', { app: 'com.android.settings' });

    expect(step).toMatchObject({ kind: 'hold', text: '設定を起動する' });
    expect((step as { reason: string }).reason).toContain('設定');
  });
});

/**
 * **ウェブのシートが 1 件目で止まった**（2026-09-06・実測）。
 *
 * `pnpm run:sheet:web` で見本のシートを走らせたら、1 行目「ページを起動する」が
 * `どのアプリを起動するか決められない: ページ。パッケージ名（例 com.example.app）で書く`
 * で判断保留になった。**Android のパッケージ名しか通していなかった。**
 *
 * C40 と同じ形。**どのシートを持ってきても 1 件目で止まる**状態だった。
 */
describe('ウェブの起動（Issue 015）', () => {
  const target = 'http://127.0.0.1:8731/page.html';

  it('「ページを起動する」で、シートが宣言した URL へ行く', () => {
    const planned = planSteps('ページを起動する', { app: target });

    expect(planned).toEqual([
      { kind: 'action', text: 'ページを起動する', action: { kind: 'launch', app: target } },
    ]);
  });

  it('「ページを開く」でも同じ', () => {
    expect(planSteps('ページを開く', { app: target })[0]).toEqual({
      kind: 'action',
      text: 'ページを開く',
      action: { kind: 'launch', app: target },
    });
  });

  it('URL がそのまま書いてあれば、そこへ行く', () => {
    expect(planSteps('https://example.com/ を開く', { app: target })[0]).toEqual({
      kind: 'action',
      text: 'https://example.com/ を開く',
      action: { kind: 'launch', app: 'https://example.com/' },
    });
  });

  /** **見出しが無いのに「ページを起動する」と書かれたら、当て推量で開かない。** */
  it('見出しに URL が無ければ、どこへ行くか決めない', () => {
    const planned = planSteps('ページを起動する');

    expect(planned[0]?.kind).toBe('hold');
    expect((planned[0] as { reason: string }).reason).toMatch(/# 対象:/);
  });

  it('アプリの言い方は今までどおり（Android を壊さない）', () => {
    expect(planSteps('アプリを起動する', { app: 'com.example.app' })[0]).toEqual({
      kind: 'action',
      text: 'アプリを起動する',
      action: { kind: 'launch', app: 'com.example.app' },
    });
  });
});

/**
 * **文字を送れる範囲は、相手によって違う**（Issue 015）。
 *
 * Android の `input text` は IME を通らないので ASCII しか送れない。
 * ブラウザはそのまま入る。**Android の事情を、すべての相手に押し付けない。**
 *
 * 2026-09-06、ウェブの見本シートに「「お名前」に「テスト太郎」と入力する」と書いたら、
 * `端末の入力は IME を通らないので送れない` で止まった。**ブラウザなら送れる。**
 */
describe('文字を送れる範囲（Issue 015）', () => {
  it('既定は今までどおり、ASCII だけ（Android を壊さない）', () => {
    const [step] = planSteps('「お名前」に「テスト太郎」と入力する');

    expect(step?.kind).toBe('hold');
    expect((step as { reason: string }).reason).toMatch(/IME/);
  });

  it('そのまま入る相手なら、日本語も送る', () => {
    const [step] = planSteps('「お名前」に「テスト太郎」と入力する', { textInput: 'any' });

    expect(step).toEqual({
      kind: 'action',
      text: '「お名前」に「テスト太郎」と入力する',
      action: {
        kind: 'type',
        text: 'テスト太郎',
        target: { at: 'element', ref: 'お名前' },
      },
    });
  });
});

/**
 * **行き先の書き方も、相手によって違う**（Issue 016 / C55）。
 *
 * Android はパッケージ名、ウェブは URL、**デスクトップはアプリ名そのもの**。
 * 2026-09-06、`# 対象: warifu` のシートが
 * `シートの見出し「# 対象:」が、パッケージ名でも URL でもない: warifu` で止まった。
 *
 * **表示名を通さない**という決めごと（C40）は Android の話。
 * どのパッケージかが端末と地域で変わるのが理由で、**デスクトップにその問題は無い。**
 */
describe('行き先の書き方（Issue 016）', () => {
  it('既定は今までどおり、パッケージ名か URL（Android / ウェブを壊さない）', () => {
    const [step] = planSteps('アプリを起動する', { app: 'warifu' });

    expect(step?.kind).toBe('hold');
    expect((step as { reason: string }).reason).toMatch(/パッケージ名/);
  });

  it('名前で指す相手なら、そのまま通す', () => {
    const [step] = planSteps('アプリを起動する', { app: 'warifu', appId: 'name' });

    expect(step).toEqual({
      kind: 'action',
      text: 'アプリを起動する',
      action: { kind: 'launch', app: 'warifu' },
    });
  });
});

/**
 * **並べ替えは、実物の画面でよく出る**（Issue 015 の試験運用で人が挙げた）。
 *
 * DnD ができるかを問われた。
 *
 * なぞる（swipe）とは別物。**なぞりはスクロール、ドラッグは物を移す。**
 * 同じ命令にまとめると、どちらのつもりで書いたのかが読めなくなる。
 */
describe('ドラッグ（Issue 015）', () => {
  it('「A」を「B」へドラッグする', () => {
    const [step] = planSteps('「見出し」を「本文」へドラッグする');

    expect(step).toEqual({
      kind: 'action',
      text: '「見出し」を「本文」へドラッグする',
      action: {
        kind: 'drag',
        from: { at: 'element', ref: '見出し' },
        to: { at: 'element', ref: '本文' },
      },
    });
  });

  it('「A」を「B」にドラッグする（「に」でも同じ）', () => {
    expect(planSteps('「A」を「B」にドラッグする')[0]?.kind).toBe('action');
  });

  it('「A」を「B」へドラッグ＆ドロップする', () => {
    expect(planSteps('「A」を「B」へドラッグ＆ドロップする')[0]?.kind).toBe('action');
  });
});

/**
 * **部品の中の座標をなぞる**（2026-12-17・12 月の改善案 D）。
 *
 * 絵を描くキャンバス・署名欄・地図のように、押す所に名前が無い相手を、
 * **名前のある部品の左上からの座標**で指す。画面全体の座標ではないので、窓の位置や大きさが変わっても通る。
 * 押したまま動かして離す（線を引く）ので、Action は `drag`。
 */
describe('部品の中をなぞる（12 月の改善案 D）', () => {
  it('「キャンバス」の中を (10,10) から (200,120) へなぞる', () => {
    const [step] = planSteps('「キャンバス」の中を (10,10) から (200,120) へなぞる');

    expect(step).toEqual({
      kind: 'action',
      text: '「キャンバス」の中を (10,10) から (200,120) へなぞる',
      action: {
        kind: 'drag',
        from: { at: 'within', ref: 'キャンバス', x: 10, y: 10 },
        to: { at: 'within', ref: 'キャンバス', x: 200, y: 120 },
      },
    });
  });

  it('全角の括弧・読点・空白でも同じ', () => {
    const [step] = planSteps('「署名欄」の中を（ 0 、 40 ）から（ 300 、 40 ）になぞる');

    expect(step?.kind).toBe('action');
    expect(
      step?.kind === 'action' && step.action.kind === 'drag' ? step.action.from : undefined,
    ).toEqual({
      at: 'within',
      ref: '署名欄',
      x: 0,
      y: 40,
    });
  });

  it('座標が無いなぞりは、書き方を教えて人へ回す', () => {
    const [step] = planSteps('「キャンバス」の中をなぞる');

    expect(step?.kind).toBe('hold');
    expect(step?.kind === 'hold' ? step.reason : '').toContain('(10,10) から (200,120) へなぞる');
  });
});

/**
 * **文字を送る口を持たない相手**（2026-09-12・Windows のデスクトップ検証）。
 *
 * Windows 版はまだ文字を送れない（UI Automation の `Invoke` しか実装していない）。
 * `ascii-only` と名乗らせると、**送れないものを送ろうとして実行時に落ちる。**
 * **planning の段で「人が入力する」に倒す**ほうが、証跡として正しい。
 */
describe('planType — 文字を送れない相手', () => {
  it('送れないなら、人に回す', () => {
    const planned = planSteps('1. 検索欄に「dbboard」と入力する', { textInput: 'none' });

    expect(planned[0]?.kind).toBe('hold');
    expect(planned[0]?.kind === 'hold' && planned[0].reason).toContain('人');
  });

  /** 送れる相手は、今までどおり。 */
  it('送れる相手は、今までどおり打つ', () => {
    const planned = planSteps('1. 検索欄に「dbboard」と入力する', { textInput: 'any' });

    expect(planned[0]?.kind).toBe('action');
  });
});

/**
 * **キーの手順**（外部レビュー meta-taro/git-qa#6）。
 *
 * > キーを押す操作が無いので、キーボードの手順は必ず判断保留になる
 *
 * 鉤括弧＝画面の要素、という決まりは崩さない。**「キー」の 1 語で決める。**
 *
 * > 同じクエリがキーボードでは通り、ボタンでは通らないなら、不具合はボタンの配線にある。
 * > No.5 は飾りではなく、どちらが壊れているかを分ける 1 行。
 */
describe('planSteps — キーを押す', () => {
  it('「キーを押す」はキーとして読む', () => {
    const [planned] = planSteps('1. Enter キーを押す', { keyInput: true });

    expect(planned?.kind).toBe('action');
    expect(planned?.kind === 'action' && planned.action).toEqual({ kind: 'key', key: 'Enter' });
  });

  it('修飾キーつきも読む', () => {
    const [planned] = planSteps('1. Ctrl+Enter キーを押す', { keyInput: true });

    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'key',
      key: 'Ctrl+Enter',
    });
  });

  /**
   * **キーの名前を鉤括弧で囲んでも、キーとして読む**（meta-taro/git-qa#42）。
   *
   * Windows の報告者は `「Enter」キーを押す` と書いて止まっていた。**「キー」の 1 語で決める**
   * 決まりは変わらない —— 括弧の有無で、書いた人の意図は変わらない。
   */
  it('「Enter」キーを押す も、キーとして読む', () => {
    for (const [line, key] of [
      ['1. 「Enter」キーを押す', 'Enter'],
      ['1. 「Shift+Tab」キーを押す', 'Shift+Tab'],
      ['1. 「Esc」 キーを押す', 'Esc'],
    ] as const) {
      const [planned] = planSteps(line, { keyInput: true });
      expect(planned?.kind === 'action' && planned.action).toEqual({ kind: 'key', key });
    }
  });

  /** **鉤括弧は今までどおり画面の要素。**キーに取られない。 */
  it('鉤括弧は画面の要素のまま', () => {
    const [planned] = planSteps('1. 「保存」を押す', { keyInput: true });

    expect(planned?.kind === 'action' && planned.action.kind).toBe('tap');
  });

  /**
   * **送れない相手には回さない**（C20）。
   * Windows のデスクトップはまだキーを送れない。**FAIL ではなく判断保留。**
   */
  it('キーを送れない相手なら、人に回す', () => {
    const [planned] = planSteps('1. Enter キーを押す', { keyInput: false });

    expect(planned?.kind).toBe('hold');
    expect(planned?.kind === 'hold' && planned.reason).toContain('キー');
  });

  /**
   * **書き方が分からないまま止まらせない。**
   * 括弧なしの「Enter を押す」は、いまも決められない。
   * **決められないと言うだけでなく、どう書けばよいかを言う。**
   */
  it('括弧なしで押すと、書き方を教える', () => {
    const [planned] = planSteps('1. Enter を押す', { keyInput: true });

    expect(planned?.kind).toBe('hold');
    expect(planned?.kind === 'hold' && planned.reason).toContain('キーを押す');
  });
});

/**
 * **述語を見ずに、文字探しへ落としていた**（外部レビュー meta-taro/git-qa#27）。
 *
 * > 「押せない」「状態になっている」のように、**画面の文字ではないもの**を
 * > 指して鉤括弧を使う書き方が普通にあります。そこを区別していないため、
 * > **判定として成立しない行が、機械で判定できる行として通ってしまいます。**
 *
 * 実測（報告のとおり再現した）:
 *
 * ```text
 * contains("選択できない")  <= 今日から 2 日後までが「選択できない」状態になっている
 * contains("定休日")       <= 「定休日」の日は押せない
 * ```
 *
 * - 前者は**実装が正しくても必ず落ちる**（画面にその文字は出ない）
 * - 後者は**押せることを一度も確かめずに、「押せない」行へ合格が付く**
 *
 * **鉤括弧の後ろに何が続くか**を見る。**文末ではない** ——
 * 「「…」と表示され、保存されない」のように、
 * **画面の文字を指したうえで別のことも言う**書き方が普通にあるため。
 */
describe('planExpectation — 鉤括弧の後ろの言い方を見る（#27）', () => {
  it('「…と表示される」は、文字探しにする', () => {
    expect(planExpectation('「保存しました」と表示される')).toMatchObject({
      kind: 'contains',
      text: '保存しました',
    });
  });

  it('「…が表示されている」も、文字探しにする', () => {
    expect(planExpectation('「定休日」が表示されている')).toMatchObject({ kind: 'contains' });
  });

  /** **画面に出る文字ではない。**実装が正しくても必ず落ちる判定を作らない。 */
  it('「…」状態になっている は、人へ渡す', () => {
    expect(planExpectation('今日から 2 日後までが「選択できない」状態になっている')).toMatchObject({
      kind: 'hold',
    });
  });

  /** **押せることを確かめていないのに、合格が付いていた。** */
  it('「…」は押せない は、人へ渡す', () => {
    expect(planExpectation('「定休日」の日は押せない')).toMatchObject({ kind: 'hold' });
  });

  /**
   * **「…と表示されない」は、C123 で「無いこと」の確認になった。**
   * 以前は「在るか」しか見られず人へ渡していたが、待ち時間いっぱい見て現れなければ PASS にする。
   */
  it('「…と表示されない」は、無いことの確認（C123）', () => {
    expect(planExpectation('「エラー」と表示されない')).toMatchObject({
      kind: 'absent',
      text: 'エラー',
    });
  });

  /**
   * **続きがあっても、画面の文字を指していれば落とす。**
   * 「と表示され、保存されない」は、前半が画面の文字の話。
   */
  it('画面の文字を指したうえで別のことも言う文は、今までどおり', () => {
    expect(planExpectation('「本文を入力してください」と表示され、保存されない')).toMatchObject({
      kind: 'contains',
      text: '本文を入力してください',
    });
  });

  /**
   * **但し書きが誘導になっていた**（#27 のいちばん効いている指摘）。
   *
   * > **但し書きに従うほど、判定が間違った方向に確定します。**
   *
   * 「画面で探す文字列が無い」と読んだ人は**鉤括弧を足す。**実際それで通る ——
   * **hold（正直に放棄した状態）から、言っていることの逆を判定する状態へ移る。**
   */
  it('人を間違いへ案内しない（鉤括弧を足せば通る、と読ませない）', () => {
    const zero = planExpectation('配送日カレンダーが表示されない');
    const wrongShape = planExpectation('「定休日」の日は押せない');

    for (const plan of [zero, wrongShape]) {
      expect(plan.kind).toBe('hold');
      // 「鉤括弧を足せ」と読める言い方をしない。
      expect(plan.kind === 'hold' ? plan.reason : '').toContain('画面に出る文字');
    }
    /**
     * **2026-09-24 に、言い分が変わった。**
     *
     * 前は「押せる・選べるは判定できない」と言っていた。
     * **いまは人が読む文を書けるので、`「日本語」が選択できる` は通る。**
     * **通らないのは打ち消しだけ** —— `押せない` が文字探しに化けると、
     * **押せることを確かめずに合格が付く。**
     *
     * **だから、その場で言うのは「打ち消し」のほう。**
     */
    expect(wrongShape.kind === 'hold' ? wrongShape.reason : '').toContain('打ち消し');
  });
});

/**
 * **`行き先` が、手順を落とす側へ届いていなかった**（外部レビュー meta-taro/git-qa#37）。
 *
 * > 行き先は正しく解決されるのに、1 件目の「ページを開く」で止まります
 *
 * `#22` で `行き先` を入れたとき、**起動する側にだけ通して、手順を落とす側へ通し忘れた。**
 * 証跡には `destination` が正しく残るのに、**手順だけが「開く先が決められない」**と言う ——
 * **書いた人からは、何が効いていないのか分からない。**
 */
describe('止まった理由に、何を見たかを出す（#37）', () => {
  const reasonFor = (app: string): string => {
    const [step] = planSteps('ページを開く', { app, appId: 'package-or-url' });
    return step?.kind === 'hold' ? step.reason : '';
  };

  it('見た値をそのまま出す（書いた人が、自分の書いたものを探せる）', () => {
    expect(reasonFor('owner/repo@develop')).toContain('owner/repo@develop');
  });

  /**
   * **`行き先` を書いた人に、自分の書いたものが視界に入るようにする。**
   * いまの文は `対象` しか出していないので、**書いたものが効いていないのか、
   * 書き方が違うのかが切り分けられない**（報告者の言葉）。
   */
  it('どの見出しを見たかが読める', () => {
    expect(reasonFor('owner/repo@develop')).toMatch(/行き先/);
  });
});

/**
 * **人が読んで分かる期待結果を書けるようにする**（2026-09-24・人の指示）。
 *
 * 「日本語」と表示される、だけでは**どこに出るのかが無い。**
 * **プルダウンが開閉し、2 番目に「日本語」が選択できる**のように、人が読んで分かる形にする
 * （同じ指摘が 4、5 回繰り返されていた）。
 *
 * **鉤括弧の中を機械が見て、前後の文はそのまま人に見せる。**
 * **「どこに」「どうなったか」「何ができるか」は、機械には渡らないが人には渡る。**
 *
 * **否定は今までどおり弾く**（#27）。「「定休日」の日は押せない」が
 * **文字探しに化ける**と、**言っていることの逆**を判定する。
 */
describe('期待結果に、人が読む文を書ける（2026-09-24）', () => {
  const textOf = (said: string): string | undefined => {
    const plan = planExpectation(said);
    return plan.kind === 'contains' ? plan.text : undefined;
  };

  it('人の文のまま書ける。機械は鉤括弧の中だけを見る', () => {
    expect(textOf('プルダウンが開閉し、2 番目に「日本語」が選択できる')).toBe('日本語');
  });

  it('今までの書き方も、そのまま通る', () => {
    expect(textOf('「保存しました」と表示される')).toBe('保存しました');
  });

  it('鉤括弧の前だけに文があってもよい', () => {
    expect(textOf('画面の左上に「接続」と表示される')).toBe('接続');
  });

  /** **否定は弾く。**言っていることの逆を判定させない（#27）。 */
  it('否定は今までどおり弾く', () => {
    expect(textOf('「保存しました」と表示されない')).toBeUndefined();
    expect(textOf('「定休日」の日は押せない')).toBeUndefined();
    expect(textOf('「送信」が押せません')).toBeUndefined();
  });

  it('鉤括弧が 2 つ以上・0 個は、今までどおり人へ渡す', () => {
    expect(textOf('「あ」と「い」が表示される')).toBeUndefined();
    expect(textOf('うまくいく')).toBeUndefined();
  });
});

/**
 * **種類つきで押す**（meta-taro/git-qa#42 の改善案）。
 *
 * > 案: 種類を指定して書けるようにする。例: `「開く」ボタンをクリックする`。
 *
 * 確認欄で**窓とボタンが両方「開く」**だった。名前だけでは、押したい方を言い切れない。
 */
describe('planSteps — 種類つきで押す', () => {
  it('「開く」ボタンをクリックする は、種類つきの要素として読む', () => {
    const [planned] = planSteps('1. 「開く」ボタンをクリックする', { elementKinds: true });

    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'tap',
      target: { at: 'element', ref: '開く', kind: 'button' },
    });
  });

  it('リンク・メニュー・タブ・チェックボックス・セルも読む。「押す」でも同じ', () => {
    for (const [line, kind] of [
      ['1. 「詳細」リンクをクリックする', 'link'],
      ['1. 「保存」メニューをクリックする', 'menuitem'],
      ['1. 「設定」タブをクリックする', 'tab'],
      ['1. 「同意する」チェックボックスをクリックする', 'checkbox'],
      ['1. 「2026/09/03」セルをクリックする', 'cell'],
      ['1. 「開く」ボタンを押す', 'button'],
    ] as const) {
      const [planned] = planSteps(line, { elementKinds: true });
      expect(
        planned?.kind === 'action' && planned.action.kind === 'tap' && planned.action.target,
      ).toMatchObject({ kind });
    }
  });

  /**
   * **種類で絞れない相手には回さない。**種類を黙って捨てて名前だけで押すと、
   * シートが「ボタン」と言っているのに窓を押しかねない。**書き方を案内して人へ回す。**
   */
  it('種類で絞れない相手なら、書き方を添えて人に回す', () => {
    const [planned] = planSteps('1. 「開く」ボタンをクリックする', { elementKinds: false });

    expect(planned?.kind).toBe('hold');
    expect(planned?.kind === 'hold' && planned.reason).toContain('「開く」をクリックする');
  });

  /** 種類の語が付いていなければ、今までどおり。 */
  it('種類の語が無ければ、今までどおり名前だけで探す', () => {
    const [planned] = planSteps('1. 「開く」をクリックする', { elementKinds: true });

    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'tap',
      target: { at: 'element', ref: '開く' },
    });
  });
});

/**
 * **ダブルクリック**（meta-taro/git-qa#42 の改善案）。表のセルは、ダブルクリックで編集に入るものが多い。
 * **送れる相手だけ**が名乗る（`doubleClick`）。送れない相手では、書き方を添えて人へ回す。
 */
describe('planSteps — ダブルクリック', () => {
  it('「X」をダブルクリックする は、ダブルクリックとして読む', () => {
    const [planned] = planSteps('1. 「2026/09/03」をダブルクリックする', { doubleClick: true });

    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'doubleTap',
      target: { at: 'element', ref: '2026/09/03' },
    });
  });

  it('種類つきでも読む（「X」セルをダブルクリックする）', () => {
    const [planned] = planSteps('1. 「2026/09/03」セルをダブルクリックする', {
      doubleClick: true,
      elementKinds: true,
    });

    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'doubleTap',
      target: { at: 'element', ref: '2026/09/03', kind: 'cell' },
    });
  });

  it('送れない相手なら、人に回す', () => {
    const [planned] = planSteps('1. 「2026/09/03」をダブルクリックする', { doubleClick: false });

    expect(planned?.kind).toBe('hold');
    expect(planned?.kind === 'hold' && planned.reason).toContain('ダブルクリック');
  });
});

describe('planSteps — 見えるまで送る', () => {
  it('「X」が見えるまで送る は、下へ探す', () => {
    expect(planSteps('1. 「開発中の掲載先を入れる」が見えるまで送る')).toEqual([
      {
        kind: 'seek',
        text: '「開発中の掲載先を入れる」が見えるまで送る',
        target: '開発中の掲載先を入れる',
        direction: 'down',
      },
    ]);
  });

  it('上へ・スクロールする とも書ける', () => {
    expect(planSteps('「先頭」が見えるまで上へ送る')[0]).toMatchObject({
      kind: 'seek',
      target: '先頭',
      direction: 'up',
    });
    expect(planSteps('「末尾」が見えるまで下にスクロールする')[0]).toMatchObject({
      kind: 'seek',
      target: '末尾',
      direction: 'down',
    });
    expect(planSteps('「末尾」が表示されるまでスクロールする')[0]).toMatchObject({
      kind: 'seek',
      target: '末尾',
    });
  });

  it('鉤括弧が無ければ、送らずに書き方を言う', () => {
    const [step] = planSteps('末尾が見えるまで送る');
    expect(step?.kind).toBe('hold');
    expect(step?.kind === 'hold' ? step.reason : '').toMatch(/「末尾」が見えるまで送る/);
  });
});

/**
 * **シートに書けない値を外から入れる**（C113・2026-11-06・iPhone の席の報告）。
 *
 * ライセンスキーは検証シートに書けない（§14・commit されるため）。それだと、その欄を打つ行は
 * 自動では流せず（16 行中 8 行が BLOCKED）、**秘密を扱う画面がすべて人の手に残る。**
 * 手順には `$NAME` と書き、値は宿主が渡す取り口から引く。**足跡・理由に値は出さない。**
 */
describe('planType — 値を外から入れる（C113）', () => {
  const values = (name: string): string | undefined =>
    name === 'LICENSE_KEY' ? 'ABCD-1234' : undefined;

  it('$NAME は外の値で打ち、足跡には $NAME のまま残す', () => {
    const [step] = planSteps('1. 「ライセンスキー」に「$LICENSE_KEY」と入力する', { values });

    expect(step).toEqual({
      kind: 'action',
      text: '「ライセンスキー」に「$LICENSE_KEY」と入力する',
      action: {
        kind: 'type',
        text: 'ABCD-1234',
        target: { at: 'element', ref: 'ライセンスキー' },
      },
      secret: true,
    });
  });

  it('焦点の欄へ打つ形でも同じ', () => {
    const [step] = planSteps('「$LICENSE_KEY」と入力する', { values });

    expect(step?.kind).toBe('action');
    expect(step?.kind === 'action' ? step.action : undefined).toEqual({
      kind: 'type',
      text: 'ABCD-1234',
    });
    expect(step?.text).toBe('「$LICENSE_KEY」と入力する');
  });

  it('渡されていなければ保留。理由には名前だけが出る', () => {
    const [step] = planSteps('「ライセンスキー」に「$OTHER_KEY」と入力する', { values });

    expect(step?.kind).toBe('hold');
    expect(step?.kind === 'hold' ? step.reason : '').toMatch(/\$OTHER_KEY/);
    expect(step?.kind === 'hold' ? step.reason : '').toMatch(/人が入力/);
  });

  it('外から渡す口の無い入口では保留（黙って $NAME を打たない）', () => {
    const [step] = planSteps('「ライセンスキー」に「$LICENSE_KEY」と入力する');

    expect(step?.kind).toBe('hold');
    expect(step?.kind === 'hold' ? step.reason : '').toMatch(/口/);
  });

  it('ASCII しか送れない相手に送れない値なら保留。値は書かない', () => {
    const [step] = planSteps('「お名前」に「$NAME_JA」と入力する', {
      values: () => 'テスト太郎',
    });

    expect(step?.kind).toBe('hold');
    const reason = step?.kind === 'hold' ? step.reason : '';
    expect(reason).toMatch(/\$NAME_JA/);
    expect(reason).not.toContain('テスト太郎');
  });

  it('大文字で始まらないものは、ただの文字', () => {
    const [step] = planSteps('「金額」に「$5」と入力する', { values, textInput: 'any' });

    expect(step).toEqual({
      kind: 'action',
      text: '「金額」に「$5」と入力する',
      action: { kind: 'type', text: '$5', target: { at: 'element', ref: '金額' } },
    });
  });
});

/**
 * **「無い」ことを、待ち切ってから言う**（2026-11-27・C123）。
 *
 * ヘッダーや ≡ メニューが**出ていないのが正しい**ページがある。
 * 今までは打ち消しをすべて判断保留にしていたが（C64）、**確かめる口を増やす**方向で、
 * `「X」が表示されない` だけは「待つ長さいっぱい読んで一度も出なければ通す」検査にする。
 * `押せない` `できない` は今までどおり人が見る。
 */
describe('planExpectation — 「無い」こと（C123）', () => {
  it('「X」が表示されない は、無いことの検査', () => {
    expect(planExpectation('「ヘッダー」が表示されない')).toEqual({
      kind: 'absent',
      text: 'ヘッダー',
    });
    expect(planExpectation('「≡」は表示されない')).toEqual({ kind: 'absent', text: '≡' });
    expect(planExpectation('「メニュー」が出ない')).toEqual({ kind: 'absent', text: 'メニュー' });
    expect(planExpectation('「下書き」が表示されていない')).toEqual({
      kind: 'absent',
      text: '下書き',
    });
    expect(planExpectation('「下書き」が表示されなくなる')).toEqual({
      kind: 'absent',
      text: '下書き',
    });
  });

  /** **言っていることの逆を判定しない**（C64）。文字の有無で言い切れないものは人が見る。 */
  it('押せない・できない は今までどおり判断保留', () => {
    expect(planExpectation('「定休日」の日は押せない')).toMatchObject({ kind: 'hold' });
    expect(planExpectation('「送信」ができない')).toMatchObject({ kind: 'hold' });
  });

  it('「X」と表示され、保存されない は今までどおり「在る」の検査', () => {
    expect(planExpectation('「本文を入力してください」と表示され、保存されない')).toEqual({
      kind: 'contains',
      text: '本文を入力してください',
    });
  });
});

/**
 * **画面に出ない head の中身**（2026-11-27・C123）。
 *
 * `<meta name="robots" content="noindex">` が付いているかは、画面の文字では見えない。
 * **HTML（ブラウザが持つ DOM を文字にしたもの）に在るか**を見る口を足す。ウェブだけ。
 */
describe('planExpectation — HTML の中身（C123）', () => {
  it('HTML に「…」が含まれる は、HTML を見る検査', () => {
    expect(planExpectation('HTML に「<meta name="robots" content="noindex">」が含まれる')).toEqual({
      kind: 'contains',
      text: '<meta name="robots" content="noindex">',
      source: 'html',
    });
    expect(planExpectation('ページの HTML に「og:title」が在る')).toEqual({
      kind: 'contains',
      text: 'og:title',
      source: 'html',
    });
  });

  it('HTML に「…」が含まれない は、HTML に無いことの検査', () => {
    expect(planExpectation('HTML に「noindex」が含まれない')).toEqual({
      kind: 'absent',
      text: 'noindex',
      source: 'html',
    });
    expect(planExpectation('HTML に「noindex」が入っていない')).toEqual({
      kind: 'absent',
      text: 'noindex',
      source: 'html',
    });
  });

  /** 「HTML」と書いていなければ、今までどおり画面の文字。 */
  it('HTML と書いていなければ画面の文字を見る', () => {
    expect(planExpectation('「noindex」と表示される')).toEqual({
      kind: 'contains',
      text: 'noindex',
    });
  });
});

describe('judgeExpectation — 無いこと', () => {
  const check = { kind: 'absent', text: 'ヘッダー' } as const;

  it('無ければ PASS', () => {
    expect(judgeExpectation(check, '本文だけ')).toBe('PASS');
  });

  it('在れば FAIL', () => {
    expect(judgeExpectation(check, 'ヘッダー 本文')).toBe('FAIL');
  });
});

/**
 * **押す前から在る文字でも、「新しく出た」なら確かめられる**（2026-12-14・12 月の改善案の束 C）。
 *
 * いままでは、押す前の画面に同じ文字が在ると BLOCKED で止めるだけで、
 * 「一覧に 1 行増えた」のように**同じ文字が増える**ことを書く言い方が無かった。
 */
describe('planExpectation — 「X」が新しく出る（増える）', () => {
  it('「X」が新しく出る／新しく表示される／増える は、数が増えたかの検査', () => {
    expect(planExpectation('「未読」が新しく出る')).toEqual({ kind: 'more', text: '未読' });
    expect(planExpectation('一覧に「テスト用」が新しく表示される')).toEqual({
      kind: 'more',
      text: 'テスト用',
    });
    expect(planExpectation('「山田」が新たに出る')).toEqual({ kind: 'more', text: '山田' });
    expect(planExpectation('「下書き」が増える')).toEqual({ kind: 'more', text: '下書き' });
  });

  it('打ち消しが付けば今までどおり人が見る', () => {
    expect(planExpectation('「未読」が新しく出ない')).toMatchObject({ kind: 'hold' });
  });
});

describe('judgeExpectation — 新しく出る', () => {
  const check = { kind: 'more', text: '未読' } as const;

  it('押す前より数が増えていれば PASS', () => {
    expect(judgeExpectation(check, '未読 未読 既読', '未読 既読')).toBe('PASS');
  });

  it('同じ数なら FAIL（押す前から在っただけ）', () => {
    expect(judgeExpectation(check, '未読 既読', '未読 既読')).toBe('FAIL');
  });

  it('押す前に無く、押したあとに在れば PASS', () => {
    expect(judgeExpectation(check, '未読', '既読')).toBe('PASS');
  });

  it('出た瞬間に決まる（PASS で読み直しを止める）', () => {
    expect(settlesExpectation(check, 'PASS')).toBe(true);
    expect(settlesExpectation(check, 'FAIL')).toBe(false);
  });
});

/**
 * **数で比べる**（2026-12-14・束 C）。`「N 件」の N が 3 以上`。
 * 鉤括弧の中の N が数の置き場。画面の文字からその形を探し、N を比べる。
 */
describe('planExpectation — 数で比べる', () => {
  it('「N 件」の N が 3 以上 は、数の検査', () => {
    expect(planExpectation('「N 件」の N が 3 以上')).toEqual({
      kind: 'number',
      text: 'N 件',
      op: '>=',
      value: 3,
    });
    expect(planExpectation('「残り N 人」の N は 0 と等しい')).toEqual({
      kind: 'number',
      text: '残り N 人',
      op: '==',
      value: 0,
    });
    expect(planExpectation('「N件」の N が 10 未満')).toMatchObject({ op: '<', value: 10 });
    expect(planExpectation('「N 件」の N が 2 以下')).toMatchObject({ op: '<=', value: 2 });
    expect(planExpectation('「N 件」の N が 5 より多い')).toMatchObject({ op: '>', value: 5 });
  });

  it('N が無い・2 つある鉤括弧は数の検査にしない', () => {
    expect(planExpectation('「件」の N が 3 以上')).toMatchObject({ kind: 'hold' });
    expect(planExpectation('「N 件中 N 件」の N が 3 以上')).toMatchObject({ kind: 'hold' });
  });
});

describe('judgeExpectation — 数で比べる', () => {
  const check = { kind: 'number', text: 'N 件', op: '>=', value: 3 } as const;

  it('その形の数を画面から読んで比べる（桁区切りも読む）', () => {
    expect(judgeExpectation(check, '検索結果 12 件')).toBe('PASS');
    expect(judgeExpectation(check, '検索結果 1,204 件')).toBe('PASS');
    expect(judgeExpectation(check, '検索結果 2 件')).toBe('FAIL');
  });

  it('その形が無ければ FAIL（まだ出ていないかもしれないので読み直す）', () => {
    expect(judgeExpectation(check, '読み込み中')).toBe('FAIL');
    expect(settlesExpectation(check, 'FAIL')).toBe(false);
    expect(settlesExpectation(check, 'PASS')).toBe(true);
  });

  it('読んだ数を取り出せる（証跡の注記に書く）', () => {
    expect(readNumber(check, '検索結果 1,204 件')).toBe(1204);
    expect(readNumber(check, '読み込み中')).toBeUndefined();
  });
});

/**
 * **頭の文字で押す先を絞る**（2026-12-14・束 C）。同じ語がボタンと行の両方に在る・
 * 名前の後ろが毎回変わる（日付・番号）ときに、`「テスト用」で始まる行をタップする` と書ける。
 * 探すのは相手（部品の名前の中から）。画面の文字の行で決めると、ウェブで 1 行に並んだ
 * ボタンを 1 つの名前と取り違えた（実測）。
 */
describe('planSteps — 「X」で始まる…を押す', () => {
  it('頭の文字を、頭で探す印つきの押す先にする', () => {
    expect(planSteps('1. 「テスト用」で始まる行をタップする')).toEqual([
      {
        kind: 'action',
        text: '「テスト用」で始まる行をタップする',
        action: { kind: 'tap', target: { at: 'element', ref: 'テスト用', match: 'prefix' } },
      },
    ]);
    expect(planSteps('「山田」で始まるものを押す')[0]).toMatchObject({
      action: { target: { ref: '山田', match: 'prefix' } },
    });
  });

  it('種類の語は、名乗る相手でだけ効く（#42 と同じ）', () => {
    expect(planSteps('「保存」で始まるボタンを押す', { elementKinds: true })[0]).toMatchObject({
      action: {
        kind: 'tap',
        target: { at: 'element', ref: '保存', match: 'prefix', kind: 'button' },
      },
    });
    expect(planSteps('「保存」で始まるボタンを押す')[0]).toMatchObject({ kind: 'hold' });
  });
});

/**
 * **位置を偽る**（2026-12-14・12 月の改善案）。地図のサービスを、別の街に居るつもりで確かめる。
 * 偽れるのは Chrome 系のウェブだけなので、名乗らない相手では人へ回す。
 */
describe('planSteps — 位置を偽る', () => {
  it('位置を「緯度,経度」にする は、偽る位置として読む', () => {
    const [planned] = planSteps('1. 位置を「35.68,139.76」にする', { geolocation: true });
    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'geolocation',
      at: { lat: 35.68, lng: 139.76 },
    });
    expect(planSteps('現在地を「-33.87、151.21」にする', { geolocation: true })[0]).toMatchObject({
      action: { kind: 'geolocation', at: { lat: -33.87, lng: 151.21 } },
    });
  });

  it('位置を「測れない」にする は、座標なし', () => {
    const [planned] = planSteps('位置を「測れない」にする', { geolocation: true });
    expect(planned?.kind === 'action' && planned.action).toEqual({ kind: 'geolocation' });
  });

  it('読めない位置・範囲の外は人に回す', () => {
    const [named] = planSteps('位置を「東京」にする', { geolocation: true });
    expect(named?.kind === 'hold' && named.reason).toContain('緯度,経度');
    const [outside] = planSteps('位置を「95,10」にする', { geolocation: true });
    expect(outside?.kind === 'hold' && outside.reason).toContain('範囲');
  });

  it('偽れない相手なら、人に回す', () => {
    const [planned] = planSteps('位置を「35.68,139.76」にする');
    expect(planned?.kind).toBe('hold');
    expect(planned?.kind === 'hold' && planned.reason).toContain('位置を偽れない');
  });
});

/** **長押し**（2026-12-14・12 月の改善案）。並べ替えの掴み・文脈メニュー・削除の確認に要る。 */
describe('planSteps — 長押し', () => {
  it('「X」を長押しする は、長押しとして読む（長さは相手の既定）', () => {
    const [planned] = planSteps('1. 「写真」を長押しする', { longPress: true });
    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'longPress',
      target: { at: 'element', ref: '写真' },
    });
  });

  it('秒を添えれば、その長さで', () => {
    const [planned] = planSteps('「写真」を 2 秒長押しする', { longPress: true });
    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'longPress',
      target: { at: 'element', ref: '写真' },
      durationMs: 2000,
    });
    expect(planSteps('「写真」を0.5秒ロングタップ', { longPress: true })[0]).toMatchObject({
      action: { durationMs: 500 },
    });
  });

  it('長すぎる・送れない相手は人に回す', () => {
    const [tooLong] = planSteps('「写真」を 30 秒長押しする', { longPress: true });
    expect(tooLong?.kind === 'hold' && tooLong.reason).toContain('10 秒まで');
    const [cannot] = planSteps('「写真」を長押しする');
    expect(cannot?.kind === 'hold' && cannot.reason).toContain('長押しを送れない');
  });
});

/**
 * **2 つ目の窓を見る**（2026-12-16・12 月の改善案の束 E）。設定・ダイアログなど、同じアプリの
 * 別の窓へ切り替えて、以後の手順と絵をその窓で取る。窓を選べるのは mac のデスクトップだけ。
 */
describe('planSteps — 窓を前に出す', () => {
  it('「設定」の窓を前に出す は、その題の窓を選ぶ操作', () => {
    const [planned] = planSteps('1. 「設定」の窓を前に出す', { windows: true });
    expect(planned?.kind === 'action' && planned.action).toEqual({
      kind: 'window',
      title: '設定',
    });
    expect(planSteps('「環境設定」の窓に切り替える', { windows: true })[0]).toMatchObject({
      action: { kind: 'window', title: '環境設定' },
    });
    expect(planSteps('「書類 2」の窓を見る', { windows: true })[0]).toMatchObject({
      action: { kind: 'window', title: '書類 2' },
    });
  });

  it('窓を選べない相手なら、人に回す', () => {
    const [planned] = planSteps('「設定」の窓を前に出す');
    expect(planned?.kind).toBe('hold');
    expect(planned?.kind === 'hold' && planned.reason).toContain('窓を選べない');
  });

  it('「設定」を開く は、今までどおり起動の行の読み（窓の行と混ぜない）', () => {
    const [planned] = planSteps('「設定」を開く', { windows: true, app: 'com.example' });
    // 起動の行として読まれ、どこを開くか決められないので人へ回る（窓の行にはならない）
    expect(planned?.kind === 'hold' && planned.reason).toContain('どこを開くか');
  });
});

/**
 * **この欄の中に出る**（2026-12-16・12 月の改善案の束 C）。`「保存しました」が「メッセージ」の中に表示される`。
 * 文字が在るかだけでなく、**その欄の枠の中に在るか**を、文字の枠と欄の枠（絵の画素）で比べる。
 */
describe('planExpectation — この欄の中に出る', () => {
  it('「X」が「欄」の中に表示される は、欄の中を見る期待', () => {
    expect(planExpectation('「保存しました」が「メッセージ」の中に表示される')).toEqual({
      kind: 'within',
      text: '保存しました',
      field: 'メッセージ',
    });
    expect(planExpectation('「必須です」が「氏名」の欄の中に出る')).toMatchObject({
      kind: 'within',
      text: '必須です',
      field: '氏名',
    });
    expect(planExpectation('「3」が「数量」の枠の中に見える')).toMatchObject({ kind: 'within' });
  });

  it('打ち消しが付けば人に回す（逆を判定しない）', () => {
    expect(planExpectation('「エラー」が「氏名」の中に表示されない')).toMatchObject({
      kind: 'hold',
    });
  });

  it('欄の中の言い方でない 2 つの鉤括弧は、今までどおり決められない', () => {
    const planned = planExpectation('「A」と「B」が表示される');
    expect(planned.kind).toBe('hold');
    expect(planned.kind === 'hold' && planned.reason).toContain('2 個');
  });

  it('在るだけの判定では、文字が在れば通り、出た瞬間に決まる', () => {
    const check = { kind: 'within', text: '保存しました', field: 'メッセージ' } as const;
    expect(judgeExpectation(check, '保存しました')).toBe('PASS');
    expect(settlesExpectation(check, 'PASS')).toBe(true);
    expect(settlesExpectation(check, 'FAIL')).toBe(false);
  });
});

describe('judgeWithin — 文字の枠が欄の枠の中か', () => {
  const field = { x: 100, y: 100, width: 300, height: 40 };

  it('文字の枠の中心が欄の枠の中なら、その枠を返す', () => {
    const text = { x: 110, y: 110, width: 80, height: 20 };
    expect(judgeWithin([text], [field])).toEqual({ result: 'PASS', text, field });
  });

  it('欄の枠の外なら落ちる（どこに在ったかを返す）', () => {
    const text = { x: 110, y: 300, width: 80, height: 20 };
    expect(judgeWithin([text], [field])).toEqual({ result: 'FAIL', text });
  });

  it('文字が無ければ落ちる（枠は無し）', () => {
    expect(judgeWithin([], [field])).toEqual({ result: 'FAIL' });
  });

  it('欄の枠は少しはみ出ても中とみなす（枠線と字の間の数画素）', () => {
    const text = { x: 98, y: 98, width: 20, height: 20 };
    expect(judgeWithin([text], [field]).result).toBe('PASS');
  });
});

/**
 * **ボタンの字は除く**（2026-12-17・12 月の改善案の束 C）。`「保存」が表示される（ボタンの字は除く）`。
 * 押す前から在るボタンの字と同じ語が、押したあとに本文へ出たことを、ボタンの字を数に入れずに見る。
 * 種類の語は押すときと同じ（ボタン・リンク・メニュー・タブ・チェックボックス・セル）。
 */
describe('planExpectation — ボタンの字は除く', () => {
  it('末尾の（ボタンの字は除く）で、在るかの期待にボタンを除く印が付く', () => {
    expect(planExpectation('「保存」が表示される（ボタンの字は除く）')).toEqual({
      kind: 'contains',
      text: '保存',
      except: 'button',
    });
    expect(planExpectation('「保存」と表示される (ボタンは除く)')).toMatchObject({
      kind: 'contains',
      except: 'button',
    });
    expect(planExpectation('「未読」が新しく出る（タブの文字を除く）')).toMatchObject({
      kind: 'more',
      text: '未読',
      except: 'tab',
    });
  });

  it('無いことの期待にも付く', () => {
    expect(planExpectation('「削除」が表示されない（メニューの字は除く）')).toEqual({
      kind: 'absent',
      text: '削除',
      except: 'menuitem',
    });
  });

  it('除けない種類の語なら、黙って文字探しにせず人に回す', () => {
    const planned = planExpectation('「保存」が表示される（見出しの字は除く）');
    expect(planned.kind).toBe('hold');
    expect(planned.kind === 'hold' && planned.reason).toContain('見出し');
    expect(planned.kind === 'hold' && planned.reason).toContain('ボタン');
  });

  it('数の比べ・欄の中・HTML には付けられない（人に回す）', () => {
    expect(planExpectation('「N 件」の N が 3 以上（ボタンの字は除く）').kind).toBe('hold');
    expect(
      planExpectation('「保存しました」が「メッセージ」の中に表示される（ボタンの字は除く）').kind,
    ).toBe('hold');
    expect(planExpectation('HTML に「保存」が含まれる（ボタンの字は除く）').kind).toBe('hold');
  });

  it('除く印が無ければ今までどおり', () => {
    expect(planExpectation('「保存」が表示される')).toEqual({ kind: 'contains', text: '保存' });
  });
});
