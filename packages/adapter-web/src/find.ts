import type { ElementKind, Box, FieldBoxes } from '@git-qa/core';

/**
 * 画面の文字から、触る場所を決める（Issue 015）。
 *
 * 実物の検証シートは「**「保存」をクリックする**」と書く。座標では書かない。
 * 2026-09-06、見本のシートが 3 件目でここに当たって止まった。
 *
 * **見えているものだけを見る。**`display: none` の要素を押すと、何も起きないのに
 * 「押した」ことになる。検証の道具でいちばん高くつくのは、偽の合格。
 */

/**
 * ページの中で走らせる文を組み立てる。
 *
 * **探す文字をそのまま埋め込まない**（product-baseline §21）。閉じられると、
 * その先がページの中で走る別の命令になる。`JSON.stringify` で閉じる。
 *
 * 探し方の順番。**先に当たったものを使う。**
 * 1. 名乗り（`aria-label` / `placeholder` / `value` / `title`）が完全に一致
 * 2. 読める文字が完全に一致
 * 3. 読める文字に含まれる（**いちばん内側**の要素。親を押すと別の所が反応する）
 * 4. **名乗りに含まれる**（外部レビュー meta-taro/git-qa#28）。画面に文字が出ていない部品は
 *    名乗りでしか指せず、その名乗りは合成された 1 本（`2026-09-20 定休日`）のことが多い
 */
/**
 * **要素の種類を見分ける**（ページの中で走る文）。押すとき（`findElementScript`）と
 * 字を除くとき（`screenTextExceptScript`）で**同じ見分け**を使う —— 別々に書くと、押せるのに除けない種類が出る。
 */
const KIND_OF_JS = `const kindOf = (el) => {
    const r = (el.getAttribute('role') || '').toLowerCase();
    const t = el.tagName.toLowerCase();
    if (t === 'button' || r === 'button') return 'button';
    if (t === 'input' && ['submit', 'button', 'reset'].includes(el.type)) return 'button';
    if ((t === 'a' && el.hasAttribute('href')) || r === 'link') return 'link';
    if (r === 'menuitem' || r === 'menuitemcheckbox' || r === 'menuitemradio') return 'menuitem';
    if (r === 'tab') return 'tab';
    if ((t === 'input' && el.type === 'checkbox') || r === 'checkbox' || r === 'switch') return 'checkbox';
    if (t === 'td' || t === 'th' || ['gridcell', 'cell', 'columnheader', 'rowheader'].includes(r)) return 'cell';
    return null;
  };`;

