// @vitest-environment happy-dom

import { beforeEach, describe, expect, it } from 'vitest';
import type { SessionState } from '@git-qa/core/session';

import { renderColumns } from '../../src/render.js';
import {
  installCaseFilter,
  installVerdictButtons,
  renderSession,
  showSessionError,
} from '../../src/session/view.js';

/**
 * 左にケース、右に判定。**中央は映像のまま触らない**（主媒体・C4）。
 */

const state: SessionState = {
  runId: '20260902-150000',
  phase: 'waiting',
  awaiting: 2,
  cases: [
    {
      no: 1,
      title: 'アプリが起動する',
      aiResult: 'BLOCKED',
      result: 'VERIFIED',
      verifiedBy: 'octocat',
    },
    {
      no: 2,
      title: 'メモを保存できる',
      aiResult: 'PASS',
      note: '画面の文字に「保存しました」が在ることだけを見た',
    },
    { no: 3, title: '空のメモは保存できない' },
  ],
};

let root: HTMLElement;

beforeEach(() => {
  document.body.replaceChildren();
  root = document.createElement('div');
  document.body.append(root);
  renderColumns(root);
});

const column = (id: string): HTMLElement =>
  root.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!;

describe('renderSession', () => {
  it('左のカラムにケースが番号順に並ぶ', () => {
    renderSession(root, state);

    const items = [...column('cases').querySelectorAll('.case-item')];
    expect(items).toHaveLength(3);
    expect(items[0]?.textContent).toContain('アプリが起動する');
    expect(items[2]?.textContent).toContain('空のメモは保存できない');
  });

  it('人の打鍵を待っているケースが、どれか分かる', () => {
    renderSession(root, state);

    const awaiting = column('cases').querySelectorAll('.case-item[aria-current="true"]');
    expect(awaiting).toHaveLength(1);
    expect(awaiting[0]?.textContent).toContain('メモを保存できる');
  });

  it('人が置いた結果と、AI だけの結果を、別の表示にする（C1）', () => {
    renderSession(root, state);

    const items = [...column('cases').querySelectorAll<HTMLElement>('.case-item')];
    expect(items[0]?.dataset['result']).toBe('VERIFIED');
    expect(items[0]?.textContent).toContain('octocat');
    // まだ確定していないケースは、結果を持たない。**空欄は空欄のまま出す**（§19）。
    expect(items[1]?.dataset['result']).toBeUndefined();
  });

  it('右のカラムに、待っているケースの AI 判定と根拠が出る', () => {
    renderSession(root, state);

    const text = column('verdict').textContent ?? '';
    expect(text).toContain('メモを保存できる');
    expect(text).toContain('PASS');
    expect(text).toContain('画面の文字に「保存しました」が在ることだけを見た');
  });

  it('右のカラムに、押すキーの一覧が出る', () => {
    renderSession(root, state);

    const keys = [...column('verdict').querySelectorAll('.key-binding')];
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(column('verdict').textContent).toContain('VERIFIED');
  });

  it('中央のライブビューには触らない', () => {
    const live = column('live');
    const before = live.innerHTML;

    renderSession(root, state);

    expect(live.innerHTML).toBe(before);
  });

  it('描き直しても増えない', () => {
    renderSession(root, state);
    renderSession(root, state);

    expect(column('cases').querySelectorAll('.case-item')).toHaveLength(3);
  });

  it('打鍵が届かなかった理由を、右のカラムに出す', () => {
    renderSession(root, state);
    showSessionError(root, '打鍵を送れなかった: 400');
    showSessionError(root, '打鍵を送れなかった: 500');

    const errors = column('verdict').querySelectorAll('.session-error');
    // 積み上げない。**古い理由が残ると、いまの状態が読めない。**
    expect(errors).toHaveLength(1);
    expect(errors[0]?.textContent).toContain('500');
    // **読み上げにも割り込んで届く**（2026-12-18・アクセシビリティ）。目を離していても止まったと分かる。
    expect(errors[0]?.getAttribute('role')).toBe('alert');
  });

  it('実行が終わったら、待っているケースは無い', () => {
    const { awaiting: _awaiting, ...rest } = state;
    renderSession(root, { ...rest, phase: 'finished' });

    expect(column('cases').querySelectorAll('.case-item[aria-current="true"]')).toHaveLength(0);
    expect(column('verdict').textContent).toContain('終了');
  });
});

