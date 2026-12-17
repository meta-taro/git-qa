import { describe, expect, it } from 'vitest';

import {
  boundsCenter,
  escapeInputText,
  findElementBounds,
  findElementCenter,
  findFieldBounds,
  findTextBounds,
  namesByPrefix,
  focusedField,
  inputCommands,
  keycode,
  parseDeviceList,
  parseForegroundPackage,
  parseFocusedWindowPackage,
  parseKeyboardFrame,
  secureWindowPackage,
  parseResolvedActivity,
  parseScreenSize,
  parseWakefulness,
  screenText,
  withSerial,
} from '../src/index.js';

const DUMP = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example:id/root" class="android.widget.FrameLayout" content-desc="" bounds="[0,0][1080,2220]">
    <node index="0" text="保存" resource-id="com.example:id/save" class="android.widget.Button" content-desc="保存ボタン" bounds="[100,200][300,280]" />
    <node index="1" text="キャンセル" resource-id="" class="android.widget.Button" content-desc="" bounds="[400,200][600,280]" />
  </node>
</hierarchy>`;

describe('parseDeviceList', () => {
  it('見出しと空行を落として、serial と状態を返す', () => {
    const out = 'List of devices attached\nemulator-5554\tdevice\nR3CN90ABCDE\toffline\n\n';
    expect(parseDeviceList(out)).toEqual([
      { serial: 'emulator-5554', state: 'device' },
      { serial: 'R3CN90ABCDE', state: 'offline' },
    ]);
  });

  it('device 以外の状態も落とさずに残す', () => {
    // 捨てると「繋がらない理由」が消える。unauthorized は人が端末で許可すれば直る。
    const out = 'List of devices attached\nR3CN90ABCDE\tunauthorized\n';
    expect(parseDeviceList(out)[0]?.state).toBe('unauthorized');
  });

  it('1 台も無いときは空', () => {
    expect(parseDeviceList('List of devices attached\n\n')).toEqual([]);
  });
});

describe('withSerial', () => {
  it('serial があれば -s を前置きする', () => {
    expect(withSerial('emulator-5554', ['shell', 'x'])).toEqual([
      '-s',
      'emulator-5554',
      'shell',
      'x',
    ]);
  });

  it('serial が無ければ何も足さない', () => {
    expect(withSerial(undefined, ['devices'])).toEqual(['devices']);
  });
});

describe('escapeInputText', () => {
  it('空白は %s になる（input text の仕様）', () => {
    expect(escapeInputText('hello world')).toBe('hello%sworld');
  });

  it('端末側の sh に解釈される文字を escape する', () => {
    // adb は引数を空白で繋いで端末の sh へ渡すので、こちらでクォートしても効かない。
    expect(escapeInputText('a&b|c;d')).toBe('a\\&b\\|c\\;d');
    expect(escapeInputText('$(whoami)')).toBe('\\$\\(whoami\\)');
  });

  it('非 ASCII は黙って化けさせず、落とす', () => {
    expect(() => escapeInputText('こんにちは')).toThrow(/input text で送れない/);
  });
});

describe('keycode', () => {
  it('短い呼び名を KEYCODE_ へ寄せる', () => {
    expect(keycode('back')).toBe('KEYCODE_BACK');
  });

  it('既に KEYCODE_ ならそのまま', () => {
    expect(keycode('KEYCODE_DPAD_DOWN')).toBe('KEYCODE_DPAD_DOWN');
  });
});

describe('inputCommands', () => {
  it('tap は 1 本', () => {
    expect(inputCommands({ kind: 'tap', at: { x: 10, y: 20 } })).toEqual([
      ['shell', 'input', 'tap', '10', '20'],
    ]);
  });

  it('swipe は所要時間まで渡す', () => {
    expect(
      inputCommands({
        kind: 'swipe',
        from: { x: 1, y: 2 },
        to: { x: 3, y: 4 },
        durationMs: 250,
      }),
    ).toEqual([['shell', 'input', 'swipe', '1', '2', '3', '4', '250']]);
  });

  it('入力欄を指定した type は、選んでから打つ 2 本になる', () => {
    expect(inputCommands({ kind: 'type', text: 'ab', at: { x: 5, y: 6 } })).toEqual([
      ['shell', 'input', 'tap', '5', '6'],
      ['shell', 'input', 'text', 'ab'],
    ]);
  });

  it('入力欄を指定しない type は 1 本', () => {
    expect(inputCommands({ kind: 'type', text: 'ab' })).toEqual([['shell', 'input', 'text', 'ab']]);
  });
});

describe('boundsCenter', () => {
  it('中心を出す', () => {
    expect(boundsCenter('[100,200][300,280]')).toEqual({ x: 200, y: 240 });
  });

  it('読めない形なら undefined', () => {
    expect(boundsCenter('100,200')).toBeUndefined();
  });
});

describe('findElementBounds', () => {
  it('名前の一致したノードの枠（左上と大きさ）を返す', () => {
    expect(findElementBounds(DUMP, 'com.example:id/save')).toEqual({
      x: 100,
      y: 200,
      width: 200,
      height: 80,
    });
  });

  it('無ければ undefined', () => {
    expect(findElementBounds(DUMP, '無い')).toBeUndefined();
  });
});

describe('findElementCenter', () => {
  it('resource-id で引ける', () => {
    expect(findElementCenter(DUMP, 'com.example:id/save')).toEqual({ x: 200, y: 240 });
  });

  it('text で引ける', () => {
    expect(findElementCenter(DUMP, 'キャンセル')).toEqual({ x: 500, y: 240 });
  });

  it('content-desc で引ける', () => {
    expect(findElementCenter(DUMP, '保存ボタン')).toEqual({ x: 200, y: 240 });
  });

  it('部分一致では引かない', () => {
    // 部分一致にすると、画面が変わったときに別の要素を掴んで、しかも気づけない。
    expect(findElementCenter(DUMP, '保存ボ')).toBeUndefined();
  });

  it('空文字で全部に当たったりしない', () => {
    // resource-id が空のノードがあるので、空文字を許すと最初の 1 つを掴んでしまう。
    expect(findElementCenter(DUMP, '')).toBeUndefined();
  });

  it('見つからなければ undefined', () => {
    expect(findElementCenter(DUMP, 'com.example:id/nope')).toBeUndefined();
  });
});

describe('screenText — 画面から読める文字を集める', () => {
  const xml = [
    '<hierarchy>',
    '<node text="メモ一覧" content-desc="" resource-id="jp.example:id/title" bounds="[0,0][100,50]" />',
    '<node text="" content-desc="追加" resource-id="jp.example:id/add" bounds="[0,60][100,110]" />',
    '<node text="保存しました" content-desc="" bounds="[0,120][100,170]" />',
    '</hierarchy>',
  ].join('\n');

  it('text と content-desc を拾う', () => {
    const text = screenText(xml);

    expect(text).toContain('メモ一覧');
    expect(text).toContain('追加');
    expect(text).toContain('保存しました');
  });

  it('空の値は入れない（空行だけが並ばないように）', () => {
    expect(
      screenText(xml)
        .split('\n')
        .filter((line) => line === ''),
    ).toHaveLength(0);
  });

  it('実体参照を戻す（そのままだと期待結果と突き合わない）', () => {
    expect(screenText('<node text="A &amp; B &lt;C&gt;" />')).toBe('A & B <C>');
  });

  it('要素が無ければ空', () => {
    expect(screenText('<hierarchy></hierarchy>')).toBe('');
  });
});

describe('parseScreenSize — 端末の実寸', () => {
  it('Physical size を読む', () => {
    expect(parseScreenSize('Physical size: 1080x2220\n')).toEqual({ x: 1080, y: 2220 });
  });

  it('Override size があればそちらを採る（実際に使われているのはこちら）', () => {
    expect(parseScreenSize('Physical size: 1080x2220\nOverride size: 720x1480\n')).toEqual({
      x: 720,
      y: 1480,
    });
  });

  it('読めなければ undefined（勝手に決めない）', () => {
    expect(parseScreenSize('なにか')).toBeUndefined();
  });
});

describe('parseWakefulness — 端末の画面が点いているか', () => {
  /**
   * **画面が消えていると screenrecord は 1 枚も返さない**（実機で 61 バイトだけ出た）。
   * 黙って真っ黒になるので、理由を言えるようにする。
   */
  it('起きている', () => {
    expect(parseWakefulness('  mWakefulness=Awake\n  mWakefulnessChanging=false')).toBe('awake');
  });

  it('寝ている', () => {
    expect(parseWakefulness('  mWakefulness=Asleep')).toBe('asleep');
  });

  it('うとうとしている（Doze）も、映像は出ない側', () => {
    expect(parseWakefulness('  mWakefulness=Dozing')).toBe('asleep');
  });

  it('読めなければ unknown（勝手に決めない）', () => {
    expect(parseWakefulness('なにか')).toBe('unknown');
  });
});

describe('起動', () => {
  /**
   * **起動は、必ず同じ所から始まる。**
   *
   * `am start` だけだと、前に開いていた画面が再開する端末がある
   * （ASUS Zenfone / Android 15 で実測。エミュレータは先頭に戻る）。
   * 同じシートが端末によって違う所から始まると、**通ったり落ちたりする理由が分からなくなる。**
   * だから、いったん止めてから起動する。
   */
  it('いったん止めてから起動する', () => {
    expect(
      inputCommands({
        kind: 'launch',
        app: 'com.android.settings',
        component: 'com.android.settings/.Settings',
      }),
    ).toEqual([
      ['shell', 'am', 'force-stop', 'com.android.settings'],
      ['shell', 'am', 'start', '-n', 'com.android.settings/.Settings'],
    ]);
  });

  it('resolve-activity の出力から起動先を取る', () => {
    const stdout = [
      'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true',
      'com.android.settings/.Settings',
      '',
    ].join('\n');

    expect(parseResolvedActivity(stdout)).toBe('com.android.settings/.Settings');
  });

  it('端末に無ければ undefined（勝手な既定を返さない）', () => {
    expect(parseResolvedActivity('No activity found\n')).toBeUndefined();
  });
});

/**
 * **送った文字が、そのまま入るとは限らない。**
 *
 * 実機（ASUS Zenfone / Android 15・日本語）で `input text wifi` を送ったところ、
 * 端末には「うぃふぃ」が入った。日本語 IME を通っている。
 * 変換されたことに気づかずに送り直すと、**人の端末に二重に打ち込む**ことになる。
 */
describe('入力先の欄を読む', () => {
  const dump = (attrs: string) =>
    `<hierarchy rotation="0"><node index="0" ${attrs} bounds="[0,0][10,10]" /></hierarchy>`;

  it('焦点のある欄の文字を返す', () => {
    expect(focusedField(dump('text="うぃふぃ" focused="true" password="false"'))).toEqual({
      text: 'うぃふぃ',
      password: false,
    });
  });

  it('伏せ字の欄はそう分かる（中身が見えないのは当たり前なので、責めない）', () => {
    expect(focusedField(dump('text="••••" focused="true" password="true"'))).toEqual({
      text: '••••',
      password: true,
    });
  });

  it('焦点が無ければ undefined', () => {
    expect(focusedField(dump('text="x" focused="false" password="false"'))).toBeUndefined();
  });
});

/**
 * **押せない部品に当たっていた**（外部レビュー meta-taro/git-qa#41・ウェブ側で報告）。
 *
 * 同じ穴が Android にもある —— `findElementCenter` は**最初に当たったもの**を取るので、
 * **`TextView` が `Button` より先に出てくれば、押せないほうを押す。**
 * 押しても何も起きないのに、**手順は成功として記録される。**
 *
 * uiautomator は `clickable` を持っているので、**そこを先に見る。**
 */
describe('findElementCenter — 押せるものを先に（#41）', () => {
  const node = (attrs: Record<string, string>): string =>
    `<node ${Object.entries(attrs)
      .map(([k, v]) => `${k}="${v}"`)
      .join(' ')} />`;

  it('同じ文字なら、押せるほうを選ぶ（先に出てくるのが押せなくても）', () => {
    const xml = [
      node({ text: 'ログイン', clickable: 'false', bounds: '[0,0][100,50]' }),
      node({ text: 'ログイン', clickable: 'true', bounds: '[0,200][100,250]' }),
    ].join('\n');

    // 押せるほう（下）の中心
    expect(findElementCenter(xml, 'ログイン')).toEqual({ x: 50, y: 225 });
  });

  it('押せるものが無ければ、今までどおり最初のものを押す', () => {
    const xml = node({ text: 'ログイン', clickable: 'false', bounds: '[0,0][100,50]' });

    expect(findElementCenter(xml, 'ログイン')).toEqual({ x: 50, y: 25 });
  });

  it('clickable を持たない dump でも動く（古い端末）', () => {
    const xml = node({ text: 'ログイン', bounds: '[0,0][100,50]' });

    expect(findElementCenter(xml, 'ログイン')).toEqual({ x: 50, y: 25 });
  });
});

/**
 * **前面のアプリ**（C121）。共有の実機を別の人が使い始めていないかを、操作の前後で見比べるのに要る。
 * `dumpsys window` の `mCurrentFocus=Window{… u0 パッケージ/アクティビティ}` から読む。
 */
describe('parseForegroundPackage — 前面に居るアプリのパッケージ', () => {
  it('mCurrentFocus のパッケージを返す', () => {
    const out = [
      'WINDOW MANAGER WINDOWS (dumpsys window windows)',
      '  mCurrentFocus=Window{a1b2c3 u0 com.example.app/com.example.app.MainActivity}',
      '  mFocusedApp=ActivityRecord{d4e5f6 u0 com.example.app/.MainActivity t12}',
    ].join('\n');
    expect(parseForegroundPackage(out)).toBe('com.example.app');
  });

  it('mCurrentFocus が無ければ mFocusedApp から読む（ダイアログや IME が焦点を持つ間）', () => {
    const out = [
      '  mCurrentFocus=null',
      '  mFocusedApp=ActivityRecord{d4e5f6 u0 com.android.settings/.Settings t7}',
    ].join('\n');
    expect(parseForegroundPackage(out)).toBe('com.android.settings');
  });

  it('どちらも読めなければ undefined（当てずっぽうを返さない）', () => {
    expect(parseForegroundPackage('なにか')).toBeUndefined();
    expect(parseForegroundPackage('')).toBeUndefined();
  });
});

/**
 * **キーボードの枠**。uiautomator の dump にはキーボードが出ないので、`dumpsys window` の
 * `InsetsSource … type=ime frame=[l,t][r,b] … visible=true` から読む（Android 14・エミュレータで実測）。
 * 2026-12-08、キーボードの下に隠れた行の中心を押したら、キーボードの字が押されて "x" が入った。
 */
describe('parseKeyboardFrame — 出ているキーボードの枠', () => {
  it('visible=true の ime の枠を返す', () => {
    const out = [
      '  InsetsState',
      '        InsetsSource id=3 type=ime frame=[0,1517][1080,2400] visibleFrame=[0,1517][1080,2400] visible=true flags= insetsRoundedCornerFrame=false',
    ].join('\n');
    expect(parseKeyboardFrame(out)).toEqual({ left: 0, top: 1517, right: 1080, bottom: 2400 });
  });

  it('Android 11 の ITYPE_IME の形でも読む', () => {
    const out = '        InsetsSource type=ITYPE_IME frame=[0,1400][1080,2340] visible=true';
    expect(parseKeyboardFrame(out)).toEqual({ left: 0, top: 1400, right: 1080, bottom: 2340 });
  });

  it('隠れている（visible=false）なら undefined', () => {
    const out =
      '        InsetsSource id=3 type=ime frame=[0,1517][1080,2400] visibleFrame=[0,0][0,0] visible=false flags=';
    expect(parseKeyboardFrame(out)).toBeUndefined();
  });

  it('行が無ければ undefined（古い Android では出ない）', () => {
    expect(parseKeyboardFrame('  mCurrentFocus=Window{a1 u0 com.example/.Main}')).toBeUndefined();
    expect(parseKeyboardFrame('')).toBeUndefined();
  });
});

/**
 * **焦点のある窓のパッケージ**（`mCurrentFocus` だけ。`mFocusedApp` で補わない）。
 * 起動の直後は Splash Screen の窓が前に居て `mCurrentFocus=null` のまま、その間のタップは効かない
 * （Android 14 のエミュレータで実測：焦点が付くのは約 1.0 秒後・それまでのタップは落ちる）。
 * `mFocusedApp` は起動した瞬間からアプリを指すので、ここでは使わない。
 */
describe('parseFocusedWindowPackage — 焦点のある窓のパッケージ', () => {
  it('mCurrentFocus のパッケージを返す', () => {
    const out = '  mCurrentFocus=Window{2cb0ea9 u0 com.example.app/com.example.app.MainActivity}';
    expect(parseFocusedWindowPackage(out)).toBe('com.example.app');
  });

  it('mCurrentFocus=null なら、mFocusedApp があっても undefined', () => {
    const out = [
      '  mCurrentFocus=null',
      '  mFocusedApp=ActivityRecord{d4e5f6 u0 com.example.app/.MainActivity t12}',
    ].join('\n');
    expect(parseFocusedWindowPackage(out)).toBeUndefined();
  });
});

/**
 * **撮影を禁じている窓**（FLAG_SECURE）。見えている窓に付いていると `screencap` は空（exit 1）になる。
 * 2026-12-08、社内アプリの履歴タブ・詳細画面で、証跡の絵が「screencap が空を返した」になった。
 * 空の理由を「アプリが禁じている」と言えれば、人は道具を疑わずに済む。
 */
describe('secureWindowPackage — 撮影を禁じている見えている窓', () => {
  const block = (pkg: string, flags: string, visible: boolean) =>
    [
      `  Window #9 Window{12e75fd u0 ${pkg}/${pkg}.MainActivity}:`,
      `    mOwnerUid=10195 showForAllUsers=false package=${pkg} appop=NONE`,
      '    mAttrs={(0,0)(fillxfill) sim={adjust=resize} ty=BASE_APPLICATION wanim=0x10302fe',
      `      fl=${flags}`,
      `    isVisible=${String(visible)}`,
    ].join('\n');

  it('SECURE の付いた見えている窓のパッケージを返す', () => {
    const out = [
      block('com.other', 'LAYOUT_IN_SCREEN HARDWARE_ACCELERATED', true),
      block('com.example.app', 'LAYOUT_IN_SCREEN SECURE LAYOUT_INSET_DECOR', true),
    ].join('\n');
    expect(secureWindowPackage(out)).toBe('com.example.app');
  });

  it('SECURE でも見えていない窓は数えない', () => {
    expect(secureWindowPackage(block('com.example.app', 'SECURE', false))).toBeUndefined();
  });

  it('無ければ undefined', () => {
    expect(secureWindowPackage(block('com.example.app', 'LAYOUT_IN_SCREEN', true))).toBeUndefined();
    expect(secureWindowPackage('')).toBeUndefined();
  });
});