export function findElementScript(ref: string, kind?: ElementKind, match?: 'prefix'): string {
  const want = JSON.stringify(ref);
  return `(() => {
  const want = ${want};
  // **名前の頭で探す**（2026-12-14）。1 つに決まるときだけ押す（2 つ以上は候補を返して止まる）。
  const byPrefix = ${match === 'prefix' ? 'true' : 'false'};
  /**
   * **種類つきで押す**（meta-taro/git-qa#42）。\`「開く」ボタンをクリックする\` と書いたときだけ付く。
   * **その種類のものだけ**を候補にする。名前が同じ見出しや窓を押さない。
   */
  const kind = ${JSON.stringify(kind ?? null)};
  ${KIND_OF_JS}
  const seen = [];
  for (const el of document.querySelectorAll('*')) {
    if (kind !== null && kindOf(el) !== kind) continue;
    const box = el.getBoundingClientRect();
    // 見えているものだけ。隠れた要素を押すと、何も起きないのに押したことになる。
    if (box.width <= 0 || box.height <= 0) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.opacity === '0') continue;

    const labels = [
      el.getAttribute('aria-label'),
      el.getAttribute('placeholder'),
      el.getAttribute('title'),
      el.value,
    ].filter((v) => typeof v === 'string' && v.trim() !== '');
    const text = (el.innerText || el.textContent || '').trim();
    const children = el.children.length;

    /**
     * **押せるものかどうか**（外部レビュー meta-taro/git-qa#41）。
     *
     * 同じ文字が**カードの見出し**（押せない）と**送信ボタン**（押せる）の
     * 2 箇所にある画面で、**見出しに当たっていた。**
     * 押しても何も起きないのに、**手順は成功として記録されていた。**
     *
     * シートに「「保存」をクリックする」と書く人は、**押せるものを指している。**
     */
    const role = (el.getAttribute('role') || '').toLowerCase();
    const tag = el.tagName.toLowerCase();
    const pressable =
      tag === 'button' ||
      tag === 'summary' ||
      (tag === 'a' && el.hasAttribute('href')) ||
      (tag === 'input' && ['submit', 'button', 'reset', 'checkbox', 'radio'].includes(el.type)) ||
      tag === 'select' ||
      tag === 'textarea' ||
      (tag === 'input') ||
      role === 'button' ||
      role === 'link' ||
      role === 'tab' ||
      role === 'menuitem' ||
      role === 'option' ||
      role === 'checkbox' ||
      role === 'radio' ||
      typeof el.onclick === 'function' ||
      el.hasAttribute('onclick');

    /**
     * **押せない状態のもの**（#41 の提案 2）。
     *
     * **押していないのに手順が成功として残る**のが、この道具がいちばんやってはいけない形。
     * 候補から外し、**そればかりだったときは、そう言って止める。**
     */
    const blocked =
      el.disabled === true ||
      el.getAttribute('aria-disabled') === 'true' ||
      style.pointerEvents === 'none';

    seen.push({ el, box, labels: labels.map((v) => v.trim()), text, children, pressable, blocked });
  }

  /**
   * 触る前に、見える所へ運ぶ。
   *
   * **画面の外にあるものは押せない。**データが増えて下へ流れた要素は、
   * 位置は返るのに、その座標を押しても何も起きない（画面の外なので）。
   * 運んでから測り直す。
   */
  const point = (hit) => {
    if (!hit) return null;
    // **一瞬で運ぶ。**ページが scroll-behavior: smooth だと、運ぶ途中の位置を測って外れる
    // （広い幅では運ばないので、狭い幅でだけ「押しても移らない」になった）。
    hit.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const box = hit.el.getBoundingClientRect();
    // **大きさも返す**（2026-09-24）。枠で囲むのに要る —— 中心だけでは描けない。
    return {
      x: box.left + box.width / 2,
      y: box.top + box.height / 2,
      width: box.width,
      height: box.height,
    };
  };

  /**
   * **押せるものを先に**（#41）。
   *
   * 「いちばん内側」は**入れ子の話**で、**押せるかどうかの前に置くものではなかった。**
   * 見出しもボタンも子を持たなければ children は同じ 0 なので、
   * **文書に先に出てくるほう（見出し）が勝っていた。**
   *
   * **押せない状態のものは、この時点で外す**（候補にしない）。
   */
  const inner = (a, b) => a.children - b.children;
  const smaller = (a, b) => a.box.width * a.box.height - b.box.width * b.box.height;
  // 同じ種類の候補どうしの順位。内側・小さいほう（#28 で決めたこと）。
  const ranked = (list) => list.slice().sort((a, b) => inner(a, b) || smaller(a, b));

  /**
   * 段ごとの選び方（2026-09-24 に実物で踏んで作り直した）。
   *
   * 1. 押せる ＆ 塞がっていない  → 押す
   * 2. 押せる ＆ 塞がっている    → 押さない。**塞がっていると言う**
   * 3. 押せない ＆ 塞がっていない → 押す（文字しか無い相手はここ）
   *
   * **2 で 3 へ落ちてはいけない。**落ちると、**ボタンが disabled のときに見出しを押して
   * 「成功」にする** —— #41 が言っている形を、直した側で作ることになる。
   */
  const pick = (list) => {
    const openPress = ranked(list.filter((h) => h.pressable && !h.blocked));
    if (openPress.length > 0) return point(openPress[0]);
    if (list.some((h) => h.pressable && h.blocked)) return { disabledOnly: true };
    const plain = ranked(list.filter((h) => !h.blocked));
    return plain.length > 0 ? point(plain[0]) : null;
  };

  if (byPrefix) {
    const squeeze = (v) => String(v).replace(/\\s+/g, '');
    const head = squeeze(want);
    const nameOf = (h) =>
      squeeze(h.text).startsWith(head) ? h.text : (h.labels.find((v) => squeeze(v).startsWith(head)) || '');
    const hits = seen.filter((h) => nameOf(h) !== '');
    const names = [...new Set(hits.map(nameOf))];
    if (names.length > 1) return { ambiguous: names.slice(0, 8) };
    return pick(hits);
  }

  // 1. 名乗りが完全に一致
  const byLabel = pick(seen.filter((h) => h.labels.includes(want)));
  if (byLabel) return byLabel;

  // 2. 読める文字が完全に一致
  const exact = pick(seen.filter((h) => h.text === want));
  if (exact) return exact;

  // 3. 含まれる
  const partial = pick(seen.filter((h) => h.text.includes(want)));
  if (partial) return partial;

  /**
   * 4. 名乗りに含まれる（外部レビュー meta-taro/git-qa#28）。
   *
   * **画面に文字が出ていない部品は、名乗りでしか指せない。**そしてその名乗りは
   * たいてい合成された 1 本（例: 2026-09-20 定休日）なので、**完全一致では当たらない。**
   * 並べ方は 3 段目と同じ（内側・小さいほう）。
   */
  const byLabelPartial = pick(seen.filter((h) => h.labels.some((v) => v.includes(want))));
  if (byLabelPartial) return byLabelPartial;

  return null;
})()`;
}