describe('判定はクリックでも置ける', () => {
  /**
   * **打鍵だけにしない。**初めて触る人は、どのキーが何をするか知らない。
   * 見えているものを押せるほうが早い。
   */
  it('キーの一覧が、押せるボタンとして出る', () => {
    renderSession(root, state);

    const buttons = root.querySelectorAll<HTMLButtonElement>('.key-action');
    expect(buttons.length).toBeGreaterThanOrEqual(5);
    expect([...buttons].map((b) => b.dataset['key'])).toContain('d');
  });

  it('押すと、同じ打鍵として扱われる', () => {
    const pressed: string[] = [];
    renderSession(root, state);
    installVerdictButtons(root, (key) => pressed.push(key));

    root.querySelector<HTMLButtonElement>('.key-action[data-key="d"]')?.click();

    expect(pressed).toEqual(['d']);
  });

  it('人の番でないときは押せない（AI の操作中に判定を置かせない）', () => {
    const { awaiting: _awaiting, ...rest } = state;
    renderSession(root, { ...rest, phase: 'running' });

    const buttons = [...root.querySelectorAll<HTMLButtonElement>('.key-action')];
    expect(buttons.every((b) => b.disabled)).toBe(true);
  });

  it('描き直しても、押す口は増えない', () => {
    renderSession(root, state);
    installVerdictButtons(root, () => {});
    renderSession(root, state);

    const pressed: string[] = [];
    installVerdictButtons(root, (key) => pressed.push(key));
    root.querySelector<HTMLButtonElement>('.key-action[data-key="f"]')?.click();

    expect(pressed).toEqual(['f']);
  });
});

describe('見ているケース（カーソル）を出す（Issue 013）', () => {
  const ran: SessionState = {
    runId: 'r',
    phase: 'waiting',
    awaiting: 3,
    cases: [
      { no: 1, title: 'アプリが起動する', aiResult: 'PASS', result: 'AUTO_PASS' },
      {
        no: 2,
        title: 'メモを保存できる',
        aiResult: 'BLOCKED',
        result: 'VERIFIED',
        verifiedBy: 'octocat',
      },
      { no: 3, title: '空のメモは保存できない', aiResult: 'PASS', note: '画面の文字を見た' },
      { no: 4, title: '日本語で検索できる' },
    ],
  };

  it('カーソルが指すケースが分かる（打鍵待ちとは別の印）', () => {
    renderSession(root, ran, { cursor: 1 });

    const selected = column('cases').querySelectorAll('.case-item[aria-selected="true"]');
    expect(selected).toHaveLength(1);
    expect(selected[0]?.textContent).toContain('アプリが起動する');
    // 打鍵待ちの印は 3 件目のまま。
    expect(column('cases').querySelector('.case-item[aria-current="true"]')?.textContent).toContain(
      '空のメモ',
    );
  });

  it('過去のケースを見ているときは、右に「置き直し」と出る', () => {
    renderSession(root, ran, { cursor: 1 });

    const text = column('verdict').textContent ?? '';
    expect(text).toContain('アプリが起動する');
    // **帯そのものを見る。**↑ ↓ の説明にも「置き直せる」と書いてあるので、
    // 本文の文字列だけで見分けると、説明を直したときに落ちる（2026-09-07 に落ちた）。
    expect(column('verdict').querySelector('.verdict-revise')).not.toBeNull();
  });

  it('まだ走っていないケースを見ているときは「置き直し」ではなく「まだ走っていない」と出る', () => {
    renderSession(root, ran, { cursor: 4 });

    const verdict = column('verdict');
    // 4 件目は aiResult が無い（走っていない）。「このケースは済んでいる」は嘘になる。
    expect(verdict.querySelector('.verdict-revise')).toBeNull();
    expect(verdict.querySelector('.verdict-not-yet')?.textContent).toContain('まだ走っていない');
  });

  it('打鍵待ちのケースを見ているときは、置き直しの帯を出さない', () => {
    renderSession(root, ran, { cursor: 3 });

    expect(column('verdict').querySelector('.verdict-revise')).toBeNull();
  });

  it('カーソルを渡さなければ、打鍵待ちのケースを見ている', () => {
    renderSession(root, ran);

    expect(column('verdict').textContent).toContain('空のメモは保存できない');
  });
});

