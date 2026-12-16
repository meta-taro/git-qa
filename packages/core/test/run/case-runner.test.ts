import { describe, expect, it } from 'vitest';

import type { TargetSession } from '../../src/adapter/types.js';
import { createFakeAdapter, type FakeAdapter } from '../../src/adapter/fake.js';
import type { CaseContext, CaseVerdict } from '../../src/run/execute.js';
import type { TsvRow } from '../../src/tsv/types.js';
import {
  EXPECTATION_COLUMN,
  STEPS_COLUMN,
  assertRunnableSheet,
  createSheetCaseRunner,
} from '../../src/run/case-runner.js';
import { parseTestSpecTsv } from '../../src/tsv/parse.js';

/**
 * ケース 1 件を実際に動かす所。
 *
 * **AI が PASS を出せるのは、期待結果が機械で見られるときだけ。**
 * それ以外は BLOCKED にして人へ渡す（Issue 004 の「判断保留」）。
 */

const context = (
  session: TargetSession,
  cells: Record<string, string>,
  steps: string[],
): CaseContext => ({
  subject: {
    no: 1,
    title: 'メモを保存できる',
    row: { index: 0, line: 12, cells, rawCells: cells, raw: '' },
  },
  session,
  step: (label?: string) => {
    steps.push(label ?? '');
  },
});

const connect = async (): Promise<{ adapter: FakeAdapter; session: TargetSession }> => {
  const adapter = createFakeAdapter({ kind: 'android' });
  return { adapter, session: await adapter.connect() };
};

/** act だけが落ちるセッション。端末側の失敗を、他を壊さずに真似る。 */
const failingAct = (session: TargetSession, error: Error): TargetSession => ({
  target: session.target,
  liveView: session.liveView,
  recording: session.recording,
  get isClosed() {
    return session.isClosed;
  },
  act: () => Promise.reject(error),
  observe: () => session.observe(),
  screenshot: () => session.screenshot(),
  close: () => session.close(),
});

/**
 * 偽の画面。**押す前は空、押したあとに文字が出る**（2026-09-24）。
 *
 * **前は押す前も後も同じ文字を返していた。**それだと
 * 「押す前から在る文字は確かめたことにならない」という守り（`wasAlreadyThere`）に
 * 引っかかる —— **引っかかるのが正しい。**実物の画面は、押して初めて変わる。
 *
 * **押す前の画面も見たい検査は、`before` を渡す。**
 */
const runner = (screenText: string | Error, before = '', onJudging?: () => void) => {
  let asked = 0;
  return createSheetCaseRunner({
    ...(onJudging === undefined ? {} : { onJudging }),
    readScreenText: () => {
      // 1 回目は押す前。2 回目から押したあと。
      asked += 1;
      if (asked === 1) return Promise.resolve(before);
      return screenText instanceof Error ? Promise.reject(screenText) : Promise.resolve(screenText);
    },
    // **ここでは待たせない。**画面が変わらないことは分かっているので、
    // 落ちる判定のたびに本当に 2 秒待っても、確かめられることは増えない。
    expectation: { waitMs: 0, stepMs: 1 },
  });
};