/**
 * **伏せる欄の枠**（2026-12-13・`# 伏せる:`）。名札だけ塗っても値は隠れないので、続く入力欄も枠に入れる。
 */
describe('findFieldBounds', () => {
  const FORM = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" content-desc="" bounds="[0,0][1080,2220]">
    <node index="0" text="氏名" resource-id="com.example:id/name_label" class="android.widget.TextView" content-desc="" bounds="[40,300][300,360]" />
    <node index="1" text="山田 太郎" resource-id="com.example:id/name" class="android.widget.EditText" content-desc="" bounds="[40,360][1040,460]" />
    <node index="2" text="メール" resource-id="com.example:id/mail_label" class="android.widget.TextView" content-desc="" bounds="[40,500][300,560]" />
    <node index="3" text="" resource-id="com.example:id/mail" class="android.widget.EditText" content-desc="メールアドレス" bounds="[40,560][1040,660]" />
    <node index="4" text="保存" resource-id="com.example:id/save" class="android.widget.Button" content-desc="" bounds="[40,700][1040,800]" />
  </node>
</hierarchy>`;

  it('名札に当たったら、名札と、そのあとに続く入力欄の両方を返す', () => {
    expect(findFieldBounds(FORM, '氏名')).toEqual([
      { x: 40, y: 300, width: 260, height: 60 },
      { x: 40, y: 360, width: 1000, height: 100 },
    ]);
  });

  it('入力欄そのものに当たったら、その枠だけ（次の欄まで塗らない）', () => {
    expect(findFieldBounds(FORM, 'メールアドレス')).toEqual([
      { x: 40, y: 560, width: 1000, height: 100 },
    ]);
    expect(findFieldBounds(FORM, 'com.example:id/name')).toEqual([
      { x: 40, y: 360, width: 1000, height: 100 },
    ]);
  });

  it('画面に無ければ空（秘密は写っていない）', () => {
    expect(findFieldBounds(FORM, '電話番号')).toEqual([]);
    expect(findFieldBounds(FORM, '')).toEqual([]);
  });

  it('同じ枠は 1 つに数える', () => {
    const twice = FORM.replace(
      'content-desc="" bounds="[40,360]',
      'content-desc="氏名" bounds="[40,360]',
    );
    expect(findFieldBounds(twice, '氏名')).toEqual([
      { x: 40, y: 300, width: 260, height: 60 },
      { x: 40, y: 360, width: 1000, height: 100 },
    ]);
  });
});

/** **名前の頭で探す**（2026-12-14）。場所の取れるノードの text / content-desc / resource-id から。 */
describe('namesByPrefix', () => {
  const XML = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node text="受信する" resource-id="" class="android.widget.Button" content-desc="" bounds="[0,0][200,100]" clickable="true" />
  <node text="受信履歴" resource-id="" class="android.widget.Button" content-desc="" bounds="[200,0][400,100]" clickable="true" />
  <node text="" resource-id="" class="android.widget.TextView" content-desc="受信箱" bounds="" />
  <node text="テスト用 2026-12-14" resource-id="" class="android.widget.TextView" content-desc="" bounds="[0,100][400,200]" />
</hierarchy>`;

  it('その頭で始まる名前を、場所の取れるものだけ並べる', () => {
    expect(namesByPrefix(XML, '受信')).toEqual(['受信する', '受信履歴']);
    expect(namesByPrefix(XML, 'テスト用')).toEqual(['テスト用 2026-12-14']);
    expect(namesByPrefix(XML, '鈴木')).toEqual([]);
    expect(namesByPrefix(XML, '')).toEqual([]);
  });
});

