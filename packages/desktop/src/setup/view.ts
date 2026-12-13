import { isValidHandle } from '@git-qa/core/session';
import { MAIN_COLUMN_ID } from '../columns.js';
import { t } from '../i18n/current.js';
import type { SetupState } from './client.js';
import { downloadPercent } from './update.js';
import type { InstallProgress } from './update.js';

/**
 * 端末と検証シートを選んで、実行を始める画面（Issue 011 段階 3）。
 *
 * **アプリを開いた人が、ターミナルを見ずにここまで来られること**が目的。
 * 出す場所は中央。繋がるまでここは空で、始まったら映像が上書きする。
 */

export interface RenderSetupOptions {
  readonly onStart: (params: {
    serial: string;
    sheetPath: string;
    operator: string;
    /** 見るブラウザ（ウェブのときだけ意味がある）。 */
    browser?: string;
    /** 名前の無いブラウザの場所。 */
    browserPath?: string;
    /**
     * **鑑賞モードで始める**（2026-09-11・人の指示）。
     *
     * 人は画面を眺めて、AI のテストを見守る使い方。
     *
     * **選ばれたときだけ持つ。**`false` を運ぶと「選ばなかった」と
     * 「鑑賞ではないと指定した」が同じ形になる。
     */
    watch?: true;
    /**
     * **録画する**（2026-11-07・人の指摘）。
     *
     * 動画の仕組みは在った（CLI の `--record`）のに、**アプリの起動画面に頼む口が無く**、
     * アプリから走らせた検証には動画が残っていなかった。
     * **選ばれたときだけ持つ**（既定は録らない。黙って場所を食わない）。
     */
    record?: true;
    /**
     * **続きから**（2026-09-12・人の指示）。止まった実行の ID。
     *
     * 渡すと、**その実行に足す。**新しい実行にすると証跡が 2 本に割れ、
     * 読む人が突き合わせることになる。
     */
    resume?: string;
  }) => void;
  /**
   * **この配布物の名乗り**（2026-09-18）。
   *
   * `beta.3` も `beta.12` も名乗りは `0.2.0` のままで、**報告に版が書けなかった。**
   * 「直したはずのものが直っていない」という話が噛み合わなくなる。
   *
   * **分からないときは出さない。**空の欄は「版が消えた」ように見える。
   */
  readonly release?: string;
  /**
   * **配布ページを OS のブラウザで開く**（2026-09-18）。
   *
   * アプリの窓からは外へ出られないので、**押しても何も起きないリンク**にしない。
   */
  readonly onDownloads?: () => void;
  /**
   * **新しい版を、その場で入れて再起動する**（2026-12-13・C124）。
   *
   * 配布ページを開くだけでは入れ替わらなかった。アプリの中から入れられる（Tauri の中に居る）ときだけ渡す。
   * `report` に進み具合を言い、終われば再起動して戻らない。入れられなかったら投げる（理由は人に見せる）。
   */
  readonly onInstallUpdate?: (report: (progress: InstallProgress) => void) => Promise<void>;
  /**
   * 自分で検証シートを選ぶ。
   *
   * **配布物では作業ディレクトリが `/` になる**ので、探して並べるだけでは足りない
   * （実機で「検証シートが無い」と出た）。
   */
  readonly onPickSheet?: () => void;
  /** 人が選んだシート。一覧に無くてもこれで始められる。 */
  readonly pickedSheet?: string;
  /**
   * 最近開いた検証シート。
   *
   * **ホームの下を漁るのをやめた代わりの口。**探索が届くのは git-qa 専用の置き場と
   * 作業ディレクトリだけなので、リポジトリの中のシートはここから出る。
   */
  readonly recentSheets?: readonly string[];
  /**
   * 置いた人のハンドル。**`unknown` のまま証跡に残ると「誰が保証したか」が読めない**ので、
   * 空のままでは始められないようにする。
   */
  readonly operator?: string;
  /** ウェブページの URL。**覚えておく**（毎回打たせない）。 */
  readonly webUrl?: string;
  readonly onWebUrlChange?: (url: string) => void;
  /** 見るブラウザ。**証跡に版が残る。** */
  readonly browser?: string;
  readonly onBrowserChange?: (browser: string) => void;
  /** 名前の無いブラウザの場所。**「その他」を選んだときだけ使う。** */
  readonly browserPath?: string;
  readonly onBrowserPathChange?: (path: string) => void;
  /** 見るデスクトップアプリの名前。**覚えておく。** */
  readonly appName?: string;
  readonly onAppNameChange?: (name: string) => void;
  readonly onOperatorChange?: (handle: string) => void;
}