/**
 * **保存されたかどうかが分からないまま終わらせない。**
 *
 * 配布物では `run.json` を書く処理が無く、人が 5 件を置いても何も残らなかった
 * （2026-09-04・実機で踏んだ）。書けたなら場所を、書けなかったなら理由を、画面に出す。
 */
describe('証跡の行方', () => {
  const finished = (extra: Partial<SessionState>): SessionState => {
    const { awaiting: _awaiting, ...rest } = state;
    return { ...rest, phase: 'finished', ...extra };
  };

  it('書けた場所を出す', () => {
    renderSession(root, finished({ runJsonPath: '/Users/me/Documents/git-qa/runs/x/run.json' }));

    expect(column('verdict').textContent).toContain('/Users/me/Documents/git-qa/runs/x/run.json');
  });

  it('書けなかったら理由を出す（黙って消さない）', () => {
    renderSession(root, finished({ saveError: 'EROFS: read-only file system' }));

    expect(column('verdict').textContent).toContain('EROFS');
  });

  /**
   * **証跡を開く口**（2026-11-07・人の指摘）。
   *
   * 場所を 1 行出すだけで、判定時の画面（`screen.webp`）も動画（`screen.webm`）も
   * アプリの中からは辿れなかった。**書いた場所をそのまま開ける**ようにする。
   */
  it('書けた場所を、そのまま開ける（押す所に場所を持つ）', () => {
    renderSession(root, finished({ runJsonPath: '/Users/me/runs/x/run.json' }));

    const open = column('verdict').querySelector<HTMLElement>('.evidence-open');
    expect(open).not.toBeNull();
    expect(open?.dataset['path']).toBe('/Users/me/runs/x/run.json');
  });

  /** 前提が満たされていなければ、0 件で黙って終わらせない（C145）。 */
  it('前提が満たされていなかったら、その理由を出す', () => {
    renderSession(
      root,
      finished({ preconditionUnmet: '満たしていない: 「接続済み」と表示される' }),
    );

    expect(column('verdict').textContent).toContain('前提');
    expect(column('verdict').textContent).toContain('「接続済み」と表示される');
  });

  it('書けていなければ、開く口を出さない（押しても何も起きないを作らない）', () => {
    renderSession(root, finished({ saveError: 'EROFS' }));

    expect(column('verdict').querySelector('.evidence-open')).toBeNull();
  });
});

/**
 * **鑑賞モードの案内**（2026-09-11・人の指示）。
 *
 * 人は AI が進めるテストを眺めて見守る。途中で止められる必要もある。
 *
 * 押さなくても進む形であることと、**止める手**を、画面に出し続ける。
 * 出ていなければ、人は「押さないと進まない」と思って待つ。
 */
describe('renderSession — 鑑賞中', () => {
  const watching = (): SessionState => ({
    runId: '20260911-190000',
    phase: 'watching',
    awaiting: 1,
    watch: { pauseMs: 4000 },
    cases: [
      { no: 1, title: 'メモを保存できる', aiResult: 'PASS' },
      { no: 2, title: 'メモを削除できる' },
    ],
  });

  it('鑑賞中であることを出す', () => {
    renderSession(root, watching());

    expect(root.textContent).toContain('鑑賞');
  });

  /** **押さなくても進む**ことを、押す前に言う。 */
  it('押さなければ進むことを出す', () => {
    renderSession(root, watching());

    expect(root.querySelector('.verdict-watching')?.textContent).toContain('4');
  });

  /** **止める手を出す。**打鍵だけにしない —— 初めて触る人は Esc を知らない。 */
  it('止める押しボタンを出す', () => {
    renderSession(root, watching());

    const stop = root.querySelector<HTMLElement>('.key-action[data-key="Escape"]');
    expect(stop).not.toBeNull();
    expect(stop?.textContent).toContain('止め');
  });

  /** 鑑賞でないときは出さない。**要らない案内で画面を埋めない。** */
  it('普段の実行では出さない', () => {
    const { watch: _watch, ...rest } = watching();
    renderSession(root, { ...rest, phase: 'waiting' });

    expect(root.querySelector('.verdict-watching')).toBeNull();
    expect(root.querySelector('.key-action[data-key="Escape"]')).toBeNull();
  });
});

