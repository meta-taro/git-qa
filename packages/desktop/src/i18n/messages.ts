/**
 * 画面の文言。**ここが正本で、画面のコードに文字列を書かない。**
 *
 * 書くと、後から言語を足すときに「どこにあるか分からない」状態になる。
 * 鍵の集合が言語間でずれていないことは、テストで見ている（訳し漏れの検出）。
 *
 * 色や字面は `DESIGN.md` と `styles.css` が持つ。ここにあるのは文言だけ。
 *
 * **書き方**（C51）:
 * 1. 何が起きたかを、**人の言葉で先に**書く（道具の内部名を先頭に置かない）
 * 2. 次に何をすればいいかを書く
 * 3. 技術的な詳細（コマンド名・stderr・serial）は**括弧で後ろに残す。消さない**
 * 4. **見出しと重ねない。**欄の中に出る文は、欄の名前を繰り返さない
 */

const ja = {
  'column.cases.heading': 'ケース',
  'column.cases.placeholder': '検証シートを読み込むと、ここにケースが並ぶ',
  'column.live.heading': 'ライブビュー',
  'column.live.placeholder': '接続すると、ここに検証中の画面が出る',
  'column.verdict.heading': '判定',
  // **畳めるのは脇だけ**（外部レビュー #17）。映像に幅を返すため。
  'key.zoomPixels': '相手の画素と 1 対 1 で見る',
  'key.zoomPixels.note': 'これ以上は引き伸ばしになり、細部は増えません',
  'live.retry': '映像が切れました（{message}）。{seconds} 秒後に繋ぎ直します',
  'live.stalled':
    '映像は届いているのに、1 枚も描けていません（{bytes} バイト受け取り／種類は {kind}）。相手と映像の種類が食い違っているかもしれません',
  'live.stretched':
    'ここから先は引き伸ばしです（相手の 1 画素を {ratio} 画素で出しています。細部は増えません）',
  'column.fold': 'この欄を畳む（映像を広くする）',
  'column.unfold': 'この欄を開く',
  'column.verdict.placeholder': '実行を始めると、ここに判定と証跡が出る',

  'key.verified': '合格にする（自分の目で見て確かめた）',
  'key.fail': '不合格にする（自分の目で見て確かめた）',
  'key.blocked': '判断できない（人が見ても決められない）',
  'key.skip': 'このケースは今回見ない',
  'key.advance': '判定を置かずに次のケースへ',
  'key.verified.note': '証跡には VERIFIED として残る',
  'key.fail.note': '証跡には FAIL として残る',
  'key.blocked.note': '証跡には BLOCKED として残る',
  'key.skip.note': '証跡には SKIP として残る',
  'key.advance.note': 'AI の判定のまま（AUTO_PASS）残る',
  'key.shot': 'いまの画面を撮って残す',
  'key.shot.note': '証跡の case-NNN/ に human-N として残る（判定の絵とは別・次へは進まない）',
  'verdict.shots': '撮って残した絵: {count} 枚',
  'verdict.shotNotNow':
    '撮れるのは、いま判定を待っているケースだけ（済んだケースの画面はもう無い）',

  'verdict.aiSaid': 'AI の判定',
  'verdict.revise': '置き直し（このケースは済んでいる。置いても次へは進まない）',
  'verdict.notYet':
    'このケースはまだ走っていない。AI が操作したら置ける（先回りして置くことはできない）',
  'verdict.handing': '人の番',
  'verdict.handing.hint':
    'シートでは、ここは人がやる行です。済んだら Space（AI が次の行から続けます）。止めるなら Esc。映像の中を触っても、別の窓へ行ってもかまいません',
  'verdict.handing.done': '済んだ（次の行へ）',
  'verdict.handing.stop': '止める（この件は判断保留）',
  'key.prev': '前のケースを見る',
  'key.next': '次のケースを見る',
  'key.move.note': '見る場所が動く。走ったケースなら、戻って置き直せる',
  'verdict.running': 'AI が操作している。判定はまだ置けない',
  // **鑑賞モード**（2026-09-11）。押さなくても進むことを、出し続ける。
  'setup.watch': '鑑賞で走らせる（押さなくても進む。Esc で止められる）',
  // **録画する**（2026-11-07）。ffmpeg が無ければ絵だけ残る（証跡に「持っていない」と書かれる）。
  'setup.record': '録画する（1 件ごとに screen.webm が証跡に残る。ffmpeg が無ければ絵だけ）',
  // **続きから**（2026-09-12）。どこまで人が見て置いたかを添える。
  'setup.device.failed':
    '端末の一覧を取れなかった（{reason}）。Android を見ないなら、上の URL かアプリ名で進めます',
  'setup.finished':
    '検証が 1 本終わりました。証跡は runs/ に残っています。続けて次を走らせられます',
  'setup.resume': '途中で止まった検証（続きから）',
  'setup.resume.note': '選ぶと、その実行に足します。シートは選び直しません',
  'setup.resume.item': '{runId} · 人が置いた {placed} / 走った {cases} 件',
  'setup.resume.more': 'ほか {count} 本も出す',
  'key.zoomIn': '映像を拡大',
  'key.zoomOut': '映像を縮小',
  'key.zoomReset': '等倍に戻す',
  'key.zoom.note': 'AI が指した所へ寄ります（証跡は変わりません）',
  'verdict.watching': '鑑賞中 — 押さなければ {seconds} 秒で次へ進みます',
  'verdict.stop': '鑑賞を止める',
  'verdict.finished': '検証は終了しました',
  'setup.operator.rule':
    '39 文字まで。空白と / \\ は使えない。個人名ではなく、名乗る名前を入れる（証跡に残る）',
  'flash.verified': '合格',
  'flash.fail': '不合格',
  'flash.blocked': '判断できない',
  'flash.skip': '今回は見ない',
  'flash.autoPass': 'AI の判定のまま（人は見ていない）',

  'verdict.saved': '証跡を書いた:',
  // **証跡を開く**（2026-11-07）。判定時の画面と動画は、この場所の case-NNN/ に在る。
  'verdict.open': '証跡の場所を開く（判定時の画面・動画は case-NNN/ に）',
  'verdict.openFailed': '証跡の場所を開けない: {message}',
  'verdict.openOutside':
    'ブラウザで開いているので、ここからは開けない。場所をそのまま辿ってください',
  'verdict.saveFailed': '証跡を書けなかった:',
  'verdict.preconditionUnmet':
    'シートの前提が満たされていないので、どの件も流していません。前提を整えてから、続きから流してください:',
  // 上の帯・一覧の 2 行目・判定の欄の見出し・終わったときのまとめ（2026-10-21・DESIGN.md）
  'topbar.progress': '{total} 件のうち {placed} 件に結果',
  'topbar.phase.setup': '準備',
  'topbar.phase.running': 'AI が操作中',
  'topbar.phase.waiting': 'あなたの番',
  'topbar.phase.watching': '鑑賞中',
  'topbar.phase.finished': '終了',
  'topbar.stop': '止める',
  'topbar.operator': '判定を置く人（証跡に残る）',
  'cases.filter.label': 'ケースの絞り込み',
  'cases.filter.attention': '要確認 {count}',
  'cases.filter.all': '全部',
  'case.sub.awaiting': '打鍵待ち',
  'case.sub.auto': '誰も見ていない',
  'case.sub.pending': 'まだ走っていない',
  'case.sub.person': '人',
  'verdict.yours': 'あなたの判定',
  'verdict.aiView': 'AI の見立て',
  'verdict.aiNote': 'AI の言い分',
  'verdict.moreKeys': '移動と拡大',
  'summary.human': '人が見て確かめた',
  'summary.autoNote':
    'AUTO_PASS の {count} 件は誰も見ていません。合格ではなく「AI がそう言った」記録です',
  'setup.device.ready': '繋がっています',
  'setup.target.device': '端末',
  'setup.target.web': 'ウェブページ',
  'setup.target.app': 'デスクトップアプリ',
  'setup.target.active': 'これを見る',

  'typing.placeholder': '端末に文字を打ち込む（英数字のみ。日本語は送れない）',
  'typing.send': '送る',
  'typing.notAscii': '端末の入力は IME を通らないので、日本語は送れない（英数字だけ送れる）',

  'sheet.none': '走らせている検証シートがない（実行を始めると開けるようになる）',
  'sheet.openFailed': '検証シートを開けない: {message}',

  'live.unsupported': 'この webview は H.264 の復号に対応していない',
  // ライブビューの欄の中に出る。**見出しと重ねない。**中身の文が自分で何が起きたかを言う
  'live.error': '{message}',

  'setup.title': '検証の準備',
  'setup.release': 'この git-qa は {version} です',
  'setup.update': '新しい版が出ています（{version}）— 配布ページを開く',
  'setup.update.install': '新しい版が出ています（{version}）— 入れて再起動する',
  'setup.update.downloading': '新しい版を取り込んでいます…',
  'setup.update.downloadingPercent': '新しい版を取り込んでいます… {percent}%',
  'setup.update.installing': '入れ替えています。終わると再起動します',
  'setup.update.failed': '入れ替えられなかった（{reason}）。配布ページから入れてください',
  'setup.upToDate': '新しい版はありません（配布ページで確かめました）',
  'setup.hostLate':
    '実行器がまだ起きていません（10 秒待ちました）。Node 22 以上が入っているか確かめてください。アイコンやスタートメニューから起動すると、ターミナルとは別の PATH で node を探します（fnm / nvm の Node は拾えません）。起きたら自動で進みます',
  'setup.stateUnreadable':
    '入口には繋がりましたが、状態が読めません（{reason}）。実行器が止まっているか、数える所（端末・シート）で詰まっています。アプリを起動し直しても同じなら、この文をそのまま報告してください',
  // **エージェントの専用カーソル**（C120）。人のマウスは使わない。
  'agent.tag': 'エージェント',
  'agent.close': '閉じる',
  'agent.notFound': '「{target}」が画面に見つかりません',
  'agent.refused.verdict': '判定は人が置くもの。エージェントは押しません',
  'agent.refused.handle': 'ハンドルは人が打つもの。エージェントは打ちません',
  'agent.notPressable': '「{target}」は押せる物ではありません（文字です）',
  'agent.notField': '「{target}」は打てる欄ではありません',
  'agent.failed': 'エージェントの操作に失敗しました（{error}）',
  'setup.operator': '0. あなたのハンドル（証跡に「誰が見たか」として残る）',
  'setup.operator.placeholder': '個人名ではなく、名乗る名前（例: しけんがかり / octocat）',
  'setup.device': '1. 見る相手を選ぶ',
  'setup.web': 'ウェブページを見るなら、URL を入れる（端末より優先）',
  'live.desktop.note':
    'ここから押すのは、そのまま届きます（相手は前に出てきません）。' +
    'なぞる・掴んで運ぶは、指が一瞬そちらへ飛びます。気になるときは実物の窓を直接触ってください。',
  'setup.app': 'デスクトップアプリを見るなら、アプリ名を入れる（窓の持ち主の名前）',
  'setup.app.placeholder': '計算機 / メモ など',
  'setup.web.placeholder': 'http://localhost:3000/ または https://…',
  'setup.browser': '見るブラウザ（証跡に版が残る）',
  'setup.browser.chrome': 'Chrome',
  'setup.browser.edge': 'Edge',
  'setup.browser.brave': 'Brave',
  'setup.browser.opera': 'Opera',
  'setup.browser.vivaldi': 'Vivaldi',
  'setup.browser.firefox': 'Firefox',
  'setup.browser.safari': 'Safari',
  'setup.browser.other': 'その他（場所を指定する）',
  // **名前を数え上げに行かない。**セキュリティソフト付属のブラウザは数えきれないし、増える
  'setup.browser.path': '中身が Chromium なら動く（セキュリティソフト付属のものなど）',
  'setup.browser.path.placeholder': '/Applications/○○.app/Contents/MacOS/○○',
  'setup.device.none': '端末が見えていない。USB で繋ぐか、エミュレータを起動する',
  'setup.sheet': '2. 検証シートを選ぶ',
  'setup.sheet.none': '検証シート（TSV）が見つからない。下の「別の場所から選ぶ…」で選ぶ',
  'setup.pick': '別の場所から選ぶ…',
  'setup.start': '検証を開始する',
  'setup.starting': '準備しています…',
  'setup.blocked.operator.empty': 'ハンドルを入れると始められる（0 の欄）',
  // **規則を読ませるのではなく、目の前の値の何が駄目かを言う。**
  'setup.blocked.operator.bad':
    'ハンドルに空白か区切り（/ \\）が入っているか、39 文字を超えているので始められない（0 の欄）',

  'setup.blocked.device':
    '見る相手が決まっていないので始められない（1 の欄。端末を選ぶか、URL を入れる）',
  'setup.blocked.sheet': '検証シートが選べていないので始められない（2 の欄）',
  'setup.failed': '始められなかった: {message}',
  // **外から呼ばれた起動**（C112）。黙って何も起きない、を作らない。
  'setup.launch.bad': '外から頼まれた起動を受け取れなかった: {message}',
  'setup.launch.busy':
    '外から起動を頼まれたが、いま検証が走っている。終わるか止めてから、もう一度呼ぶ',

  'onboarding.title': 'はじめかた',
  'onboarding.lead': 'この 3 つが済むと、検証中の端末の画面がここに出る',
  'onboarding.current': 'いまここ',
  'onboarding.step.device.title': '1. 端末を繋ぐ',
  'onboarding.step.device.detail':
    'Android 端末を USB で繋ぐか、エミュレータを起動する。繋がっていれば、端末の名前が出る',
  'onboarding.step.sheet.title': '2. 検証シートを用意する',
  'onboarding.step.sheet.detail':
    '手順と期待結果が書かれた TSV。同梱の見本を使う場合は packages/core/test/fixtures/sample-notes-app.tsv',
  'onboarding.step.run.title': '3. 実行を始める',
  'onboarding.step.run.detail':
    '端末に繋ぎ、この画面に映像を出し、1 件目から順に走らせる。判定は 1 打鍵で置く',
  'onboarding.terminal': 'いまはターミナルから始める。この画面から始められるようにする作業は途中',

  'menu.app': 'git-qa',
  'menu.app.quit': 'git-qa を終了',
  'menu.edit': '編集',
  'menu.edit.copy': 'コピー',
  'menu.edit.paste': '貼り付け',
  'menu.edit.selectAll': 'すべて選択',
  'menu.view': '表示',
  'menu.view.reload': '再読み込み',
  'menu.window': 'ウインドウ',
  'menu.window.minimize': 'しまう',
  'menu.window.close': '閉じる',
} as const;