function liveColumn(root: HTMLElement): HTMLElement {
  const column = root.querySelector<HTMLElement>(`[data-column-id="${MAIN_COLUMN_ID}"]`);
  if (column === null) {
    throw new Error(`ライブビューのカラム（${MAIN_COLUMN_ID}）が画面に無い`);
  }
  return column;
}

/**
 * 選べるものを 1 行ずつ。
 *
 * **選んだ印は DOM に持たせる**（`aria-pressed`）。描き直して選び直させると、
 * 押した瞬間に選択が消える（実際にそうなった）。
 */
function pickList(
  doc: Document,
  items: readonly { value: string; label: string; sub?: string; title?: string }[],
  className: string,
  attribute: string,
  selected: string | undefined,
  onPick: () => void,
): HTMLElement {
  const list = doc.createElement('div');
  list.className = `${className}-list`;

  for (const item of items) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = className;
    button.dataset[attribute] = item.value;
    if (item.sub === undefined) {
      button.textContent = item.label;
    } else {
      // **札にする**（DESIGN.md「準備の札」）。名前と、その下に今の様子。
      const name = doc.createElement('span');
      name.className = 'pick-name';
      name.textContent = item.label;
      const sub = doc.createElement('span');
      sub.className = 'pick-sub';
      sub.textContent = item.sub;
      button.title = item.title ?? item.sub;
      button.append(name, sub);
    }
    button.setAttribute('aria-pressed', String(item.value === selected));
    button.addEventListener('click', () => {
      for (const sibling of list.querySelectorAll(`.${className}`)) {
        sibling.setAttribute('aria-pressed', String(sibling === button));
      }
      onPick();
    });
    list.append(button);
  }
  return list;
}

/** 止まった実行を、初めから出しておく数。 */
const RESUME_SHOWN = 3;

/**
 * **古い実行で画面を埋めない**（2026-10-21・実物の画面で見た）。
 *
 * 30 本近くが並び、「始める」が画面の外へ押し出されていた。
 * 新しいほうから 3 本だけ出し、残りは開く口から出す。**消さない**（続きから選べる道は残す）。
 */
function foldOlder(doc: Document, list: HTMLElement): HTMLElement[] {
  const older = [...list.children].slice(RESUME_SHOWN) as HTMLElement[];
  if (older.length === 0) return [];
  for (const item of older) item.hidden = true;

  const more = doc.createElement('button');
  more.type = 'button';
  more.className = 'setup-pick setup-resume-more';
  more.textContent = t('setup.resume.more', { count: String(older.length) });
  more.addEventListener('click', () => {
    for (const item of older) item.hidden = false;
    more.remove();
  });
  return [more];
}

/** シートのパスを、名前と場所に分ける。区切りが無ければ全部が名前。 */
export function splitPath(path: string): { label: string; sub: string } {
  const at = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return at < 0 ? { label: path, sub: '' } : { label: path.slice(at + 1), sub: path.slice(0, at) };
}

export type TargetKind = 'device' | 'web' | 'app';

const SVG = 'http://www.w3.org/2000/svg';

/** 札の絵。**飾りなので読ませない**（名前は文字で並ぶ）。線は文字色から作る。 */
const ICON_PATHS: Readonly<Record<TargetKind, readonly string[]>> = {
  device: [
    'M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z',
    'M10.5 18.5h3',
  ],
  web: [
    'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z',
    'M3 12h18',
    'M12 3c2.6 2.8 2.6 15.2 0 18M12 3c-2.6 2.8-2.6 15.2 0 18',
  ],
  app: [
    'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
    'M8 21h8M12 17v4',
  ],
};