/**
 * **窓を縮めると、判定キーの説明が下から消える**（外部レビュー meta-taro/git-qa#15）。
 *
 * > | 1269 x 782 | D / F / A / S / スペース / ↑ / ↓ の **7 つ** |
 * > | 960 x 700  | D / F / A / S / スペース の **5 つ** |
 * >
 * > **↑ と ↓（前のケースを見る・次のケースを見る）が丸ごと消えます。**
 * > パネルが縦に流れるだけで、スクロールもしないようでした。
 *
 * **報告のときより増えている。**#13 で拡大の 3 つ（`+` `−` `0`）を足したので、
 * いまは 10 個が縦に積まれる。**消える量は報告時より多い。**
 *
 * 原因は `.column { overflow: hidden }`。**はみ出したぶんを、流しもせずに捨てていた。**
 * 畳める形（#13 の提案 2）より先に、**どんな幅でも全部に届く**ようにする ——
 * 畳む形は「畳んだ人にだけ見えない」状態を新しく作るので、後でよい。
 */
describe('判定カラム — 幅が足りないときに、下を捨てない', () => {
  const readCss = async (): Promise<string> => {
    const { readFile } = await import('node:fs/promises');
    const url = await import('node:url');
    const path = await import('node:path');
    const here = path.dirname(url.fileURLToPath(import.meta.url));
    return readFile(path.resolve(here, '../../src/styles.css'), 'utf8');
  };

  it('はみ出したら流す規則が CSS にある', async () => {
    const css = await readCss();
    const rule = css.slice(css.indexOf('.column {'), css.indexOf('.column-heading {'));

    expect(rule).toContain('overflow-y: auto');
  });

  /** **流しても、どの欄かは見えたまま。**見出しが一緒に流れると、何の一覧か分からなくなる。 */
  it('流しても、見出しは残る', async () => {
    const css = await readCss();
    const head = css.indexOf('.column-heading {');
    const rule = css.slice(head, css.indexOf('}', head));

    expect(rule).toContain('position: sticky');
    // 地の色を敷かないと、流れてきた文字が見出しの下に透ける。
    expect(rule).toContain('background: var(--surface)');
    // **敷く色が透けていないこと。**ライトでは OS の地の色から作る（混ぜる相手が transparent でない）。
    expect(css).toContain('--surface: color-mix(in srgb, CanvasText 3%, Canvas);');
  });

  /**
   * **真ん中も同じだった**（2026-09-15・人が実物で見つけた）。
   *
   * 真ん中の欄もスクロールできず、見切れていた。
   *
   * 準備の画面は真ん中のカラムに出る。**「続きから」の一覧が下にあるので、
   * そこが丸ごと切れていた。**判定カラムだけ直したのは、片手落ちだった。
   */
  it('判定カラムだけの規則にしない（どのカラムでも同じ）', async () => {
    const css = await readCss();

    expect(css).not.toContain("[data-column-id='verdict'] {");
  });
});

/**
 * **太字にすると、日本語が潰れる**（外部レビュー meta-taro/git-qa#25）。
 *
 * > 字が太字だと、潰れて読めない
 *
 * かな・漢字は、同じ大きさでもラテン文字よりずっと字画が密。13px 前後で太らせると、
 * **線と線の間が埋まって団子になる**（「議」「験」「認」は 17〜20 画）。
 * **英語で作って日本語で使うと、ここで初めて出る。**
 *
 * この一覧は**いま何を判定しているか**を示す場所なので、
 * **一番読んでほしい 1 行が、一番読みにくい**という形になっていた。
 *
 * 枠線（`outline`）は既に付いているので、**太字をやめるだけで区別は付く。**
 */