/**
 * **押せる名前を並べる**（2026-09-19・MCP 拡充）。
 *
 * `element_tap` は名前で押せるのに、**どんな名前が在るかを知る口が無かった。**
 * AI は画面の文字を読んで推し量るしかなく、外れると `missingElementMessage` で止まる。
 *
 * **契約は 1 つ。ここに並んだものは、そのまま `element_tap` に渡せる。**
 * だから `findElementScript` と**同じ集め方**にしてある（見えているものだけ）。
 *
 * **上限を持つ。**画面 1 枚で数千返すと、AI が読めないうえに文脈を食う。
 */
export function listElementsScript(limit = 120): string {
  return `(() => {
  const names = [];
  const push = (v) => {
    if (typeof v !== 'string') return;
    const said = v.trim();
    // **長すぎるものは名前として使えない**（そのまま渡しても一致しない）。
    if (said === '' || said.length > 60) return;
    if (!names.includes(said)) names.push(said);
  };

  for (const el of document.querySelectorAll('*')) {
    const box = el.getBoundingClientRect();
    // 見えているものだけ。隠れた要素を押すと、何も起きないのに押したことになる。
    if (box.width <= 0 || box.height <= 0) continue;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.opacity === '0') continue;

    // 名乗り（探すときの 1 段目・4 段目）。
    push(el.getAttribute('aria-label'));
    push(el.getAttribute('placeholder'));
    push(el.getAttribute('title'));
    push(el.value);

    /**
     * 読める文字（探すときの 2 段目）。**いちばん内側だけ**を並べる ——
     * 親の文字は子の文字を全部含むので、そのまま入れると同じ名前が何段も出る。
     */
    if (el.children.length === 0) push(el.innerText || el.textContent);
  }
  return names.slice(0, ${String(limit)});
})()`;
}

/**
 * 返ってきた名前を読む。**当て推量で押させない**ので、文字でないものは落とす。
 *
 * **「無い」と「読めない」を混ぜないのは呼ぶ側**（ここは空を返すだけ）。
 */
export function parseElementNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const said of value) {
    if (typeof said !== 'string') continue;
    const name = said.trim();
    if (name !== '' && !out.includes(name)) out.push(name);
  }
  return out;
}

export interface FoundPoint {
  readonly x: number;
  readonly y: number;
  /** 見つけたものの大きさ。**枠で囲むのに要る。**古い返りには無い。 */
  readonly width?: number;
  readonly height?: number;
}

/** 返ってきた位置を読む。**当て推量で触らない**ので、読めなければ undefined。 */
export function parseFoundPoint(value: unknown): FoundPoint | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const point = value as { x?: unknown; y?: unknown };
  if (typeof point.x !== 'number' || typeof point.y !== 'number') return undefined;
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return undefined;

  const size = value as { width?: unknown; height?: unknown };
  const box =
    typeof size.width === 'number' &&
    typeof size.height === 'number' &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height)
      ? { width: Math.round(size.width), height: Math.round(size.height) }
      : {};
  return { x: Math.round(point.x), y: Math.round(point.y), ...box };
}

/**
 * 見つからなかったときの言い分（外部レビュー meta-taro/git-qa#28）。
 *
 * > 落ちたログからは「そんな要素は無い」としか読めない。**実物には在る。**
 *
 * **探した所を言えば、次に見る場所が決まる。**
 * 画面に出ていない部品は名乗り（`aria-label` 等）にしか無いので、
 * **そこも探したうえで無かった**のか、**書き方が違う**のかを、人が切り分けられる。
 */