function targetIcon(doc: Document, kind: TargetKind): Element {
  const svg = doc.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'setup-target-icon');
  for (const d of ICON_PATHS[kind]) {
    const path = doc.createElementNS(SVG, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/**
 * **見る相手の札**（DESIGN.md「準備の札」）。端末・ウェブ・デスクトップアプリを並べ、
 * **いまどれを見ることになっているか**を札の光りで出す（URL が入っていればウェブ、が優先の順）。
 */
function targetCard(doc: Document, kind: TargetKind, ...body: HTMLElement[]): HTMLElement {
  const card = doc.createElement('section');
  card.className = 'setup-target';
  card.dataset['kind'] = kind;
  const head = doc.createElement('div');
  head.className = 'setup-target-head';
  const name = doc.createElement('span');
  name.className = 'setup-target-name';
  name.textContent = t(`setup.target.${kind}`);
  const active = doc.createElement('span');
  active.className = 'setup-target-active';
  active.textContent = t('setup.target.active');
  head.append(targetIcon(doc, kind), name, active);
  card.append(head, ...body);
  return card;
}

/** 見ることになっている相手の種類。`lookingAt` の返りから決める（同じ順で決める）。 */
export function targetKindOf(lookingAt: string | undefined): TargetKind | undefined {
  if (lookingAt === undefined) return undefined;
  if (/^https?:\/\//.test(lookingAt)) return 'web';
  if (lookingAt.startsWith('app:')) return 'app';
  return 'device';
}

/** いま選ばれているもの。**画面に出ている印がそのまま答え。** */
function picked(column: HTMLElement, className: string, attribute: string): string | undefined {
  const found = column.querySelector<HTMLElement>(`.${className}[aria-pressed="true"]`);
  return found?.dataset[attribute];
}

/**
 * なぜ始められないのか。**押せないボタンは、理由まで出して初めて意味がある。**
 *
 * 2026-09-04、人が実物を開いたら、検証開始ボタンが押せなかった。
 * 保存されていたハンドルが 日本語のハンドルで、C45 の入口の検査が弾いていた。
 * **弾いたのは正しい。**出していなかったのは、弾いた理由のほう。
 */
function blockedReason(
  handle: string,
  serial: string | undefined,
  sheet: string | undefined,
): string | undefined {
  if (handle === '') return t('setup.blocked.operator.empty');
  // **日本語のハンドルは通る**（C53）。弾くのは空白・区切り・長すぎるものだけ。
  if (!isValidHandle(handle)) return t('setup.blocked.operator.bad');
  if (serial === undefined) return t('setup.blocked.device');
  if (sheet === undefined) return t('setup.blocked.sheet');
  return undefined;
}

export function renderSetup(
  root: HTMLElement,
  state: SetupState,
  options: RenderSetupOptions,
): void {
  const doc = root.ownerDocument;
  const column = liveColumn(root);
  column.querySelector('.setup')?.remove();
  if (state.phase === 'running') return;

  // 既定は 1 つ目。**1 台・1 枚しか無ければ、選ぶ手間を作らない。**
  // 人が自分で選んだものがあれば、そちらが優先。
  const defaultSerial = state.devices[0]?.serial;
  /**
   * 一覧に出すシート。**前に開いたものを先に並べる**（探索で届かない場所にあることが多い）。
   * 同じものを二重に並べない。
   */
  const sheets = [...new Set([...(options.recentSheets ?? []), ...state.sheets])];
  const defaultSheet = options.pickedSheet ?? sheets[0];

  const section = doc.createElement('div');
  section.className = 'setup';

  const title = doc.createElement('h3');
  title.className = 'setup-title';
  title.textContent = t('setup.title');

  const operatorHeading = doc.createElement('p');
  operatorHeading.className = 'setup-heading';
  operatorHeading.textContent = t('setup.operator');

  const operator = doc.createElement('input');
  operator.type = 'text';
  operator.className = 'setup-operator';
  operator.placeholder = t('setup.operator.placeholder');
  operator.value = options.operator ?? '';

  /**
   * ハンドルの規則。**証跡の schema が正本**（C18）で、そこは ASCII に限っている。
   * ここで通すと、5 件置き終わったあとの保存で落ちる
   * — 実際に人が実機で置いた 5 件が 2 回とも消えた（2026-09-04）。
   */
  const operatorRule = doc.createElement('p');
  operatorRule.className = 'setup-hint';
  operatorRule.textContent = t('setup.operator.rule');

  /**
   * ハンドル・端末・シートの状態を、画面の 3 箇所へ同時に反映する。
   * **押せるかどうか（ボタン）・規則を破っているか（印）・なぜ始まらないか（文）**を
   * 別々に更新すると、どれかが取り残される。
   */
  /**
   * ウェブページを見る口（Issue 015 / C54）。
   *
   * **配布物から使えないと意味がない。**`pnpm live:web` はターミナルの話で、
   * 実際に検証する人はアプリしか開かない。ここに URL を入れたら、そちらを見る。
   */
  const webUrl = doc.createElement('input');
  webUrl.type = 'text';
  webUrl.className = 'setup-web';
  webUrl.placeholder = t('setup.web.placeholder');
  webUrl.value = options.webUrl ?? '';
  const webHint = doc.createElement('p');
  webHint.className = 'setup-hint';
  webHint.textContent = t('setup.web');

  /**
   * デスクトップアプリ（Issue 016）。
   *
   * **配布物から選べないと意味がない。**`pnpm run:sheet:desktop` はターミナルの話で、
   * 実際に検証する人はアプリしか開かない。
   */
  const appName = doc.createElement('input');
  appName.type = 'text';
  appName.className = 'setup-web';
  appName.placeholder = t('setup.app.placeholder');
  appName.value = options.appName ?? '';
  appName.addEventListener('input', () => {
    reflect(operator.value.trim());
    options.onAppNameChange?.(appName.value.trim());
  });

  const appHint = doc.createElement('p');
  appHint.className = 'setup-hint';
  appHint.textContent = t('setup.app');

  /**
   * どのブラウザで見るか（人の求め・2026-09-06）。
   *
   * Chrome / Edge を選べて、検証に使ったブラウザの版も記録できるとよい、という要望。
   *
   * **同じ画面でも版が違えば結果が変わる。**選べて、証跡に残るようにする。
   */
  const browser = doc.createElement('select');
  browser.className = 'setup-browser';
  for (const [value, key] of [
    ['chrome', 'setup.browser.chrome'],
    ['edge', 'setup.browser.edge'],
    ['brave', 'setup.browser.brave'],
    ['opera', 'setup.browser.opera'],
    ['vivaldi', 'setup.browser.vivaldi'],
    // **エンジンが違う。**Firefox は BiDi、Safari は WebDriver（Issue 018）。
    ['firefox', 'setup.browser.firefox'],
    ['safari', 'setup.browser.safari'],
    ['other', 'setup.browser.other'],
  ] as const) {
    const option = doc.createElement('option');
    option.value = value;
    option.textContent = t(key);
    browser.append(option);
  }
  browser.value = options.browser ?? 'chrome';
  browser.addEventListener('change', () => options.onBrowserChange?.(browser.value));

  const browserLabel = doc.createElement('p');
  browserLabel.className = 'setup-hint';
  browserLabel.textContent = t('setup.browser');

  /**
   * 名前の無いブラウザ。**数え上げに行かない。**
   *
   * セキュリティソフトが出すブラウザは数えきれないし、増える。
   * **中身が Chromium なら、場所さえ分かれば動く**ので、指定できるようにする。
   */
  const browserPath = doc.createElement('input');
  browserPath.type = 'text';
  browserPath.className = 'setup-web';
  browserPath.placeholder = t('setup.browser.path.placeholder');
  browserPath.value = options.browserPath ?? '';
  browserPath.hidden = browser.value !== 'other';

  const browserPathHint = doc.createElement('p');
  browserPathHint.className = 'setup-hint';
  browserPathHint.textContent = t('setup.browser.path');
  browserPathHint.hidden = browserPath.hidden;

  browserPath.addEventListener('input', () => options.onBrowserPathChange?.(browserPath.value));
  browser.addEventListener('change', () => {
    // 「その他」を選んだときだけ、場所の欄を出す。**出しっぱなしにしない。**
    browserPath.hidden = browser.value !== 'other';
    browserPathHint.hidden = browserPath.hidden;
  });

  const lookingAt = (): string | undefined => {
    const url = webUrl.value.trim();
    // **URL が優先。**打ち込んだ人は、そちらを見たいと言っている。
    if (url !== '') return /^https?:\/\//.test(url) ? url : undefined;
    // 次にアプリ名。**`app:` を付けて、端末の serial と混ざらないようにする。**
    const app = appName.value.trim();
    if (app !== '') return `app:${app}`;
    // 人が選んだ端末。選んでいなければ、一覧の先頭。
    return picked(column, 'setup-device', 'serial') ?? defaultSerial;
  };

  const reflect = (handle: string): void => {
    // 準備中は、ボタンの文字（「準備しています…」）が理由を兼ねる。
    const reason =
      state.phase === 'starting' ? undefined : blockedReason(handle, lookingAt(), defaultSheet);
    start.disabled = state.phase === 'starting' || reason !== undefined;
    operatorRule.dataset['bad'] = handle !== '' && !isValidHandle(handle) ? 'true' : 'false';
    // **いまどれを見るか**を札の光りで出す。URL を消せば端末へ戻る、が目で分かる。
    const kind = targetKindOf(lookingAt());
    for (const card of section.querySelectorAll<HTMLElement>('.setup-target')) {
      card.dataset['active'] = String(card.dataset['kind'] === kind);
    }
    blocked.textContent = reason ?? '';
    // **空の行を置かない。**理由が無いときに間だけが空くのは、何かを見落とした形に見える。
    if (reason === undefined) blocked.remove();
    else section.append(blocked);
  };

  operator.addEventListener('input', () => {
    const handle = operator.value.trim();
    reflect(handle);
    options.onOperatorChange?.(handle);
  });

  // URL を打っている最中も、押せるかどうかを合わせる。**打ち終わるまで黙らない。**
  webUrl.addEventListener('input', () => {
    reflect(operator.value.trim());
    options.onWebUrlChange?.(webUrl.value.trim());
  });

  const deviceHeading = doc.createElement('p');
  deviceHeading.className = 'setup-heading';
  deviceHeading.textContent = t('setup.device');

  const sheetHeading = doc.createElement('p');
  sheetHeading.className = 'setup-heading';
  sheetHeading.textContent = t('setup.sheet');

  /**
   * **鑑賞モード**（2026-09-11・人の指示）。
   *
   * 人は画面を眺めて、AI のテストを見守る使い方。
   *
   * **既定は今までどおり**（押すまで進まない）。押さなくても進むのは、
   * 選んだ人が分かっていて選んだときだけにする。
   */
  const watchLabel = doc.createElement('label');
  watchLabel.className = 'setup-watch-label';
  const watch = doc.createElement('input');
  watch.type = 'checkbox';
  watch.className = 'setup-watch';
  const watchText = doc.createElement('span');
  watchText.textContent = t('setup.watch');
  watchLabel.append(watch, watchText);

  /**
   * **録画する**（2026-11-07・人の指摘）。
   *
   * 1 件ごとに `screen.webm` が証跡に残る。**ffmpeg が無ければ絵だけ残り**、
   * 証跡には「持っていない」と書かれる（入口では確かめない。実行側が言う）。
   */
  const recordLabel = doc.createElement('label');
  recordLabel.className = 'setup-watch-label';
  const record = doc.createElement('input');
  record.type = 'checkbox';
  record.className = 'setup-record';
  const recordText = doc.createElement('span');
  recordText.textContent = t('setup.record');
  recordLabel.append(record, recordText);

  /**
   * **途中で止まった検証**（2026-09-12・人の指示）。
   *
   * 選ぶと、**その実行に足す。**シートは実行が覚えているので、人は選び直さない。
   * **どこまで人が見て置いたか**を添える —— 選ぶときに、いちばん知りたいのがそこ。
   */
  const resumableSheets = new Map((state.resumable ?? []).map((r) => [r.runId, r.sheetPath]));
  const resumeList =
    state.resumable === undefined || state.resumable.length === 0
      ? undefined
      : pickList(
          doc,
          state.resumable.map((r) => ({
            value: r.runId,
            // **どのシートの続きかを大きく**（2026-10-21）。実行 ID と置いた数はその下に小さく。
            label: splitPath(r.sheetPath).label,
            sub: t('setup.resume.item', {
              runId: r.runId,
              placed: String(r.placed),
              cases: String(r.cases),
            }),
            title: r.sheetPath,
          })),
          'setup-resume',
          'runId',
          undefined,
          () => reflect(operator.value.trim()),
        );

  /**
   * **1 本走らせたあと、入口へ戻れる**（外部レビュー meta-taro/git-qa#5）。
   *
   * それまで入口は `running` のまま戻らず、**立て直すまで次を受け取れなかった。**
   * 終わったことを出して、そのまま次を選べるようにする。
   */
  const finished =
    state.phase === 'done'
      ? (() => {
          const note = doc.createElement('p');
          note.className = 'setup-finished';
          note.textContent = t('setup.finished');
          return note;
        })()
      : undefined;

  const start = doc.createElement('button');
  start.type = 'button';
  start.className = 'setup-start';
  start.textContent = state.phase === 'starting' ? t('setup.starting') : t('setup.start');

  /**
   * 押せない理由。**選べていないなら押させない**が、黙って死んだボタンにはしない。
   * **誰が置いたか分からない証跡を作らない**ので、規則に合わないハンドルもここで止める
   * （通すと、置き終わったあとの保存で落ちる）。
   */
  const blocked = doc.createElement('p');
  blocked.className = 'setup-blocked';

  start.addEventListener('click', () => {
    const serial = lookingAt();
    // **続きからが選ばれていれば、シートはその実行のもの。**人に選び直させない。
    const resume = picked(column, 'setup-resume', 'runId');
    const sheetPath =
      (resume === undefined ? undefined : resumableSheets.get(resume)) ??
      picked(column, 'setup-sheet', 'path') ??
      options.pickedSheet;
    const handle = operator.value.trim();
    if (serial === undefined || sheetPath === undefined || !isValidHandle(handle)) return;
    options.onStart({
      serial,
      sheetPath,
      operator: handle,
      browser: browser.value,
      ...(browser.value === 'other' && browserPath.value.trim() !== ''
        ? { browserPath: browserPath.value.trim() }
        : {}),
      ...(watch.checked ? { watch: true as const } : {}),
      ...(record.checked ? { record: true as const } : {}),
      ...(resume === undefined ? {} : { resume }),
    });
  });

  section.append(
    title,
    // **終わったことを、いちばん上に出す。**次を選ぶ前に目に入る所。
    ...(finished === undefined ? [] : [finished]),
    operatorHeading,
    operator,
    operatorRule,
    deviceHeading,
  );

  const devicesBox = doc.createElement('div');
  devicesBox.className = 'setup-target-body';
  if (state.devices.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'setup-empty';
    /**
     * **数えられなかったのか、1 つも繋がっていないのかを分ける**（2026-09-12）。
     *
     * `adb` が入っていない機械では、端末は 1 つも出ない。それ自体は普通のことで、
     * **ウェブだけ見るなら URL を入れて進める。**ところが「USB で繋ぐか…」としか
     * 出ないので、**入っていない道具を探しに行かせてしまう。**
     */
    empty.textContent =
      state.deviceError === undefined
        ? t('setup.device.none')
        : t('setup.device.failed', { reason: state.deviceError });
    devicesBox.append(empty);
  } else {
    devicesBox.append(
      pickList(
        doc,
        state.devices.map((d) => ({
          value: d.serial,
          label: d.serial,
          // `device` は adb の「使える」。**それ以外（unauthorized 等）は、その語のまま出す。**
          sub: d.state === 'device' ? t('setup.device.ready') : d.state,
        })),
        'setup-device',
        'serial',
        defaultSerial,
        () => reflect(operator.value.trim()),
      ),
    );
  }

  const targets = doc.createElement('div');
  targets.className = 'setup-targets';
  targets.append(
    targetCard(doc, 'device', devicesBox),
    targetCard(doc, 'web', webUrl, webHint, browser, browserLabel, browserPath, browserPathHint),
    targetCard(doc, 'app', appName, appHint),
  );
  section.append(targets, sheetHeading);

  // **自分で選んだものも一覧に出す。**選んだのに画面に出ないと、選べたのか分からない。
  const listed =
    options.pickedSheet === undefined || sheets.includes(options.pickedSheet)
      ? sheets
      : [options.pickedSheet, ...sheets];

  if (listed.length === 0) {
    const empty = doc.createElement('p');
    empty.className = 'setup-empty';
    empty.textContent = t('setup.sheet.none');
    section.append(empty);
  } else {
    section.append(
      pickList(
        doc,
        // **名前を大きく、場所を小さく。**同じ名前のシートは場所で見分ける。
        listed.map((path) => ({ value: path, ...splitPath(path) })),
        'setup-sheet',
        'path',
        defaultSheet,
        () => {},
      ),
    );
  }

  if (options.onPickSheet !== undefined) {
    const pick = doc.createElement('button');
    pick.type = 'button';
    pick.className = 'setup-pick';
    pick.textContent = t('setup.pick');
    pick.addEventListener('click', () => options.onPickSheet?.());
    section.append(pick);
  }

  if (resumeList !== undefined) {
    const heading = doc.createElement('p');
    heading.className = 'setup-heading';
    heading.textContent = t('setup.resume');
    const note = doc.createElement('p');
    note.className = 'setup-note';
    note.textContent = t('setup.resume.note');
    section.append(heading, note, resumeList, ...foldOlder(doc, resumeList));
  }

  section.append(watchLabel, recordLabel, start);

  // **保存済みの値を戻したときも印を立てる。**打ち始めるまで黙っていては遅い。
  // 組み上がってから当てるので、理由の行はボタンの下に入る。
  reflect((options.operator ?? '').trim());

  if (state.error !== undefined) {
    // 黙って戻さない。**なぜ始まらなかったのかが人に見えなくなる。**
    const failed = doc.createElement('p');
    failed.className = 'setup-error';
    failed.textContent = t('setup.failed', { message: state.error });
    section.append(failed);
  }

  /**
   * **新しい版が出ていることを言う**（2026-09-18）。
   *
   * 2 日で 10 本出した。**受け取る側は、出たことを知る手段を持っていなかった。**
   * **勝手に入れ替えない。**出ていることを言うだけで、入れるかは人が決める。
   */
  if (state.update !== undefined) {
    section.append(...updateNotice(doc, state.update.version, options));
  } else if (state.upToDate === true) {
    // **確かめた上で最新なら、そう言う**（2026-11-10）。
    // 黙っていると「聞きに行けなかった」と見分けがつかず、「更新があるか分からない」になる。
    const said = doc.createElement('p');
    said.className = 'setup-uptodate';
    said.textContent = t('setup.upToDate');
    section.append(said);
  }

  // **版は、人が報告へ書き写せる所に置く**（2026-09-18）。
  // 分からないときは出さない —— 空の欄は「版が消えた」ように見える。
  const release = options.release?.trim();
  if (release !== undefined && release !== '') {
    const said = doc.createElement('p');
    said.className = 'setup-release';
    said.textContent = t('setup.release', { version: release });
    section.append(said);
  }

  column.querySelector('.column-placeholder')?.remove();
  column.querySelector('.onboarding')?.remove();
  column.append(section);
}

/**
 * **新しい版のお知らせ**（2026-09-18・C71 → 2026-12-13・C124）。
 *
 * アプリの中から入れられる（`onInstallUpdate` が在る）なら「入れて再起動する」。
 * 押したら進み具合を出し、終われば再起動して戻らない。入れられなかったら理由を出して、
 * **配布ページを開くボタンに替える**（黙って元に戻すと、押した人には何も起きなかったように見える）。
 *
 * 入れる口が無ければ、いままでどおり配布ページを OS のブラウザへ渡す
 * （**アプリの窓からは外へ出られない** —— CSP は `'self'` のみ。ふつうのリンクは押しても何も起きない）。
 */
function updateNotice(doc: Document, version: string, options: RenderSetupOptions): HTMLElement[] {
  const button = doc.createElement('button');
  button.type = 'button';
  button.className = 'setup-update';
  const install = options.onInstallUpdate;

  const openDownloads = (): void => {
    button.textContent = t('setup.update', { version });
    button.onclick = () => options.onDownloads?.();
  };
  if (install === undefined) {
    openDownloads();
    return [button];
  }

  const progress = doc.createElement('p');
  progress.className = 'setup-update-progress';
  progress.hidden = true;
  const show = (said: string): void => {
    progress.hidden = false;
    progress.textContent = said;
  };
  const report = (state: InstallProgress): void => {
    if (state.kind === 'downloading') {
      const percent = downloadPercent(state);
      show(
        percent === undefined
          ? t('setup.update.downloading')
          : t('setup.update.downloadingPercent', { percent: String(percent) }),
      );
    } else if (state.kind === 'installing') {
      show(t('setup.update.installing'));
    } else if (state.kind === 'failed') {
      show(t('setup.update.failed', { reason: state.reason }));
    }
  };

  button.textContent = t('setup.update.install', { version });
  button.onclick = () => {
    // **二度押せない。**取り込みが 2 本走ると、どちらが入るか分からない。
    button.disabled = true;
    show(t('setup.update.downloading'));
    install(report)
      .then(() => undefined)
      .catch((error: unknown) => {
        report({ kind: 'failed', reason: error instanceof Error ? error.message : String(error) });
        button.disabled = false;
        openDownloads();
      });
  };
  return [button, progress];
}