const en: Record<keyof typeof ja, string> = {
  'column.cases.heading': 'Cases',
  'column.cases.placeholder': 'Load a test sheet and the cases will be listed here',
  'column.live.heading': 'Live view',
  'column.live.placeholder': 'Connect a device and its screen will appear here',
  'column.verdict.heading': 'Verdict',
  'key.zoomPixels': 'Match the target pixel for pixel',
  'key.zoomPixels.note': 'Beyond this it is stretching; no more detail appears',
  'live.retry': 'The video stopped ({message}). Reconnecting in {seconds}s',
  'live.stalled':
    'Frames are arriving but none could be drawn ({bytes} bytes received, kind {kind}) — the stream kind may not match the target',
  'live.stretched': 'Stretching from here ({ratio}x per source pixel) — no more detail appears',
  'column.fold': 'Fold this panel (widen the video)',
  'column.unfold': 'Unfold this panel',
  'column.verdict.placeholder': 'Start a run and the verdict and evidence will appear here',

  'key.verified': 'Pass — I watched it myself',
  'key.fail': 'Fail — I watched it myself',
  'key.blocked': 'Cannot judge, even as a person',
  'key.skip': 'Skip this case for now',
  'key.advance': 'Move on without placing a verdict',
  'key.verified.note': 'Recorded as VERIFIED',
  'key.fail.note': 'Recorded as FAIL',
  'key.blocked.note': 'Recorded as BLOCKED',
  'key.skip.note': 'Recorded as SKIP',
  'key.advance.note': "Stays as the AI's own result (AUTO_PASS)",
  'key.shot': 'Save a picture of the screen right now',
  'key.shot.note':
    'Kept in the evidence as case-NNN/human-N (apart from the verdict shot; does not move on)',
  'verdict.shots': 'Pictures you saved: {count}',
  'verdict.shotNotNow':
    'You can only save a picture of the case waiting for your verdict (a finished case is no longer on screen)',

  'verdict.aiSaid': 'AI verdict',
  'verdict.revise': 'Re-placing a verdict (this case is done; it will not move on)',
  'verdict.notYet':
    'This case has not run yet. You can place a verdict once the AI has operated it (not before)',
  'verdict.handing': 'Your turn',
  'verdict.handing.hint':
    'The sheet says a person does this step. Press Space when done (the AI continues with the next step), or Esc to stop. You may touch the live view or switch to another window',
  'verdict.handing.done': 'Done (next step)',
  'verdict.handing.stop': 'Stop (this case stays blocked)',
  'key.prev': 'Look at the previous case',
  'key.next': 'Look at the next case',
  'key.move.note': 'Moves what you are looking at; you can re-place on cases that ran',
  'verdict.running': 'The AI is operating the device. No verdict can be placed yet',
  'setup.watch': 'Run in watch mode (moves on without you; Esc stops it)',
  'setup.record':
    'Record video (one screen.webm per case in the evidence; stills only without ffmpeg)',
  'setup.device.failed':
    'Could not list devices ({reason}). If you are not testing Android, use the URL or app name above',
  'setup.finished':
    'One run finished. The evidence is under runs/. You can start the next one right away',
  'setup.resume': 'Interrupted runs (continue)',
  'setup.resume.note': 'Picking one appends to that run. The sheet comes with it',
  'setup.resume.item': '{runId} · placed {placed} of {cases} run',
  'setup.resume.more': 'Show {count} more',
  'key.zoomIn': 'Zoom in',
  'key.zoomOut': 'Zoom out',
  'key.zoomReset': 'Back to 1:1',
  'key.zoom.note': 'Moves to where the AI pointed (evidence is unchanged)',
  'verdict.watching': 'Watching — moves on in {seconds}s unless you place a verdict',
  'verdict.stop': 'Stop watching',
  'verdict.finished': 'This run has finished.',
  'setup.operator.rule':
    'Letters, digits and hyphens only (must start with a letter or digit, up to 39 characters).',
  'flash.verified': 'Pass',
  'flash.fail': 'Fail',
  'flash.blocked': 'Cannot judge',
  'flash.skip': 'Skipped',
  'flash.autoPass': "The AI's own result (no one watched)",

  'verdict.saved': 'Evidence written to:',
  'verdict.open': 'Open the evidence folder (screenshot and video per case under case-NNN/)',
  'verdict.openFailed': 'Cannot open the evidence folder: {message}',
  'verdict.openOutside': 'Opened in a browser, so this cannot open it here. Follow the path above',
  'verdict.saveFailed': 'Could not write evidence:',
  'verdict.preconditionUnmet':
    "The sheet's precondition is not met, so no case was run. Set it up, then resume the run:",
  'topbar.progress': '{placed} of {total} cases have a result',
  'topbar.phase.setup': 'Setting up',
  'topbar.phase.running': 'AI is operating',
  'topbar.phase.waiting': 'Your turn',
  'topbar.phase.watching': 'Watching',
  'topbar.phase.finished': 'Finished',
  'topbar.stop': 'Stop',
  'topbar.operator': 'Who places verdicts (kept in the evidence)',
  'cases.filter.label': 'Filter cases',
  'cases.filter.attention': 'To check {count}',
  'cases.filter.all': 'All',
  'case.sub.awaiting': 'Waiting for you',
  'case.sub.auto': 'Nobody watched',
  'case.sub.pending': 'Not run yet',
  'case.sub.person': 'Person',
  'verdict.yours': 'Your verdict',
  'verdict.aiView': "The AI's view",
  'verdict.aiNote': 'What the AI says',
  'verdict.moreKeys': 'Move and zoom',
  'summary.human': 'Checked by a person',
  'summary.autoNote':
    'Nobody watched the {count} AUTO_PASS cases. They record what the AI said, not a pass',
  'setup.device.ready': 'Connected',
  'setup.target.device': 'Device',
  'setup.target.web': 'Web page',
  'setup.target.app': 'Desktop app',
  'setup.target.active': 'Looking at this',

  'typing.placeholder': 'Type into the device (ASCII only; Japanese cannot be sent)',
  'typing.send': 'Send',
  'typing.notAscii':
    "The device's input does not go through an IME, so Japanese cannot be sent (ASCII only)",

  'sheet.none': 'No test sheet is running yet (start a run and this opens it)',
  'sheet.openFailed': 'Cannot open the test sheet: {message}',

  'live.unsupported': 'This webview cannot decode H.264',
  'live.error': '{message}',

  'setup.title': 'Before you start',
  'setup.release': 'This git-qa is {version}',
  'setup.update': 'A newer version is out ({version}) — open the download page',
  'setup.update.install': 'A newer version is out ({version}) — install and restart',
  'setup.update.downloading': 'Downloading the newer version…',
  'setup.update.downloadingPercent': 'Downloading the newer version… {percent}%',
  'setup.update.installing': 'Installing. The app restarts when done',
  'setup.update.failed': 'Could not install it ({reason}). Install from the download page instead',
  'setup.upToDate': 'No newer version is out (checked the download page)',
  'setup.hostLate':
    'The runner has not started yet (waited 10 s). Check that Node 22 or newer is installed. When launched from an icon or the Start menu, the app looks up node on a PATH different from your terminal (fnm / nvm Node is not found). It continues automatically once the runner is up',
  'setup.stateUnreadable':
    'Connected to the runner, but its state cannot be read ({reason}). The runner may have stopped or be stuck listing devices or sheets. If restarting the app does not help, report this message as is',
  'agent.tag': 'Agent',
  'agent.close': 'Close',
  'agent.notFound': 'Could not find "{target}" on the screen',
  'agent.refused.verdict': 'Verdicts are placed by a person. The agent does not press them',
  'agent.refused.handle': 'The handle is typed by a person. The agent does not type it',
  'agent.notPressable': '"{target}" is not something that can be pressed (it is text)',
  'agent.notField': '"{target}" is not a field that can be typed into',
  'agent.failed': 'The agent action failed ({error})',
  'setup.operator': '0. Your handle (recorded as who verified)',
  'setup.operator.placeholder': 'A handle, not a personal name (e.g. octocat)',
  'setup.device': '1. Pick what to look at',
  'setup.web': 'To verify a web page, enter its URL (takes priority over a device)',
  'live.desktop.note':
    'Clicks from here reach the app directly (it will not come to the front). ' +
    'Scrolling and dragging move your pointer there for a moment — ' +
    'operate the real window if that gets in the way.',
  'setup.app': 'To verify a desktop app, enter its name (the window owner)',
  'setup.app.placeholder': 'e.g. Calculator',
  'setup.web.placeholder': 'http://localhost:3000/ or https://…',
  'setup.browser': 'Browser to look with (its version is recorded)',
  'setup.browser.chrome': 'Chrome',
  'setup.browser.edge': 'Edge',
  'setup.browser.brave': 'Brave',
  'setup.browser.opera': 'Opera',
  'setup.browser.vivaldi': 'Vivaldi',
  'setup.browser.firefox': 'Firefox',
  'setup.browser.safari': 'Safari',
  'setup.browser.other': 'Other (give its path)',
  'setup.browser.path': 'Works if it is Chromium inside (e.g. a security suite browser)',
  'setup.browser.path.placeholder': 'C:\\...\\browser.exe',
  'setup.device.none': 'No device is visible. Plug one in over USB, or start an emulator',
  'setup.sheet': '2. Pick a test sheet',
  'setup.sheet.none': 'No test sheet (TSV) was found',
  'setup.pick': 'Choose another file…',
  'setup.start': 'Start verifying',
  'setup.starting': 'Getting ready…',
  'setup.blocked.operator.empty': 'Enter your handle to start (field 0)',
  'setup.blocked.operator.bad':
    'That handle has whitespace or a separator (/ \\), or is longer than 39 characters, so this cannot start (field 0)',

  'setup.blocked.device':
    'Nothing is selected to look at, so this cannot start (field 1: pick a device or enter a URL)',
  'setup.blocked.sheet': 'No test sheet is selected, so this cannot start (field 2)',
  'setup.failed': 'Could not start: {message}',
  'setup.launch.bad': 'Could not accept the launch request from outside: {message}',
  'setup.launch.busy':
    'A launch was requested from outside, but a run is in progress. Finish or stop it, then call again',

  'onboarding.title': 'Getting started',
  'onboarding.lead': 'Once these three are done, the device screen appears here',
  'onboarding.current': 'you are here',
  'onboarding.step.device.title': '1. Connect a device',
  'onboarding.step.device.detail':
    'Plug in an Android device over USB, or start an emulator. If it is connected, its name is listed',
  'onboarding.step.sheet.title': '2. Prepare a test sheet',
  'onboarding.step.sheet.detail':
    'A TSV with steps and expected results. To use the bundled sample: packages/core/test/fixtures/sample-notes-app.tsv',
  'onboarding.step.run.title': '3. Start the run',
  'onboarding.step.run.detail':
    'Connects the device, shows its screen here, and runs the cases in order. Verdicts are one keystroke',
  'onboarding.terminal':
    'For now a run starts from the terminal. Starting it from this screen is still being built',

  'menu.app': 'git-qa',
  'menu.app.quit': 'Quit git-qa',
  'menu.edit': 'Edit',
  'menu.edit.copy': 'Copy',
  'menu.edit.paste': 'Paste',
  'menu.edit.selectAll': 'Select All',
  'menu.view': 'View',
  'menu.view.reload': 'Reload',
  'menu.window': 'Window',
  'menu.window.minimize': 'Minimize',
  'menu.window.close': 'Close',
};

export type MessageKey = keyof typeof ja;

export const MESSAGES = { ja, en } as const;
