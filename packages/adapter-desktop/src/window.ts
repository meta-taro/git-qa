/**
 * 見る窓を決めて、撮る（C55 / Issue 016）。
 *
 * **見るほうは段が要らない。**どのアプリでも同じ手で撮れる
 * （実測 2026-09-06: 118 ms / 枚・約 8.5 fps・737 KB / 枚）。
 * 段が要るのは**触るほう**だけ（`ax.ts` → `ocr.ts` → 座標）。
 */

/** 窓 1 つ。位置と大きさは、絵の中の座標を画面の座標へ戻すのに要る。 */
export interface WindowRef {
  readonly id: number;
  /** 窓を持っているプロセスの番号。**押すときの宛先**（前面に出さずに届ける）。 */
  readonly pid: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /**
   * **同じ名前の窓が、画面にいくつ在るか**（2026-09-24・実物で踏んだ）。
   *
   * 2 つ以上あると `CGWindowList` は**前にあるほう**を先に返すので、
   * **前後が入れ替わるたびに、見る窓が変わる。**
   * 黙って選ばないために数えて持つ。**古い返りには無いので 1 とみなす。**
   */
  readonly sameName: number;
}

/**
 * 窓の番号と位置を聞く JXA。
 *
 * **アプリ名をそのまま埋め込まない**（product-baseline §21）。`JSON.stringify` で閉じる。
 * これなら `計算機` のような日本語の名前も落とさずに渡せる。
 *
 * `kCGWindowListOptionOnScreenOnly`（1）は**手前から奥の順**で返るので、最初の 1 つが最前面。
 * `kCGWindowLayer === 0` で普通の窓だけに絞る（メニューバー・Dock・影を掴まない）。
 */
export function windowScript(app: string): string {
  return [
    'ObjC.bindFunction("CGWindowListCopyWindowInfo", ["id", ["unsigned int", "unsigned int"]]);',
    `var want = ${JSON.stringify(app)};`,
    'var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(1, 0));',
    'var hit = list.filter(function (w) {',
    '  return w.kCGWindowOwnerName === want && w.kCGWindowLayer === 0',
    '    && w.kCGWindowBounds.Width > 1 && w.kCGWindowBounds.Height > 1;',
    '});',
    'hit[0]',
    '  ? [hit[0].kCGWindowNumber, hit[0].kCGWindowOwnerPID, hit[0].kCGWindowBounds.X,',
    '     hit[0].kCGWindowBounds.Y, hit[0].kCGWindowBounds.Width, hit[0].kCGWindowBounds.Height,',
    // **同じ名前の窓がいくつ在るか**（2026-09-24）。黙って前の窓を選ばないため。
    '     hit.length].join(", ")',
    '  : "missing value";',
  ].join('\n');
}

/**
 * **画面に出ていない窓も数える** JXA。
 *
 * `windowScript` は `kCGWindowListOptionOnScreenOnly`（1）なので、
 * **別のデスクトップ（Space）に居る・最小化されている・フルスクリーンの裏**では
 * 何も返らない。そこで「閉じられた」と言うと、人は閉じていない窓を探しに行く。
 * 2026-09-07、ライブビューを押しても動かず、ログにこれが 16 回並んだ。
 */
export function anyWindowScript(app: string): string {
  return [
    'ObjC.bindFunction("CGWindowListCopyWindowInfo", ["id", ["unsigned int", "unsigned int"]]);',
    `var want = ${JSON.stringify(app)};`,
    // 0 = 全部（1 は「いま画面に出ているものだけ」）
    'var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(0, 0));',
    'String(list.filter(function (w) {',
    '  return w.kCGWindowOwnerName === want && w.kCGWindowLayer === 0',
    '    && w.kCGWindowBounds.Width > 1 && w.kCGWindowBounds.Height > 1;',
    '}).length);',
  ].join('\n');
}

/**
 * 窓が取れなかったときの言い分。**「無い」と「見えていない」を分ける。**
 */