describe('種類で絞る（elementKinds・2026-12-15）', () => {
  // 地の文の「開く」が押せるボタンの「開く」より先に並ぶ画面。クラスと入れ子で種類を見分ける
  const XML = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node text="" resource-id="" class="android.widget.FrameLayout" content-desc="" bounds="[0,0][1080,2220]">
    <node text="開く" resource-id="" class="android.widget.TextView" content-desc="" bounds="[0,0][200,100]" clickable="true" />
    <node text="開く" resource-id="" class="android.widget.Button" content-desc="" bounds="[0,100][200,200]" clickable="true" />
    <node text="同意する" resource-id="" class="android.widget.CheckBox" content-desc="" bounds="[0,200][200,300]" checkable="true" clickable="true" />
    <node text="設定" resource-id="" class="com.google.android.material.tabs.TabLayout$TabView" content-desc="" bounds="[0,300][200,400]" clickable="true" />
    <node text="" resource-id="" class="androidx.recyclerview.widget.RecyclerView" content-desc="" bounds="[0,400][1080,1000]">
      <node text="" resource-id="" class="android.widget.LinearLayout" content-desc="" bounds="[0,400][1080,500]" clickable="true">
        <node text="山田 太郎" resource-id="" class="android.widget.TextView" content-desc="" bounds="[0,400][500,500]" />
      </node>
    </node>
    <node text="その他" resource-id="" class="androidx.appcompat.view.menu.ListMenuItemView" content-desc="" bounds="[0,1000][200,1100]" clickable="true" />
    <node text="開く" resource-id="" class="android.widget.ImageButton" content-desc="" bounds="[0,1100][200,1200]" clickable="true" />
  </node>
</hierarchy>`;

  it('ボタンと書けば、同じ名前の地の文ではなくボタンを押す', () => {
    expect(findElementCenter(XML, '開く', 'button')).toEqual({ x: 100, y: 150 });
  });

  it('その種類に無ければ、名前が合っていても押さない', () => {
    expect(findElementCenter(XML, '開く', 'checkbox')).toBeUndefined();
    expect(findElementCenter(XML, '同意する', 'button')).toBeUndefined();
  });

  it('チェックボックスは checkable で、タブとメニューはクラス名で見分ける', () => {
    expect(findElementCenter(XML, '同意する', 'checkbox')).toEqual({ x: 100, y: 250 });
    expect(findElementCenter(XML, '設定', 'tab')).toEqual({ x: 100, y: 350 });
    expect(findElementCenter(XML, 'その他', 'menuitem')).toEqual({ x: 100, y: 1050 });
  });

  it('セルは一覧（RecyclerView・ListView）の中のもの', () => {
    expect(findElementCenter(XML, '山田 太郎', 'cell')).toEqual({ x: 250, y: 450 });
    // 一覧の外の文字はセルではない
    expect(findElementCenter(XML, '開く', 'cell')).toBeUndefined();
  });

  it('リンクは Android の部品の木に種類が無いので、絞ると見つからない', () => {
    expect(findElementCenter(XML, '開く', 'link')).toBeUndefined();
  });

  it('種類を書かなければ今までどおり（押せる最初のもの）', () => {
    expect(findElementCenter(XML, '開く')).toEqual({ x: 100, y: 50 });
  });

  it('頭の文字で並べるときも種類で絞れる', () => {
    expect(namesByPrefix(XML, '開', 'button')).toEqual(['開く']);
    expect(namesByPrefix(XML, '山', 'cell')).toEqual(['山田 太郎']);
    expect(namesByPrefix(XML, '山', 'button')).toEqual([]);
  });
});

/** **この欄の中に出る**（2026-12-16・束 C）。文字を含む部品の枠を、`screencap` の絵の画素で返す。 */
describe('findTextBounds', () => {
  const SCREEN = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" content-desc="" bounds="[0,0][1080,2220]">
    <node index="0" text="氏名" resource-id="" class="android.widget.TextView" content-desc="" bounds="[40,300][300,360]" />
    <node index="1" text="必須です" resource-id="com.example:id/name_error" class="android.widget.TextView" content-desc="" bounds="[40,460][400,500]" />
    <node index="2" text="" resource-id="" class="android.widget.ImageView" content-desc="必須です（絵）" bounds="[900,460][960,500]" />
    <node index="3" text="必須です" resource-id="" class="android.widget.TextView" content-desc="" bounds="[0,0][0,0]" />
  </node>
</hierarchy>`;

  it('文字を含む部品（text・content-desc）の枠を返す。大きさの無いものは返さない', () => {
    expect(findTextBounds(SCREEN, '必須です')).toEqual([
      { x: 40, y: 460, width: 360, height: 40 },
      { x: 900, y: 460, width: 60, height: 40 },
    ]);
  });

  it('無ければ空', () => {
    expect(findTextBounds(SCREEN, '電話')).toEqual([]);
    expect(findTextBounds(SCREEN, '')).toEqual([]);
  });
});

