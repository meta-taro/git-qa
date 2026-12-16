/**
 * 押す（C57）。**前面へ出す・出るのを待つ・押す、を 1 本の script でやる。**
 *
 * osascript の呼び出しは 1 回 250 ms 前後かかる（実測 2026-09-07）。
 * これを 4 回に分けていたので、1 押しに 1 秒以上乗り、
 * 人には、効いたのか遅れているのか見分けがつかない動きに見えた。
 *
 * **前面に出すのは飾りではない。**押す座標は画面全体の座標なので、
 * 隠れていれば手前の別アプリが受け取る。実際に Google Chrome のツールバーと
 * warifu の窓を押した。**出られなかったら押さない。**
 */

/** 前面に出られなかったときに script が返す目印。**押していない**ことを表す。 */
export const NOT_FRONT_MARK = 'git-qa:not-frontmost';

export interface ClickOptions {
  /**
   * 押したあと、元の窓へ戻すか（外部レビュー meta-taro/git-qa#32）。
   *
   * **続けて押している間は戻さない。**戻すと、次の押しで `activate` が起き、
   * **開いている選択肢が畳まれる。**「開く → 選ぶ」は 1 つの検証の中で続く。
   */
  readonly restore?: boolean;
}

export function clickScript(pid: number, x: number, y: number, options: ClickOptions = {}): string {
  // **名前ではなく、窓の持ち主のプロセス番号で指す**（C135）。表示名が日本語のアプリでは名前が通らない。
  const id = String(Math.trunc(pid));
  return [
    'tell application "System Events"',
    // **人が見ていた窓を覚えておく。**押したあと、そこへ戻す。
    '  set wasFront to name of first process whose frontmost is true',
    `  set wasFrontId to unix id of first process whose frontmost is true`,
    `  set target to first process whose unix id is ${id}`,
    'end tell',
    /**
     * **既に前面なら、出し直さない**（外部レビュー meta-taro/git-qa#32）。
     *
     * > セレクトがライブビューだと操作できないかも。選択肢は出ますよ。
     * > **でも押してもすかります**
     *
     * `activate` は**開いているものを畳む** —— ネイティブのメニュー（`<select>` は
     * macOS だと `NSMenu`）は閉じ、HTML で描いた選択肢も焦点が外れて閉じる。
     * **2 回目のクリックが届く頃には、もう無い。**
     *
     * **「開く → 選ぶ」は 1 つの検証の中で続く。**その間、前面は動かさない。
     */
    `if wasFrontId is not ${id} then`,
    '  tell application "System Events"',
    '    set frontmost of target to true',
    // 前面に出る前に返る。**出るまで待つ。**
    '    repeat 25 times',
    `      if (unix id of first process whose frontmost is true) is ${id} then exit repeat`,
    '      delay 0.02',
    '    end repeat',
    '  end tell',
    'end if',
    'tell application "System Events"',
    `  if (unix id of first process whose frontmost is true) is not ${id} then`,
    `    return "${NOT_FRONT_MARK} " & (name of first process whose frontmost is true)`,
    '  end if',
    `  click at {${String(Math.round(x))}, ${String(Math.round(y))}}`,
    /**
     * **奪ったままにしない。**ただし**元から前面だったなら、戻す操作もしない** ——
     * 戻すこと自体が、開いたものを畳む（#32）。
     */
    ...(options.restore === false
      ? []
      : [
          `  if wasFrontId is not ${id} then`,
          '    set frontmost of process wasFront to true',
          '  end if',
        ]),
    'end tell',
    '"ok"',
  ].join('\n');
}

/**
 * なぞる（スクロール）。
 *
 * **2026-09-07 まで一度も効いていなかった。**
 * `tell application "System Events" to scroll {0, N} at {x, y}` と書いてあったが、
 * **`System Events` に `scroll` という命令は無い。**実行時に構文エラーになるだけで、
 * 検査では捕まらない形だった。人が 22 回なぞって、22 回とも落ちていた。
 *
 * 滑車の出来事は、**いま指が乗っている窓**へ届く。だから先に指の位置を運ぶ。
 * そのためには相手が手前に居る必要があるので、押すときと同じく前面へ出して、戻す。
 */