describe('ケース一覧 — いま見ている 1 件', () => {
  const readCss = async (): Promise<string> => {
    const { readFile } = await import('node:fs/promises');
    const url = await import('node:url');
    const path = await import('node:path');
    const here = path.dirname(url.fileURLToPath(import.meta.url));
    return readFile(path.resolve(here, '../../src/styles.css'), 'utf8');
  };

  it('太らせない（日本語が潰れる）', async () => {
    const css = await readCss();
    const head = css.indexOf(".case-item[aria-current='true'] {");
    const rule = css.slice(head, css.indexOf('}', head));

    expect(rule).not.toContain('font-weight');
  });

  /** **それでも、どれを見ればよいかは一目で分かること。**太字を外すだけにしない。 */
  it('太字の代わりに、別の目印が在る', async () => {
    const css = await readCss();
    const head = css.indexOf(".case-item[aria-current='true'] {");
    const rule = css.slice(head, css.indexOf('}', head));

    expect(rule).toContain('outline');
    expect(rule).toContain('background');
  });
});

/** **一覧・判定の欄の組み直し**（2026-10-21・DESIGN.md）。 */
describe('ケース一覧の札と 2 行目', () => {
  it('結果の札は語で出る（人が見た VRF と、AI だけの AUTO は別の語）', () => {
    renderSession(root, {
      ...state,
      cases: [
        { no: 1, title: 'a', result: 'VERIFIED', verifiedBy: 'octocat' },
        { no: 2, title: 'b', result: 'AUTO_PASS' },
        { no: 3, title: 'c' },
      ],
    });
    const tags = [...column('cases').querySelectorAll('.case-tag')].map((el) => el.textContent);
    expect(tags).toEqual(['VRF', 'AUTO', '···']);
  });

  it('打鍵待ちの 1 件は NOW の札', () => {
    renderSession(root, state);
    expect(column('cases').querySelector('[aria-current="true"] .case-tag')?.textContent).toBe(
      'NOW',
    );
  });

  it('2 行目に、誰が見たか・誰も見ていないかが出る', () => {
    renderSession(root, {
      ...state,
      cases: [
        { no: 1, title: 'a', result: 'VERIFIED', verifiedBy: 'octocat' },
        { no: 2, title: 'b', result: 'AUTO_PASS' },
      ],
    });
    const subs = [...column('cases').querySelectorAll('.case-sub')].map((el) => el.textContent);
    expect(subs[0]).toContain('#01');
    expect(subs[0]).toContain('octocat');
    expect(subs[1]).toContain('誰も見ていない');
  });
});