/**
 * **見つかったが、押せない状態だった**（外部レビュー meta-taro/git-qa#41）。
 *
 * **「見つからない」と混ぜない。**混ぜると、
 * **シートの書き方が悪いのか、画面がその状態なのか**が分からない。
 */
export function foundDisabledOnly(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;
  return (value as { disabledOnly?: unknown }).disabledOnly === true;
}

/** **頭で探して 2 つ以上あった**（2026-12-14）。候補の名前。無ければ `undefined`。 */
export function foundAmbiguous(value: unknown): string[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const names = (value as { ambiguous?: unknown }).ambiguous;
  if (!Array.isArray(names)) return undefined;
  return names.filter((one): one is string => typeof one === 'string');
}

/** 押せない状態のものしか無かったときの言い分。**次に何をすればよいかまで言う。** */
export function disabledElementMessage(ref: string): string {
  return (
    `${JSON.stringify(ref)} は在るが、押せない状態だった` +
    '（disabled / aria-disabled / pointer-events: none）。' +
    '**押したことにしない。**その画面でそれが押せるようになる条件を、手順の前に置く'
  );
}

export function missingElementMessage(ref: string): string {
  return (
    `画面に見つからない要素: ${JSON.stringify(ref)}` +
    '（読める文字は完全一致と部分一致、名乗り（aria-label / placeholder / title / value）も' +
    '完全一致と部分一致で探した。見えていない要素は探していない）'
  );
}

/**
 * **ブラウザの見える大きさ**（CSS 画素・2026-09-25・人が実物で見つけた）。
 *
 * デスクトップアプリだけでなく、ウェブのブラウザの大きさも同じ扱いが要る。
 *
 * 実行側はこれを 2 つに使う。
 *
 * 1. **赤い枠と矢印を置く**ための、映像の中の座標の数え方（`run-session` の `pointing`）
 * 2. **人が映像を押した所**を、ブラウザへ渡す CSS 画素へ戻す
 *
 * **持ち回さない。**窓の大きさは走っている間に変わるので、聞かれるたびに聞き直す。
 */
export function viewportScript(): string {
  return '({ width: window.innerWidth, height: window.innerHeight })';
}

/**
 * 返りを数に直す。**測れなければ `undefined`** ——
 * 当て推量の大きさを返すと、**見当違いの所を押す。**
 */
export function parseViewport(value: unknown): { width: number; height: number } | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const size = value as { width?: unknown; height?: unknown };
  if (typeof size.width !== 'number' || typeof size.height !== 'number') return undefined;
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) return undefined;
  if (size.width <= 0 || size.height <= 0) return undefined;
  return { width: Math.round(size.width), height: Math.round(size.height) };
}

/**
 * **その名前の欄が、絵のどこに在るか**（2026-12-13・`# 伏せる:`）。
 *
 * 名乗り（aria-label / placeholder / title）か読める文字が**そのまま一致**する、見えている要素を全部集める。
 * 名札（`<label>`）に当たったら、**その名札が指す入力欄**も枠に入れる —— 名札だけ塗っても値は隠れない。
 * 入力欄でない要素に当たって指す欄が無ければ、**文書の順で次に来る入力欄**を 1 つ入れる。
 *
 * 枠は **絵の画素**で返す（`getBoundingClientRect` は CSS 画素なので `devicePixelRatio` を掛ける。
 * `Page.captureScreenshot` は端末の画素で出る）。
 */