export function scrollScript(pid: number, x: number, y: number, lines: number): string {
  // **プロセス番号で前面に出す**（C135）。
  const id = String(Math.trunc(pid));
  // 人が上へなぞった（`lines` が正）＝ 先を見たい ＝ 滑車は負へ回す。
  const wheel = String(-Math.round(lines));
  return [
    "ObjC.import('CoreGraphics');",
    "ObjC.bindFunction('CGEventCreateMouseEvent', ['void*', ['void*', 'int', '{CGPoint=dd}', 'int']]);",
    "ObjC.bindFunction('CGEventCreateScrollWheelEvent2', ['void*', ['void*', 'int', 'int', 'int', 'int', 'int']]);",
    "ObjC.bindFunction('CGEventPost', ['void', ['int', 'void*']]);",
    'var se = Application("System Events");',
    // 押すときと同じく、人が見ていた窓を覚えておいて戻す。
    'var wasFront = se.processes.whose({ frontmost: true })[0].name();',
    'var wasFrontId = se.processes.whose({ frontmost: true })[0].unixId();',
    `var target = se.processes.whose({ unixId: ${id} })[0];`,
    `if (wasFrontId !== ${id}) { target.frontmost = true; }`,
    'for (var i = 0; i < 25; i++) {',
    `  if (se.processes.whose({ frontmost: true })[0].unixId() === ${id}) break;`,
    '  delay(0.02);',
    '}',
    // 5 = kCGEventMouseMoved、1 = kCGScrollEventUnitLine。
    `$.CGEventPost(0, $.CGEventCreateMouseEvent($(), 5, {x: ${String(Math.round(x))}, y: ${String(Math.round(y))}}, 0));`,
    'delay(0.03);',
    `$.CGEventPost(0, $.CGEventCreateScrollWheelEvent2($(), 1, 1, ${wheel}, 0, 0));`,
    `if (wasFrontId !== ${id}) { se.processes.byName(wasFront).frontmost = true; }`,
    '"ok";',
  ].join('\n');
}

/**
 * 掴んで運ぶ（DnD）。
 *
 * **2026-09-07 まで、実装が無かった。**「持っていない」と言って止まっていた。
 *
 * 押すのは AX の要素を直接押せるので、前面に出さずに済む（`git-qa-input`）。
 * **なぞる・掴んで運ぶには、その口が無い** —— 実測で `AXScrollArea` に
 * スクロールバーも `AXValue` も出ていなかった。実際のマウス操作を送るしかない。
 *
 * ただし**1 回の操作で、前面に出すのは 1 回だけ。**押して・運んで・離すまでを
 * 1 本の script でやる。**途中で焦点が動くと、掴んだものが落ちる。**
 */