export function missingWindowMessage(app: string, elsewhere: number): string {
  if (elsewhere > 0) {
    return (
      `${app} の窓はあるが、いま画面に出ていない。` +
      '別のデスクトップ（Space）に居る・最小化されている・フルスクリーンの裏、のどれか。' +
      `git-qa の画面と ${app} を、同じデスクトップに並べて置く。`
    );
  }
  return (
    `窓が見つからない: ${app}。アプリを起動して、窓を出してから始める` +
    '（名前は窓の持ち主のもの。「情報を見る」の名前とは違うことがある）'
  );
}

/**
 * 前面が目的のアプリかを確かめる。**押す直前の最後の関門。**
 *
 * 窓の一覧（`occludedBy`）だけでは足りなかった。
 * 2026-09-07、一覧が「相手が手前」と答えた点を押したのに、
 * 実際には Google Chrome のツールバーと warifu の窓を押していた。
 */
export function notFrontmost(app: string, frontmost: string): string | undefined {
  const front = frontmost.trim();
  if (front === '') return `いま前面に居るアプリが分からないので押さない（目的は ${app}）`;
  if (front === app) return undefined;

  return `${app} を前面に出せなかった（いま前面に居るのは ${front}）。押すと別のアプリが受け取る`;
}

/** `217, 1398, 100, 50, 800, 600` を読む。**当て推量で撮らない**ので、読めなければ undefined。 */
export function parseWindow(stdout: string): WindowRef | undefined {
  const numbers = stdout
    .trim()
    .split(',')
    .map((part) => Number(part.trim()));
  // 6 つ（古い返り）でも 7 つ（窓の数つき）でも読む。
  if (numbers.length < 6 || numbers.length > 7 || numbers.some((n) => !Number.isFinite(n))) {
    return undefined;
  }

  const [id, pid, x, y, width, height, counted] = numbers as [
    number,
    number,
    number,
    number,
    number,
    number,
    number | undefined,
  ];
  // 大きさの無い窓は撮れない（畳まれている・出来かけ）。持ち主が分からなければ押せない。
  if (id <= 0 || pid <= 0 || width <= 0 || height <= 0) return undefined;
  const sameName = counted !== undefined && counted >= 1 ? counted : 1;
  return { id, pid, x, y, width, height, sameName };
}

/**
 * `-x` 無音・`-o` 影なし・`-t jpg`・`-l` **窓そのもの**を撮る。
 *
 * **`-R x,y,w,h`（画面の四角）を使わない。**2026-09-04、`app_screenshot` が四角で撮っていて、
 * 手前に重なった別アプリが写った。**同じ間違いをここで繰り返さない。**
 */
export function captureArgs(
  windowId: number,
  path: string,
  format: 'jpg' | 'png' = 'jpg',
): string[] {
  return ['-x', '-o', '-t', format, '-l', String(windowId), path];
}

/**
 * **同じ名前の窓が 2 つ以上あるときの言い分**（2026-09-24・実物で踏んだ）。
 *
 * `CGWindowList` は**前にあるほう**を先に返すので、**前後が入れ替わるたびに
 * 見る窓が変わる。**実際に起きたのは —— 枠が一瞬で消える、映像の中でアプリが
 * 下へずれて白い帯が出る、押しても効かない。**どれも「別の窓を見ていた」だった。**
 *
 * **黙って前の窓を選ばない。**どちらを見るか決められないのだから、そう言う。
 */
export function tooManyWindowsMessage(app: string, count: number): string {
  return (
    `${app} の窓が ${String(count)} 個あるので、どれを見るか決められない。` +
    '**前にあるほうが選ばれる**ので、窓を切り替えるたびに見る相手が変わる。' +
    '**使わないほうを閉じて、1 つにしてから走らせる**'
  );
}

/**
 * **題でその窓を選ぶ** JXA（2026-12-16・12 月の改善案の束 E）。
 *
 * `「設定」の窓を前に出す` のため。`windowScript` と同じ形で返す（最後の数は**題を含む窓の数**）。
 * 題は「含む」で探す —— mac の窓の題は「設定 — メモ」のように後ろが付くことがある。
 * 窓の題（`kCGWindowName`）を読むには画面収録の許可が要るが、撮るのに同じ許可が要るので、
 * ここで新しく増える許可は無い。
 */