export function fieldBoxesScript(ref: string, unit: 'device' | 'css' = 'device'): string {
  const want = JSON.stringify(ref);
  // **絵の画素で返すか、CSS の px で返すか**（2026-12-15）。Chrome の絵は端末の画素（devicePixelRatio 倍）。
  // Firefox・Safari の絵は口によって倍率が違うので、CSS の px のまま返し、撮った絵の幅で合わせる（`fieldBoxesInImage`）。
  const ratioExpr = unit === 'css' ? '1' : '(window.devicePixelRatio || 1)';
  return `(() => {
  const want = ${want};
  const ratio = ${ratioExpr};
  const visible = (el) => {
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.opacity !== '0';
  };
  const isField = (el) => {
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable === true;
  };
  const rect = (el) => {
    const box = el.getBoundingClientRect();
    return { x: box.left * ratio, y: box.top * ratio, width: box.width * ratio, height: box.height * ratio };
  };
  const fields = Array.from(document.querySelectorAll('input, textarea, select, [contenteditable="true"]')).filter(visible);
  const boxes = [];
  const seen = new Set();
  const push = (el) => {
    if (!el || seen.has(el) || !visible(el)) return;
    seen.add(el);
    boxes.push(rect(el));
  };
  for (const el of document.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const labels = [el.getAttribute('aria-label'), el.getAttribute('placeholder'), el.getAttribute('title')]
      .filter((v) => typeof v === 'string').map((v) => v.trim());
    const text = (el.children.length === 0 ? (el.innerText || el.textContent || '') : '').trim();
    if (!labels.includes(want) && text !== want) continue;
    push(el);
    if (isField(el)) continue;
    const control = el.control || (el.htmlFor ? document.getElementById(el.htmlFor) : null);
    if (control) { push(control); continue; }
    const next = fields.find((f) => el.compareDocumentPosition(f) & Node.DOCUMENT_POSITION_FOLLOWING);
    push(next);
  }
  return boxes.length === 0 ? { absent: true } : { boxes, viewport: window.innerWidth };
})()`;
}

/**
 * **その文字が画面のどこに在るか**（2026-12-16・束 C「この欄の中に出る」）。
 *
 * 文字の節（text node）にその文字を含むものは `Range` の枠、入力欄（input・textarea・select）は
 * **値**にその文字を含むものの枠（値は文字の節に無い）。`fieldBoxesScript` と同じ単位で返す。
 */
export function textBoxesScript(text: string, unit: 'device' | 'css' = 'device'): string {
  const want = JSON.stringify(text);
  const ratioExpr = unit === 'css' ? '1' : '(window.devicePixelRatio || 1)';
  return `(() => {
  const want = ${want};
  const ratio = ${ratioExpr};
  const boxes = [];
  const push = (box) => {
    if (!box || box.width <= 0 || box.height <= 0) return;
    boxes.push({ x: box.left * ratio, y: box.top * ratio, width: box.width * ratio, height: box.height * ratio });
  };
  const visible = (el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && style.opacity !== '0';
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.nodeValue || node.nodeValue.indexOf(want) < 0) continue;
    if (!visible(node.parentElement)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    push(range.getBoundingClientRect());
  }
  for (const el of document.querySelectorAll('input, textarea, select')) {
    const value = el.tagName === 'SELECT' ? (el.options[el.selectedIndex] || {}).text || '' : (el.value || '');
    if (String(value).indexOf(want) < 0 || !visible(el)) continue;
    push(el.getBoundingClientRect());
  }
  return { boxes, viewport: window.innerWidth };
})()`;
}

/**
 * **その種類の要素の字を除いた、画面の文字**（2026-12-17・束 C「ボタンの字は除く」）。
 *
 * 見えている文字の節を上から順に集め、先祖に**その種類の要素**（`kindOf`・押すときと同じ見分け）が在るものは
 * 飛ばす。`innerText` と同じく、`display: none` や大きさの無い所の字は入れない。
 * 入力欄の値は `innerText` にも無いので、ここにも入れない。
 */
export function screenTextExceptScript(kind: ElementKind): string {
  return `(() => {
  const except = ${JSON.stringify(kind)};
  ${KIND_OF_JS}
  const inside = (el) => {
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) if (kindOf(e) === except) return true;
    return false;
  };
  const visible = (el) => {
    if (!el) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  };
  const lines = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const said = (node.nodeValue || '').trim();
    if (said === '') continue;
    const parent = node.parentElement;
    if (!parent || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE'].includes(parent.tagName)) continue;
    if (!visible(parent) || inside(parent)) continue;
    lines.push(said);
  }
  return { text: lines.join('\\n') };
})()`;
}

/** `screenTextExceptScript` の返りを読む。文字でなければ `undefined`（黙って空にしない）。 */
export function parseScreenTextExcept(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const text = (value as { text?: unknown }).text;
  return typeof text === 'string' ? text : undefined;
}