describe('ケースの絞り込み', () => {
  const mixed: SessionState = {
    runId: 'r',
    phase: 'waiting',
    awaiting: 3,
    cases: [
      { no: 1, title: '済んだ', result: 'VERIFIED', verifiedBy: 'octocat' },
      { no: 2, title: 'AI だけ', result: 'AUTO_PASS' },
      { no: 3, title: '待っている' },
      { no: 4, title: '見送った', result: 'SKIP', verifiedBy: 'octocat' },
    ],
  };

  it('既定は全部出す（絞ったことに気づかず、消えたと思わせない）', () => {
    renderSession(root, mixed);
    expect(column('cases').querySelectorAll('.case-item')).toHaveLength(4);
    expect(column('cases').querySelector('[data-filter="all"]')?.getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('要確認は、人がまだ見ていないものだけ（数も出る）', () => {
    renderSession(root, mixed, { filter: 'attention' });
    const titles = [...column('cases').querySelectorAll('.case-title')].map((el) => el.textContent);
    expect(titles).toEqual(['AI だけ', '待っている']);
    expect(column('cases').querySelector('[data-filter="attention"]')?.textContent).toContain('2');
  });

  it('絞っても、見ている 1 件は消えない', () => {
    renderSession(root, mixed, { filter: 'attention', cursor: 1 });
    const titles = [...column('cases').querySelectorAll('.case-title')].map((el) => el.textContent);
    expect(titles).toContain('済んだ');
  });

  it('押すと、絞り込みが変わる', () => {
    const chosen: string[] = [];
    renderSession(root, mixed);
    installCaseFilter(root, (filter) => chosen.push(filter));
    root.querySelector<HTMLButtonElement>('[data-filter="attention"]')?.click();
    expect(chosen).toEqual(['attention']);
  });
});

describe('判定の欄の組み', () => {
  it('判定の 5 つと、移動・拡大は別の塊', () => {
    renderSession(root, state);
    const main = [...column('verdict').querySelectorAll<HTMLElement>('.key-help .key-action')];
    expect(main.map((b) => b.dataset['key'])).toEqual(['d', 'f', 'a', 's', ' ']);
    expect(column('verdict').querySelector('.key-help-more [data-key="ArrowUp"]')).not.toBeNull();
  });

  it('撮って残す（p）は脇の手に在り、撮った枚数が出る（C138）', () => {
    const shot: SessionState = {
      ...state,
      cases: state.cases.map((c) => (c.no === 2 ? { ...c, shots: 2 } : c)),
    };
    renderSession(root, shot);
    expect(column('verdict').querySelector('.key-help-more [data-key="p"]')).not.toBeNull();
    expect(column('verdict').querySelector('.verdict-shots')?.textContent).toContain('2');
    // 撮れたことは控えめに読み上げる（割り込まない）。
    expect(column('verdict').querySelector('.verdict-shots')?.getAttribute('role')).toBe('status');
  });

  it('撮っていなければ枚数は出ない', () => {
    renderSession(root, state);
    expect(column('verdict').querySelector('.verdict-shots')).toBeNull();
  });

  it('AI の見立ては、判定の札より上に在る（押す前に見える）', () => {
    renderSession(root, state);
    const order = [...column('verdict').querySelectorAll('.verdict-ai, .key-help')].map(
      (el) => el.className,
    );
    expect(order[0]).toBe('verdict-ai');
  });
});

describe('終わったときのまとめ', () => {
  const done: SessionState = {
    runId: 'r',
    phase: 'finished',
    cases: [
      { no: 1, title: 'a', result: 'VERIFIED', verifiedBy: 'octocat' },
      { no: 2, title: 'b', result: 'VERIFIED', verifiedBy: 'octocat' },
      { no: 3, title: 'c', result: 'AUTO_PASS' },
      { no: 4, title: 'd', result: 'FAIL', verifiedBy: 'octocat' },
    ],
  };

  it('いちばん大きいのは、人が見て確かめた数', () => {
    renderSession(root, done);
    expect(column('verdict').querySelector('.summary-big')?.textContent).toBe('2 / 4');
  });

  it('AUTO_PASS は合格に混ぜず、誰も見ていないと言う', () => {
    renderSession(root, done);
    expect(column('verdict').querySelector('.summary-note')?.textContent).toContain('1 件');
    expect(column('verdict').querySelector('[data-result="AUTO_PASS"] dd')?.textContent).toBe('1');
  });

  it('AUTO_PASS が無ければ、その断りは出さない', () => {
    renderSession(root, { ...done, cases: done.cases.filter((c) => c.result !== 'AUTO_PASS') });
    expect(column('verdict').querySelector('.summary-note')).toBeNull();
  });
});

/** **人の番**（C147・`（人）ログインする`）。判定の札ではなく、やることと「済んだ」を出す。 */
describe('renderSession — 人の番', () => {
  const handingState: SessionState = {
    runId: '20261223-130000',
    phase: 'waiting',
    awaiting: 1,
    handing: { task: 'ログインする' },
    cases: [{ no: 1, title: 'ログインのあと' }],
  };

  it('やることと、済んだ（Space）・止める（Esc）を出し、判定の札は出さない', () => {
    renderSession(root, handingState);
    const verdict = column('verdict');
    expect(verdict.querySelector('.handing-task')?.textContent).toBe('ログインする');
    const keys = [...verdict.querySelectorAll<HTMLElement>('.key-action')].map(
      (b) => b.dataset['key'],
    );
    expect(keys).toEqual([' ', 'Escape']);
    expect(verdict.querySelector('.handing')?.getAttribute('role')).toBe('alert');
  });

  it('人の番でなければ出さない', () => {
    renderSession(root, { ...handingState, handing: undefined } as unknown as SessionState);
    expect(column('verdict').querySelector('.handing')).toBeNull();
  });
});