export function windowByTitleScript(app: string, title: string): string {
  return [
    'ObjC.bindFunction("CGWindowListCopyWindowInfo", ["id", ["unsigned int", "unsigned int"]]);',
    `var want = ${JSON.stringify(app)};`,
    `var title = ${JSON.stringify(title)};`,
    'var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(1, 0));',
    'var hit = list.filter(function (w) {',
    '  return w.kCGWindowOwnerName === want && w.kCGWindowLayer === 0',
    '    && w.kCGWindowBounds.Width > 1 && w.kCGWindowBounds.Height > 1',
    '    && String(w.kCGWindowName || "").indexOf(title) >= 0;',
    '});',
    'hit[0]',
    '  ? [hit[0].kCGWindowNumber, hit[0].kCGWindowOwnerPID, hit[0].kCGWindowBounds.X,',
    '     hit[0].kCGWindowBounds.Y, hit[0].kCGWindowBounds.Width, hit[0].kCGWindowBounds.Height,',
    '     hit.length].join(", ")',
    '  : "missing value";',
  ].join('\n');
}

/** いま画面に出ている、そのアプリの窓の題を 1 行ずつ返す JXA（題の無い窓は空行）。 */
export function windowTitlesScript(app: string): string {
  return [
    'ObjC.bindFunction("CGWindowListCopyWindowInfo", ["id", ["unsigned int", "unsigned int"]]);',
    `var want = ${JSON.stringify(app)};`,
    'var list = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(1, 0));',
    'list.filter(function (w) {',
    '  return w.kCGWindowOwnerName === want && w.kCGWindowLayer === 0',
    '    && w.kCGWindowBounds.Width > 1 && w.kCGWindowBounds.Height > 1;',
    '}).map(function (w) { return String(w.kCGWindowName || ""); }).join("\\n");',
  ].join('\n');
}

/** `windowTitlesScript` の返りを読む。題の無い窓（空行）は数えない。 */
export function parseTitles(stdout: string): string[] {
  return stdout
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

/**
 * **その窓を前に出す** JXA。**アプリ全体を前面に出さない**（`activate` しない）——
 * 人の作業の上で走るので、焦点を奪わない。持ち主の番号で process を選び、
 * 題を含む最初の窓に `AXRaise` を掛ける（同じアプリの中で、その窓が手前になる）。
 */
export function raiseWindowScript(pid: number, title: string): string {
  return [
    'var se = Application("System Events");',
    `var proc = se.processes.whose({ unixId: ${String(Math.trunc(pid))} })[0];`,
    `var title = ${JSON.stringify(title)};`,
    'var wins = proc.windows().filter(function (w) { return String(w.name()).indexOf(title) >= 0; });',
    'if (wins.length === 0) throw new Error("no window");',
    'wins[0].actions.byName("AXRaise").perform();',
    '"ok";',
  ].join('\n');
}

/** その題の窓が無いときの言い分。**いま出ている窓の題を並べる**（打ち間違いがすぐ分かる）。 */
export function missingTitledWindowMessage(
  app: string,
  title: string,
  titles: readonly string[],
): string {
  if (titles.length === 0) {
    return `${app} の「${title}」の窓が見つからない（いま ${app} の窓は 1 つも出ていない）`;
  }
  return (
    `${app} の「${title}」の窓が見つからない。いま出ている窓の題: ` +
    titles.map((t) => `「${t}」`).join('・') +
    '（題は「含む」で探す。別のデスクトップ（Space）に居る窓は見えない）'
  );
}

/** 同じ題を含む窓が 2 つ以上あるときの言い分。**黙って前の窓を選ばない**のは、題で選ぶときも同じ。 */
export function tooManyTitledWindowsMessage(app: string, title: string, count: number): string {
  return (
    `${app} の「${title}」を含む題の窓が ${String(count)} 個あるので、どれを見るか決められない。` +
    '題をもっと長く書くか、使わないほうを閉じる'
  );
}