export function dragScript(
  pid: number,
  fromX: number,
  fromY: number,
  toX: number,
  toY: number,
): string {
  // **プロセス番号で前面に出す**（C135）。
  const id = String(Math.trunc(pid));
  const x1 = Math.round(fromX);
  const y1 = Math.round(fromY);
  const x2 = Math.round(toX);
  const y2 = Math.round(toY);
  return [
    "ObjC.import('CoreGraphics');",
    "ObjC.bindFunction('CGEventCreateMouseEvent', ['void*', ['void*', 'int', '{CGPoint=dd}', 'int']]);",
    "ObjC.bindFunction('CGEventPost', ['void', ['int', 'void*']]);",
    'var LEFT_DOWN = 1, LEFT_UP = 2, LEFT_DRAGGED = 6, MOVED = 5;',
    // 一足飛びに運ぶと、途中の動きを見ている相手が掴んだと気づかない。
    'var STEPS = 12;',
    'var se = Application("System Events");',
    'var wasFront = se.processes.whose({ frontmost: true })[0].name();',
    'var wasFrontId = se.processes.whose({ frontmost: true })[0].unixId();',
    `var target = se.processes.whose({ unixId: ${id} })[0];`,
    `if (wasFrontId !== ${id}) { target.frontmost = true; }`,
    'for (var i = 0; i < 25; i++) {',
    `  if (se.processes.whose({ frontmost: true })[0].unixId() === ${id}) break;`,
    '  delay(0.02);',
    '}',
    'function at(kind, x, y) {',
    '  $.CGEventPost(0, $.CGEventCreateMouseEvent($(), kind, { x: x, y: y }, 0));',
    '}',
    `at(MOVED, ${String(x1)}, ${String(y1)});`,
    'delay(0.05);',
    `at(LEFT_DOWN, ${String(x1)}, ${String(y1)});`,
    'delay(0.08);',
    'for (var s = 1; s <= STEPS; s++) {',
    `  at(LEFT_DRAGGED, ${String(x1)} + (${String(x2 - x1)} * s) / STEPS, ${String(y1)} + (${String(y2 - y1)} * s) / STEPS);`,
    '  delay(0.02);',
    '}',
    'delay(0.08);',
    `at(LEFT_UP, ${String(x2)}, ${String(y2)});`,
    `if (wasFrontId !== ${id}) { se.processes.byName(wasFront).frontmost = true; }`,
    '"ok";',
  ].join('\n');
}

/**
 * 覚えていた窓へ戻す（外部レビュー meta-taro/git-qa#32）。
 *
 * **押しの中で戻さないときに、別で使う。**続けて押している間は掴んだままにし、
 * **静かになってから**戻す。**奪ったままにはしない。**
 */
export function restoreFrontScript(owner: string): string {
  return [
    'tell application "System Events"',
    `  if exists process ${JSON.stringify(owner)} then`,
    `    set frontmost of process ${JSON.stringify(owner)} to true`,
    '  end if',
    'end tell',
    '"ok"',
  ].join('\n');
}

/**
 * **相手を前面に出し、出たことを確かめてから `System Events` に 1 つ頼む**（meta-taro/git-qa#34・2026-09-30）。
 *
 * キーは**そのとき手前にある窓**へ行く。確かめずに送ると、人が見ている git-qa の窓に入り、
 * **AI が打った `a` が「判定できない」を押したのと同じ**になっていた。人が作業中の別のアプリにも入りうる。
 * **出ていなければ送らずに `NOT_FRONT_MARK` を返す**（押すときの `clickScript` と同じ）。
 * 前面を戻すのは呼び手（静かになってから戻す・#32）。
 */
export function inFrontScript(pid: number, action: string): string {
  /**
   * **名前ではなく、窓の持ち主のプロセス番号で指す**（2026-12-16）。
   *
   * 窓の持ち主の名前は表示言語で変わる（辞書・計算機・メモ）。`tell application "辞書"` は
   * 「取り出すことはできません (-1728)」で落ち、process の名前も `Dictionary` のように英語のまま
   * なので、名前で前面を確かめる道は日本語名のアプリで必ず「出ていない」になっていた。
   * 窓の番号と一緒に取っている `unix id` なら、言語に関わらず同じプロセスを指す。
   */
  const id = String(Math.trunc(pid));
  return [
    'tell application "System Events"',
    `  set target to first process whose unix id is ${id}`,
    '  if frontmost of target is false then',
    '    set frontmost of target to true',
    '    repeat 25 times',
    `      if (unix id of first process whose frontmost is true) is ${id} then exit repeat`,
    '      delay 0.02',
    '    end repeat',
    '  end if',
    `  if (unix id of first process whose frontmost is true) is not ${id} then`,
    `    return "${NOT_FRONT_MARK} " & (name of first process whose frontmost is true)`,
    '  end if',
    `  ${action}`,
    'end tell',
    'return ""',
  ].join('\n');
}