describe('createSheetCaseRunner — 手順を実行して AI の判定を出す', () => {
  it('手順が全部落とせれば、順に操作する', async () => {
    const { adapter, session } = await connect();
    const steps: string[] = [];

    await runner('保存しました')(
      context(
        session,
        {
          [STEPS_COLUMN]: '1. 保存をタップする\n2. 完了をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        steps,
      ),
    );

    expect(adapter.actions).toEqual([
      { kind: 'tap', target: { at: 'element', ref: '保存' } },
      { kind: 'tap', target: { at: 'element', ref: '完了' } },
    ]);
    // 足跡は手順の原文で残す。動画の頭出しに使う。
    expect(steps).toEqual(['保存をタップする', '完了をタップする']);
  });

  /**
   * **押した所の案内は、判定へ移る所で消す**（2026-09-25・人の指摘）。
   *
   * 6 番（元の言語に戻す）でも案内は出るが、**出るタイミングがずれていた。**
   *
   * 押した所を指したまま期待結果を待つと（`# 待つ:` で最大 120 秒）、
   * **人はその間ずっと「押した所」を見せられる。**見るべき所はもう別の所にある。
   */
  it('操作が終わった時点で、押した所の案内を消す', async () => {
    const { session } = await connect();
    const order: string[] = [];

    await runner('保存しました', '', () => order.push('判定へ'))(
      context(
        session,
        {
          [STEPS_COLUMN]: '1. 保存をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        [],
      ),
    );

    expect(order).toEqual(['判定へ']);
  });

  /** **触れていないなら、消さない。**操作が落ちた所（BLOCKED）は、指したまま人へ渡す。 */
  it('手順が落ちたときは、案内を消さない', async () => {
    const { session } = await connect();
    const order: string[] = [];

    const verdict = await runner('', '', () => order.push('判定へ'))(
      context(
        failingAct(session, new Error('端末に届かない')),
        {
          [STEPS_COLUMN]: '1. 保存をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(order).toEqual([]);
  });

  it('落とせない手順があれば、端末に触らずに BLOCKED を返す', async () => {
    const { adapter, session } = await connect();

    const verdict = await runner('')(
      context(
        session,
        {
          [STEPS_COLUMN]: '1. 保存をタップする\n2. メモを長押しする',
          [EXPECTATION_COLUMN]: '「あ」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('メモを長押しする');
    // **途中まで触らない。**半分だけ操作した画面を人へ渡すと、どこから見ればよいか分からない。
    expect(adapter.actions).toEqual([]);
  });

  it('操作が落ちたら BLOCKED にし、どの手順で落ちたかを残す', async () => {
    const { session } = await connect();
    const broken = failingAct(session, new Error('要素が見つからない: 保存'));

    const verdict = await runner('')(
      context(
        broken,
        { [STEPS_COLUMN]: '保存をタップする', [EXPECTATION_COLUMN]: '「あ」と表示される' },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('保存をタップする');
    expect(verdict.note).toContain('要素が見つからない: 保存');
  });

  it('期待結果の文字が画面に在れば PASS。何を見たかを残す', async () => {
    const { session } = await connect();

    const verdict = await runner('メモ一覧 保存しました')(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('PASS');
    // **見たのは文字の有無だけ**、と読める形で残す。過大に主張しない。
    expect(verdict.note).toContain('保存しました');
  });

  it('期待結果の文字が画面に無ければ FAIL', async () => {
    const { session } = await connect();

    const verdict = await runner('メモ一覧 0 件')(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('FAIL');
  });

  it('期待結果が機械で見られない場合は、操作までやって BLOCKED', async () => {
    const { adapter, session } = await connect();

    const verdict = await runner('なにか')(
      context(
        session,
        { [STEPS_COLUMN]: '保存をタップする', [EXPECTATION_COLUMN]: 'ホーム画面が表示される' },
        [],
      ),
    );

    // **操作はする。**人がライブで見て判断できる所まで進めるのが AI の仕事。
    expect(adapter.actions).toHaveLength(1);
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('ホーム画面が表示される');
  });

  it('画面の文字が取れなければ BLOCKED（勝手に PASS にしない）', async () => {
    const { session } = await connect();

    const verdict = await runner(new Error('uiautomator が応答しない'))(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('uiautomator が応答しない');
  });

  it('手順の欄が空なら BLOCKED（空の操作で通さない）', async () => {
    const { session } = await connect();

    const verdict = await runner('なにか')(
      context(session, { [EXPECTATION_COLUMN]: '「あ」と表示される' }, []),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
  });
});

describe('assertRunnableSheet — 繋ぐ前にシートを見る', () => {
  const header = (columns: string): string =>
    `#! md-business:test-spec-tsv/v1\n${columns}\n1\t起動\tアプリが起動する\t1. 保存をタップする\t「あ」と表示される\n`;

  it('手順と期待結果の列があれば通る', () => {
    const sheet = parseTestSpecTsv(
      header('No.:number!\t区分\t項目!\t手順:multiline!\t期待結果:multiline!'),
    );

    expect(() => assertRunnableSheet(sheet)).not.toThrow();
  });

  it('期待結果の列が無ければ、繋ぐ前に落とす', () => {
    const sheet = parseTestSpecTsv(
      header('No.:number!\t区分\t項目!\t手順:multiline!\tメモ:multiline'),
    );

    expect(() => assertRunnableSheet(sheet)).toThrow(/期待結果/);
  });

  /** **行ごとの待ちが読めないなら、繋ぐ前に止める**（#39 の提案 2）。 */
  it('期待結果に添えた待ちが読めなければ、繋ぐ前に落とす（何行目かも言う）', () => {
    const sheet = parseTestSpecTsv(
      '#! md-business:test-spec-tsv/v1\nNo.:number!\t項目!\t手順:multiline!\t期待結果:multiline!\n' +
        '1\tあ\t1. 「保存」を押す\t「済」と表示される（しばらくまで待つ）\n',
    );

    expect(() => assertRunnableSheet(sheet)).toThrow(/No\.1.*待つ|待つ.*No\.1/s);
  });
});

describe('createSheetCaseRunner — 起動', () => {
  it('シートが宣言したアプリを起動する', async () => {
    const { session } = await connect();
    const acted: unknown[] = [];
    const spy: TargetSession = {
      ...session,
      act: (action) => {
        acted.push(action);
        return Promise.resolve();
      },
      get isClosed() {
        return session.isClosed;
      },
    };
    // **1 回目は押す前の画面**（2026-09-24）。起動前にホーム画面は出ていない。
    let asked = 0;
    const run = createSheetCaseRunner({
      readScreenText: () => {
        asked += 1;
        return Promise.resolve(asked === 1 ? '' : 'ホーム画面');
      },
      app: 'com.android.settings',
      expectation: { waitMs: 0, stepMs: 1 },
    });

    const verdict = await run(
      context(
        spy,
        { [STEPS_COLUMN]: '1. アプリを起動する', [EXPECTATION_COLUMN]: '「ホーム画面」が出る' },
        [],
      ),
    );

    expect(acted).toEqual([{ kind: 'launch', app: 'com.android.settings' }]);
    expect(verdict.aiResult).toBe('PASS');
  });
});

/**
 * **動いているものに `FAIL` を付けない**（外部レビュー meta-taro/git-qa#12）。
 *
 * > 判定が出たあと同じ画面を読むと、**在ります。**
 * > この件では**クエリの実行に 518 ms** かかっていました。読んだのはその前でした。
 *
 * **クリックは「押した」時点で返る。**相手はそこから仕事を始める。
 *
 * > 空振りではなく、嘘が記録に残ります。……**動いているものが、壊れていると記録される。**
 *
 * 手順を落とせないときは `BLOCKED` で人へ渡る（控えめに倒す）のに、
 * **ここだけ `FAIL` を出していた。**しかもそれは、人が判定を置く前の既定値として画面に出る。
 */
describe('createSheetCaseRunner — 出るまで少し待つ', () => {
  const sheetRow = (steps: string, expectation: string): TsvRow => ({
    index: 0,
    line: 2,
    raw: '',
    rawCells: {},
    cells: { 'No.': '1', 項目: 'あ', 手順: steps, 期待結果: expectation },
  });

  const runOnce = async (
    texts: readonly string[],
    waitMs = 2000,
  ): Promise<{ verdict: CaseVerdict; reads: number }> => {
    let reads = 0;
    let asked = 0;
    const runner = createSheetCaseRunner({
      readScreenText: () => {
        // **1 回目は押す前の画面**（2026-09-24）。`reads` は押したあとの回数を数える。
        asked += 1;
        if (asked === 1) return Promise.resolve('');
        const said = texts[Math.min(reads, texts.length - 1)] ?? '';
        reads += 1;
        return Promise.resolve(said);
      },
      expectation: { waitMs, stepMs: 10 },
    });
    const session = await createFakeAdapter({}).connect();
    const verdict = await runner({
      subject: {
        no: 1,
        title: 'あ',
        row: sheetRow('1. 「実行」を押す', '「直前のクエリ」と表示される'),
      },
      session,
      step: () => undefined,
    });
    return { verdict, reads };
  };

  it('あとから出てきたら、通す', async () => {
    const { verdict } = await runOnce(['まだ', 'まだ', '直前のクエリ']);

    expect(verdict.aiResult).toBe('PASS');
  });

  /** **出たら即座に進む。**通る場合に余計な時間をかけない。 */
  it('出たら、それ以上読まない', async () => {
    const { reads } = await runOnce(['直前のクエリ']);

    expect(reads).toBe(1);
  });

  /**
   * **待ち切ったことを、判定文に書く。**
   *
   * > いまの「画面の文字に『直前のクエリ』が無い」は、**一度も見なかったのか、
   * > 待ったのに来なかったのか**を区別しません。
   */
  it('待っても出なければ、待ったことを書く', async () => {
    const { verdict } = await runOnce(['まだ'], 50);

    expect(verdict.aiResult).toBe('FAIL');
    // **どれだけ待って、何回見たか**を両方出す（片方だけでは人が判断できない）。
    expect(verdict.note).toContain('秒のあいだに');
    expect(verdict.note).toContain('回見ても');
    expect(verdict.note).toContain('直前のクエリ');
  });
});

/**
 * **1 回読むのに時間がかかる相手でも、もう一度見る**（2026-09-14・実物で測って気づいた）。
 *
 * デスクトップの画面読みは**実物で 7 秒**かかる。締切（既定 2 秒）だけで切ると、
 * **1 回目を読み終えた時点で既に過ぎている** —— #12 で入れた読み直しが、
 * **いちばん要る相手に効かない。**
 *
 * **落ちると言う前に、必ずもう一度見る。**
 */
/**
 * **その行だけ長く待つ**（#39 の提案 2・2026-10-23）。
 *
 * 見出しの待ち（ここでは 10 ms）では間に合わない行に、期待結果の欄で
 * `（最大 1 秒）` を添える。**添えた行だけが、その長さまで待つ。**
 */
describe('createSheetCaseRunner — 行ごとの待ち', () => {
  const runRow = async (expectation: string): Promise<{ verdict: CaseVerdict; reads: number }> => {
    let reads = 0;
    let asked = 0;
    const runner = createSheetCaseRunner({
      readScreenText: () => {
        asked += 1;
        if (asked === 1) return Promise.resolve('');
        reads += 1;
        // 押してから 8 回目に出る（stepMs 10 なら 70 ms ほど）。
        return Promise.resolve(reads >= 8 ? '反映しました' : '読み込み中');
      },
      expectation: { waitMs: 10, stepMs: 10 },
    });
    const session = await createFakeAdapter({}).connect();
    const verdict = await runner({
      subject: {
        no: 1,
        title: 'あ',
        row: {
          index: 0,
          line: 2,
          raw: '',
          rawCells: {},
          cells: { 'No.': '1', 項目: 'あ', 手順: '1. 「反映」を押す', 期待結果: expectation },
        },
      },
      session,
      step: () => undefined,
    });
    return { verdict, reads };
  };

  it('添えていなければ、見出しの待ちで見切る', async () => {
    const { verdict } = await runRow('「反映しました」と表示される');

    expect(verdict.aiResult).toBe('FAIL');
  });

  it('（最大 1 秒）を添えた行は、出るまで待って通す', async () => {
    const { verdict, reads } = await runRow('「反映しました」と表示される（最大 1 秒）');

    expect(verdict.aiResult).toBe('PASS');
    expect(reads).toBe(8);
    // 添えた待ちは見る文字に混ざらない。
    expect(verdict.note).toContain('「反映しました」');
    expect(verdict.note).not.toContain('最大');
  });
});

describe('createSheetCaseRunner — 遅い相手でも、もう一度見る', () => {
  it('1 回目で締切を過ぎていても、2 回は読む', async () => {
    let reads = 0;
    const runner = createSheetCaseRunner({
      readScreenText: async () => {
        reads += 1;
        // 1 回読むのに、締切より長くかかる相手。
        await new Promise((r) => setTimeout(r, 30));
        return reads >= 2 ? '直前のクエリ' : 'クエリ未実行';
      },
      expectation: { waitMs: 10, stepMs: 1 },
    });
    const session = await createFakeAdapter({}).connect();
    const verdict = await runner({
      subject: {
        no: 1,
        title: 'あ',
        row: {
          index: 0,
          line: 2,
          raw: '',
          rawCells: {},
          cells: {
            'No.': '1',
            項目: 'あ',
            手順: '1. 「実行」を押す',
            期待結果: '「直前のクエリ」と表示される',
          },
        },
      },
      session,
      step: () => undefined,
    });

    expect(reads).toBe(2);
    expect(verdict.aiResult).toBe('PASS');
  });
});

/**
 * **何をどう押したかを、手順の足跡に残す**（meta-taro/git-qa#42）。
 *
 * > 候補が 2 つ以上あったら、選んだものを証跡に書く（種類・名前・座標）。
 *
 * アダプタが言えることを `act` の戻り値で返し、実行器がそのまま足跡に付ける。
 */
describe('createSheetCaseRunner — アダプタの言い分を足跡に残す', () => {
  it('act が detail を返したら、その手順に付ける', async () => {
    const { session } = await connect();
    const steps: string[] = [];
    const notes: string[] = [];
    const reporting: TargetSession = {
      ...session,
      target: session.target,
      liveView: session.liveView,
      recording: session.recording,
      isClosed: false,
      act: () => Promise.resolve({ detail: '「開く」（Button）を本物のクリックで押した' }),
    };

    await runner('開いた')({
      ...context(
        reporting,
        {
          [STEPS_COLUMN]: '1. 「開く」をクリックする',
          [EXPECTATION_COLUMN]: '「開いた」と表示される',
        },
        steps,
      ),
      note: (detail) => notes.push(detail),
    });

    expect(notes).toEqual(['「開く」（Button）を本物のクリックで押した']);
  });
});

/**
 * **値を外から入れる手順は、相手の報告ごと伏せる**（C113）。
 * Windows のデスクトップは「打ったあとの値」を報告に書く。足跡・報告のどこにも値を残さない。
 */
describe('値を外から入れる（C113）', () => {
  it('端末には値を打ち、足跡と報告には $NAME だけが残る', async () => {
    const { adapter, session } = await connect();
    const steps: string[] = [];
    const notes: string[] = [];
    const run = createSheetCaseRunner({
      readScreenText: () => Promise.resolve('登録しました'),
      expectation: { waitMs: 0, stepMs: 1 },
      textInput: 'any',
      values: (name) => (name === 'LICENSE_KEY' ? 'ABCD-1234' : undefined),
    });

    await run({
      ...context(
        session,
        {
          [STEPS_COLUMN]: '1. 「ライセンスキー」に「$LICENSE_KEY」と入力する',
          [EXPECTATION_COLUMN]: '「登録しました」と表示される',
        },
        steps,
      ),
      note: (text: string) => {
        notes.push(text);
      },
    });

    expect(adapter.actions).toEqual([
      { kind: 'type', text: 'ABCD-1234', target: { at: 'element', ref: 'ライセンスキー' } },
    ]);
    expect(steps).toEqual(['「ライセンスキー」に「$LICENSE_KEY」と入力する']);
    expect(JSON.stringify({ steps, notes })).not.toContain('ABCD-1234');
  });
});

/**
 * **共有の実機を、別の人が使い始めていないかを見張る**（C121）。
 *
 * 2026-11-12、別の席が同じ iPhone を使っている最中に、git-qa がアプリを何度も前面へ出して邪魔した。
 * 操作の前に前面のアプリを読み、自分が最後に見たものと違えば、**触らずに BLOCKED で人へ渡す。**
 */
describe('createSheetCaseRunner — 前面が替わったら触らない（C121）', () => {
  /** 前面のアプリを、聞かれた順に返すセッション。 */
  const withForeground = (
    session: TargetSession,
    fronts: (string | undefined)[],
  ): TargetSession => {
    let i = 0;
    return {
      target: session.target,
      liveView: session.liveView,
      recording: session.recording,
      get isClosed() {
        return session.isClosed;
      },
      act: (action) => session.act(action),
      observe: () => session.observe(),
      screenshot: () => session.screenshot(),
      close: () => session.close(),
      foreground: () => Promise.resolve(fronts[i++]),
      homeApp: () => Promise.resolve('com.apple.springboard'),
    };
  };
  const cells = {
    [STEPS_COLUMN]: '1. 保存をタップする\n2. 完了をタップする',
    [EXPECTATION_COLUMN]: '「保存しました」と表示される',
  };

  it('手順の途中で前面が替わっていたら、その手順を送らずに BLOCKED にする', async () => {
    const { adapter, session } = await connect();
    // 1 つ目の前・1 つ目のあと・2 つ目の前。2 つ目の前に別のアプリが前に出ている。
    const front = withForeground(session, ['com.example.app', 'com.example.app', 'com.other.app']);

    const verdict = await runner('保存しました')(context(front, cells, []));

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('「完了をタップする」の前に、前面のアプリが替わっていた');
    expect(verdict.note).toContain('別の人が端末を使っているかもしれない');
    expect(verdict.note).toContain('com.example.app → com.other.app');
    // **2 つ目は送っていない。**
    expect(adapter.actions).toEqual([{ kind: 'tap', target: { at: 'element', ref: '保存' } }]);
  });

  it('自分の起動で前面が替わった分は、止めない', async () => {
    const { adapter, session } = await connect();
    const front = withForeground(session, [
      'com.apple.springboard', // 起動の前（ホーム）
      'com.example.app', // 起動のあと
      'com.example.app', // 保存の前
      'com.example.app', // 保存のあと
    ]);
    let asked = 0;
    const run = createSheetCaseRunner({
      // 押す前は空、押したあとに出る（押す前から在る文字は確かめにならないので）。
      readScreenText: () => Promise.resolve(asked++ === 0 ? '' : '保存しました'),
      app: 'com.example.app',
      expectation: { waitMs: 0, stepMs: 1 },
    });

    const verdict = await run(
      context(
        front,
        {
          [STEPS_COLUMN]: '1. アプリを起動する\n2. 保存をタップする',
          [EXPECTATION_COLUMN]: '「保存しました」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).not.toBe('BLOCKED');
    expect(adapter.actions).toHaveLength(2);
  });

  it('件をまたいでも見ている。前の件のあとに替わっていれば、次の件は最初の手順から触らない', async () => {
    const { adapter, session } = await connect();
    // 1 件目：前・あと・前・あと。2 件目の最初の前に、別のアプリ。
    const front = withForeground(session, [
      'com.example.app',
      'com.example.app',
      'com.example.app',
      'com.example.app',
      'com.other.app',
    ]);
    const run = runner('保存しました');

    const first = await run(context(front, cells, []));
    const second = await run(context(front, cells, []));

    expect(first.aiResult).toBe('PASS');
    expect(second.aiResult).toBe('BLOCKED');
    expect(second.note).toContain('「保存をタップする」の前に');
    expect(adapter.actions).toHaveLength(2);
  });

  it('前面を言えない相手では、今までどおり動く', async () => {
    const { adapter, session } = await connect();
    const verdict = await runner('保存しました')(context(session, cells, []));
    expect(verdict.aiResult).toBe('PASS');
    expect(adapter.actions).toHaveLength(2);
  });
});

/** **始める前に空いているかを見る**（C121 の 2 つ目）。前面が相手でもホームでもなければ、最初の手順から触らない。 */
describe('createSheetCaseRunner — 始める前に空いているかを見る（C121）', () => {
  it('前面が別のアプリなら、最初の手順も送らずに BLOCKED にする', async () => {
    const { adapter, session } = await connect();
    const busy: TargetSession = {
      ...session,
      act: (action) => session.act(action),
      observe: () => session.observe(),
      screenshot: () => session.screenshot(),
      close: () => session.close(),
      foreground: () => Promise.resolve('com.other.app'),
      homeApp: () => Promise.resolve('com.apple.springboard'),
    };
    const run = createSheetCaseRunner({
      readScreenText: () => Promise.resolve(''),
      app: 'com.example.app',
      expectation: { waitMs: 0, stepMs: 1 },
    });

    const verdict = await run(
      context(
        busy,
        {
          [STEPS_COLUMN]: '1. アプリを起動する',
          [EXPECTATION_COLUMN]: '「ようこそ」と表示される',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('始める前に');
    expect(verdict.note).toContain('com.other.app');
    expect(adapter.actions).toEqual([]);
  });
});

/**
 * **「無い」ことは、待ち切ってから言う**（2026-11-27・C123）。
 *
 * 「在る」は出た瞬間に通してよいが、**「無い」は一瞬を見て通してはいけない** ——
 * 押した直後はまだ描かれていないだけ、がいちばん多い。待つ長さいっぱい読み続け、
 * 一度も出なければ通す。途中で出たら落とす。
 */
describe('createSheetCaseRunner — 無いこと（C123）', () => {
  /** 何回目の読みで文字を出すか、を決められる偽の画面。 */
  const appearingAt = (
    appearAt: number,
    text: string,
  ): { run: ReturnType<typeof createSheetCaseRunner>; reads: () => number } => {
    let asked = 0;
    const run = createSheetCaseRunner({
      readScreenText: () => {
        asked += 1;
        // 1 回目は押す前。
        if (asked === 1) return Promise.resolve('');
        return Promise.resolve(asked - 1 >= appearAt ? `本文 ${text}` : '本文');
      },
      expectation: { waitMs: 50, stepMs: 1 },
    });
    return { run, reads: () => asked };
  };

  it('待ち切っても出なければ PASS。待ったことと「それより後は見ていない」を書く', async () => {
    const { session } = await connect();
    const { run, reads } = appearingAt(Number.POSITIVE_INFINITY, 'ヘッダー');

    const verdict = await run(
      context(
        session,
        { [STEPS_COLUMN]: '保存をタップする', [EXPECTATION_COLUMN]: '「ヘッダー」が表示されない' },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('現れなかったことだけを見た');
    expect(verdict.note).toContain('それより後は見ていない');
    // **出た瞬間に抜ける「在る」と違い、待ち切るまで何度も読む。**
    expect(reads()).toBeGreaterThan(3);
  });

  it('途中で出たら、その場で FAIL', async () => {
    const { session } = await connect();
    const { run } = appearingAt(3, 'ヘッダー');

    const verdict = await run(
      context(
        session,
        { [STEPS_COLUMN]: '保存をタップする', [EXPECTATION_COLUMN]: '「ヘッダー」が表示されない' },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('在った');
  });

  /** 押す前から無かったことは、読む人に分かるように添える（止めはしない・状態の確認に使うため）。 */
  it('押す前にも無かったなら、そう添える', async () => {
    const { session } = await connect();
    const { run } = appearingAt(Number.POSITIVE_INFINITY, 'ヘッダー');

    const verdict = await run(
      context(
        session,
        { [STEPS_COLUMN]: '保存をタップする', [EXPECTATION_COLUMN]: '「ヘッダー」が表示されない' },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('押す前にも無かった');
  });
});

/**
 * **画面に出ない head の中身**（2026-11-27・C123）。HTML を読む口はウェブだけ。
 */
describe('createSheetCaseRunner — HTML の中身（C123）', () => {
  const html = '<html><head><meta name="robots" content="noindex"></head><body>本文</body></html>';

  it('HTML に在れば PASS。HTML を見たと書く', async () => {
    const { session } = await connect();
    const run = createSheetCaseRunner({
      readScreenText: () => Promise.resolve('本文'),
      readPageSource: () => Promise.resolve(html),
      expectation: { waitMs: 0, stepMs: 1 },
    });

    const verdict = await run(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: 'HTML に「<meta name="robots" content="noindex">」が含まれる',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('HTML に');
  });

  it('HTML に無ければ FAIL', async () => {
    const { session } = await connect();
    const run = createSheetCaseRunner({
      readScreenText: () => Promise.resolve('本文'),
      readPageSource: () => Promise.resolve('<html><head></head><body>本文</body></html>'),
      expectation: { waitMs: 0, stepMs: 1 },
    });

    const verdict = await run(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: 'HTML に「noindex」が含まれる',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('FAIL');
  });

  it('HTML に「…」が含まれない は、無ければ PASS', async () => {
    const { session } = await connect();
    const run = createSheetCaseRunner({
      readScreenText: () => Promise.resolve('本文'),
      readPageSource: () => Promise.resolve('<html><head></head><body>本文</body></html>'),
      expectation: { waitMs: 10, stepMs: 1 },
    });

    const verdict = await run(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: 'HTML に「noindex」が含まれない',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('PASS');
  });

  /** **口の無い相手では判断保留。**黙って画面の文字で代用しない。 */
  it('HTML を読む口が無い相手では BLOCKED（理由にウェブだけと書く）', async () => {
    const { session } = await connect();
    const run = createSheetCaseRunner({
      readScreenText: () => Promise.resolve('noindex'),
      expectation: { waitMs: 0, stepMs: 1 },
    });

    const verdict = await run(
      context(
        session,
        {
          [STEPS_COLUMN]: '保存をタップする',
          [EXPECTATION_COLUMN]: 'HTML に「noindex」が含まれる',
        },
        [],
      ),
    );

    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('ウェブ');
  });
});

/**
 * **押す前から在る文字でも、「新しく出た」なら確かめられる**（2026-12-14・束 C）。
 * 押す前の数と押したあとの数を比べる。押す前が読めなければ比べる元が無いので止める。
 */
describe('createSheetCaseRunner — 「X」が新しく出る', () => {
  it('押す前より増えていれば PASS。注記に数を残す', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '未読 未読 既読',
      '未読 既読',
    )(
      context(
        session,
        { [STEPS_COLUMN]: '1. 受信をタップする', [EXPECTATION_COLUMN]: '「未読」が新しく出る' },
        [],
      ),
    );
    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('押す前 1 → 2');
  });

  it('同じ数のままなら FAIL（押す前から在っただけで止めない・増えなかったと言う）', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '未読 既読',
      '未読 既読',
    )(
      context(
        session,
        { [STEPS_COLUMN]: '1. 受信をタップする', [EXPECTATION_COLUMN]: '「未読」が新しく出る' },
        [],
      ),
    );
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('新しく出なかった');
    expect(verdict.note).toContain('押す前 1 → 1');
  });

  it('押す前の画面が読めなければ、在るだけで「新しく出た」と言わない', async () => {
    const { session } = await connect();
    let asked = 0;
    const run = createSheetCaseRunner({
      readScreenText: () => {
        asked += 1;
        return asked === 1 ? Promise.reject(new Error('読めない')) : Promise.resolve('未読');
      },
      expectation: { waitMs: 0, stepMs: 1 },
    });
    const verdict = await run(
      context(
        session,
        { [STEPS_COLUMN]: '1. 受信をタップする', [EXPECTATION_COLUMN]: '「未読」が新しく出る' },
        [],
      ),
    );
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('押す前の画面の文字が読めなかった');
  });
});

/** **数で比べる**（2026-12-14・束 C）。`「N 件」の N が 3 以上`。 */
describe('createSheetCaseRunner — 数で比べる', () => {
  it('その形の数を読んで比べ、読んだ数を注記に残す', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '検索結果 12 件',
      '読み込み中',
    )(
      context(
        session,
        { [STEPS_COLUMN]: '1. 検索をタップする', [EXPECTATION_COLUMN]: '「N 件」の N が 3 以上' },
        [],
      ),
    );
    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('N は 12（3 以上）');
  });

  it('足りなければ FAIL。読んだ数と比べた値を書く', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '検索結果 2 件',
      '読み込み中',
    )(
      context(
        session,
        { [STEPS_COLUMN]: '1. 検索をタップする', [EXPECTATION_COLUMN]: '「N 件」の N が 3 以上' },
        [],
      ),
    );
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('N は 2 で、3 以上ではない');
  });

  it('その形が現れなければ FAIL で、そう書く', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '読み込み中',
      '',
    )(
      context(
        session,
        { [STEPS_COLUMN]: '1. 検索をタップする', [EXPECTATION_COLUMN]: '「N 件」の N が 3 以上' },
        [],
      ),
    );
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('「N 件」の形の文字が現れなかった');
  });
});

/** **頭の文字で押す**（2026-12-14・束 C）。探すのは相手なので、ここは印つきでそのまま渡すことだけ見る。 */
describe('createSheetCaseRunner — 「X」で始まる…を押す', () => {
  it('頭で探す印つきの押す先を、そのまま相手へ渡す', async () => {
    const { session } = await connect();
    const acted: unknown[] = [];
    const spy: TargetSession = {
      ...session,
      act: (action) => {
        acted.push(action);
        return Promise.resolve();
      },
      get isClosed() {
        return session.isClosed;
      },
    };
    await runner('一覧')(
      context(
        spy,
        { [STEPS_COLUMN]: '1. 「テスト用」で始まる行をタップする', [EXPECTATION_COLUMN]: '' },
        [],
      ),
    );
    expect(acted).toEqual([
      { kind: 'tap', target: { at: 'element', ref: 'テスト用', match: 'prefix' } },
    ]);
  });
});

/**
 * **この欄の中に出る**（2026-12-16・束 C）。`「保存しました」が「メッセージ」の中に表示される`。
 * 相手が文字の枠と欄の枠を言えるときだけ見られる。
 */
describe('createSheetCaseRunner — この欄の中に出る', () => {
  const field = { x: 100, y: 100, width: 300, height: 40 };
  const withBoxes = (
    session: TargetSession,
    textAt: { x: number; y: number; width: number; height: number } | undefined,
  ): TargetSession => ({
    target: session.target,
    liveView: session.liveView,
    recording: session.recording,
    get isClosed() {
      return session.isClosed;
    },
    act: (action) => session.act(action),
    observe: () => session.observe(),
    screenshot: () => session.screenshot(),
    close: () => session.close(),
    textBoxes: () => Promise.resolve(textAt === undefined ? [] : [textAt]),
    fieldBoxes: () => Promise.resolve({ state: 'found', boxes: [field] }),
  });
  const cells = {
    [STEPS_COLUMN]: '1. 保存をタップする',
    [EXPECTATION_COLUMN]: '「保存しました」が「メッセージ」の中に表示される',
  };

  it('文字の枠が欄の枠の中なら PASS、注記に枠が残る', async () => {
    const { session } = await connect();
    const verdict = await runner('保存しました')(
      context(withBoxes(session, { x: 110, y: 110, width: 80, height: 20 }), cells, []),
    );
    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('「メッセージ」の枠の中');
  });

  it('文字は在るが欄の枠の外なら FAIL、どこに在ったかを言う', async () => {
    const { session } = await connect();
    const verdict = await runner('保存しました')(
      context(withBoxes(session, { x: 110, y: 400, width: 80, height: 20 }), cells, []),
    );
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('枠の外');
  });

  it('文字が現れなければ FAIL', async () => {
    const { session } = await connect();
    const verdict = await runner('')(context(withBoxes(session, undefined), cells, []));
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('現れなかった');
  });

  it('枠を言えない相手では BLOCKED（黙って文字の有無で代用しない）', async () => {
    const { session } = await connect();
    const verdict = await runner('保存しました')(context(session, cells, []));
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('枠');
  });

  it('押す前から在った文字なら BLOCKED（何も確かめていない）', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '保存しました',
      '保存しました',
    )(context(withBoxes(session, { x: 110, y: 110, width: 80, height: 20 }), cells, []));
    expect(verdict.aiResult).toBe('BLOCKED');
  });
});

/**
 * **ボタンの字は除く**（2026-12-17・束 C）。`「保存」が表示される（ボタンの字は除く）`。
 * 相手が部品の種類を名乗り、その種類の字を除いた画面の文字（`textExcept`）を言えるときだけ見られる。
 */
describe('createSheetCaseRunner — ボタンの字は除く', () => {
  /** ボタンの字を除いた文字を、押す前・押したあとの順に返す相手。 */
  const withExcept = (session: TargetSession, texts: string[]): TargetSession => {
    let asked = 0;
    return {
      target: session.target,
      liveView: session.liveView,
      recording: session.recording,
      get isClosed() {
        return session.isClosed;
      },
      act: (action) => session.act(action),
      observe: () => session.observe(),
      screenshot: () => session.screenshot(),
      close: () => session.close(),
      textExcept: () => Promise.resolve(texts[Math.min(asked++, texts.length - 1)] ?? ''),
    };
  };
  const cells = {
    [STEPS_COLUMN]: '1. 保存をタップする',
    [EXPECTATION_COLUMN]: '「保存」が表示される（ボタンの字は除く）',
  };

  it('ボタンの字を除いた文字に出れば PASS（ボタンの「保存」は押す前から在ってよい）', async () => {
    const { session } = await connect();
    // 画面の文字そのもの（ボタン込み）には押す前から「保存」が在るが、除いた文字には無い。
    const verdict = await runner(
      '保存\n保存しました',
      '保存',
    )(context(withExcept(session, ['メモ', 'メモ\n保存しました']), cells, []));
    expect(verdict.aiResult).toBe('PASS');
    expect(verdict.note).toContain('ボタンの字を除いた');
  });

  it('ボタンの字にしか無ければ FAIL', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '保存',
      '保存',
    )(context(withExcept(session, ['メモ', 'メモ']), cells, []));
    expect(verdict.aiResult).toBe('FAIL');
    expect(verdict.note).toContain('現れなかった');
  });

  it('除いた文字にも押す前から在れば BLOCKED（何も確かめていない）', async () => {
    const { session } = await connect();
    const verdict = await runner(
      '保存',
      '保存',
    )(context(withExcept(session, ['保存しました', '保存しました']), cells, []));
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('押す前から');
  });

  it('種類を名乗らない相手では BLOCKED（黙って画面の文字で代用しない）', async () => {
    const { session } = await connect();
    const verdict = await runner('保存しました')(context(session, cells, []));
    expect(verdict.aiResult).toBe('BLOCKED');
    expect(verdict.note).toContain('種類');
  });

  it('無いことも、除いた文字で見る', async () => {
    const { session } = await connect();
    const absent = {
      [STEPS_COLUMN]: '1. 保存をタップする',
      [EXPECTATION_COLUMN]: '「保存」が表示されない（ボタンの字は除く）',
    };
    const verdict = await runner('保存')(
      context(withExcept(session, ['メモ', 'メモ']), absent, []),
    );
    expect(verdict.aiResult).toBe('PASS');
  });
});