/**
 * **ボタンの字は除く**（2026-12-17・束 C）。期待結果 `「保存」が表示される（ボタンの字は除く）` は、
 * 部品の木からその種類（と、その中の字）を飛ばした文字で見る。種類の見分けは押すときと同じ `isKind`。
 */
describe('screenText — 種類の字を除く', () => {
  const XML = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node text="" class="android.widget.FrameLayout" content-desc="" bounds="[0,0][1080,2220]">
    <node text="保存しました" class="android.widget.TextView" content-desc="" bounds="[0,0][200,100]" />
    <node text="保存" class="android.widget.Button" content-desc="" bounds="[0,100][200,200]" clickable="true" />
    <node text="" class="android.widget.Button" content-desc="閉じる" bounds="[0,200][200,300]" clickable="true">
      <node text="閉じる" class="android.widget.TextView" content-desc="" bounds="[0,200][200,300]" />
    </node>
    <node text="" class="androidx.recyclerview.widget.RecyclerView" content-desc="" bounds="[0,400][1080,1000]">
      <node text="山田 太郎" class="android.widget.TextView" content-desc="" bounds="[0,400][500,500]" />
    </node>
  </node>
</hierarchy>`;

  it('ボタンを除くと、ボタンの text・content-desc と、ボタンの中の字が消える', () => {
    const lines = screenText(XML, 'button').split('\n');
    expect(lines).toEqual(['保存しました', '山田 太郎']);
  });

  it('セルを除くと、一覧の中の字が消える', () => {
    expect(screenText(XML, 'cell').split('\n')).toEqual([
      '保存しました',
      '保存',
      '閉じる',
      '閉じる',
    ]);
  });

  it('種類を渡さなければ今までどおり全部', () => {
    expect(screenText(XML).split('\n')).toEqual([
      '保存しました',
      '保存',
      '閉じる',
      '閉じる',
      '山田 太郎',
    ]);
  });
});