/** `textBoxesScript` の返りを読む。無ければ空。読めない形は `undefined`（黙って無しにしない）。 */
export function parseTextBoxes(value: unknown): Box[] | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if ((value as { absent?: unknown }).absent === true) return [];
  const list = (value as { boxes?: unknown }).boxes;
  if (!Array.isArray(list)) return undefined;
  const boxes: Box[] = [];
  for (const item of list as unknown[]) {
    if (typeof item !== 'object' || item === null) return undefined;
    const b = item as Record<string, unknown>;
    const numbers = [b['x'], b['y'], b['width'], b['height']];
    if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
    boxes.push({
      x: b['x'] as number,
      y: b['y'] as number,
      width: b['width'] as number,
      height: b['height'] as number,
    });
  }
  return boxes;
}

/** PNG の幅（IHDR から）。PNG でなければ `undefined`。 */
export function pngWidth(bytes: Uint8Array): number | undefined {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.byteLength < 24 || signature.some((b, i) => bytes[i] !== b)) return undefined;
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== 'IHDR') return undefined;
  const width = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(16);
  return width > 0 ? width : undefined;
}

/**
 * **CSS の px で返った枠を、撮った絵の画素に合わせる**（2026-12-15・Firefox・Safari）。
 *
 * 口が返す絵の倍率（CSS の px に対して何倍か）は、Firefox（BiDi）と Safari（WebDriver）で保証が無い。
 * 枠を `fieldBoxesScript(ref, 'css')` で CSS の px のまま取り、**絵の幅 ÷ 見える幅**を掛ける。
 * 絵の幅か見える幅が読めなければ `undefined`（「無い」ではなく「読めない」。無いと言うと伏せずに残る）。
 */
/**
 * **CSS の px で返った文字の枠を、撮った絵の画素に合わせる**（束 C・Firefox・Safari）。
 * `fieldBoxesInImage` と同じ換算。無ければ空。見える幅か絵の幅が読めなければ `undefined`。
 */
export function textBoxesInImage(
  value: unknown,
  imageWidth: number | undefined,
): Box[] | undefined {
  const boxes = parseTextBoxes(value);
  if (boxes === undefined) return undefined;
  if (boxes.length === 0) return [];
  const viewport = (value as { viewport?: unknown }).viewport;
  if (typeof viewport !== 'number' || !Number.isFinite(viewport) || viewport <= 0) return undefined;
  if (imageWidth === undefined || !Number.isFinite(imageWidth) || imageWidth <= 0) return undefined;
  const by = imageWidth / viewport;
  return boxes.map((b) => ({
    x: Math.round(b.x * by),
    y: Math.round(b.y * by),
    width: Math.round(b.width * by),
    height: Math.round(b.height * by),
  }));
}

export function fieldBoxesInImage(
  value: unknown,
  imageWidth: number | undefined,
): FieldBoxes | undefined {
  const said = parseFieldBoxes(value);
  if (said === undefined || said.state === 'absent') return said;
  const viewport = (value as { viewport?: unknown }).viewport;
  if (typeof viewport !== 'number' || !Number.isFinite(viewport) || viewport <= 0) return undefined;
  if (imageWidth === undefined || !Number.isFinite(imageWidth) || imageWidth <= 0) return undefined;
  const by = imageWidth / viewport;
  return {
    state: 'found',
    boxes: said.boxes.map((b) => ({
      x: Math.round(b.x * by),
      y: Math.round(b.y * by),
      width: Math.round(b.width * by),
      height: Math.round(b.height * by),
    })),
  };
}

/** 枠の返りを読む。**形が違えば「無い」ではなく「読めない」**（undefined）—— 無いと言うと、伏せずに残す側へ倒れる。 */
export function parseFieldBoxes(value: unknown): FieldBoxes | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  if ((value as { absent?: unknown }).absent === true) return { state: 'absent' };
  const list = (value as { boxes?: unknown }).boxes;
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const boxes: Box[] = [];
  for (const item of list as unknown[]) {
    if (typeof item !== 'object' || item === null) return undefined;
    const b = item as Record<string, unknown>;
    const numbers = [b['x'], b['y'], b['width'], b['height']];
    if (!numbers.every((n) => typeof n === 'number' && Number.isFinite(n))) return undefined;
    boxes.push({
      x: b['x'] as number,
      y: b['y'] as number,
      width: b['width'] as number,
      height: b['height'] as number,
    });
  }
  return { state: 'found', boxes };
}
