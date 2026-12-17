import { describe, expect, it } from 'vitest';

import { describeAdapterContract } from '@git-qa/core/testing';
import type { TargetAdapter } from '@git-qa/core';

import { createAndroidAdapter, listAndroidDevices, readAndroidScreenText } from '../src/index.js';
import type {
  CommandResult,
  CommandRunner,
  RunningProcess,
  StreamingProcess,
} from '../src/index.js';

const DUMP = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="保存" resource-id="com.example:id/save" content-desc="" bounds="[100,200][300,280]" />
</hierarchy>`;

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

interface Recorded {
  readonly ran: string[][];
  readonly started: string[][];
  readonly streamed: string[][];
  readonly processes: FakeProcess[];
  /** `stream()` が流すもの。テストごとに差し替える。 */
  chunks: Uint8Array[];
}

class FakeProcess implements RunningProcess {
  isRunning = true;
  stop(): Promise<void> {
    this.isRunning = false;
    return Promise.resolve();
  }
}

/**
 * adb / scrcpy の代わり。**端末が無くても契約テストを当てられるようにするためのもの**
 * （product-baseline §4「繋がらない環境でも走る形にする」）。
 */
function fakeRunner(overrides: Record<string, CommandResult> = {}): CommandRunner & Recorded {
  const ran: string[][] = [];
  const started: string[][] = [];
  const streamed: string[][] = [];
  const processes: FakeProcess[] = [];
  const state = { chunks: [] as Uint8Array[] };

  const ok = (stdout: string | Uint8Array = ''): CommandResult => ({
    code: 0,
    stdout: typeof stdout === 'string' ? new TextEncoder().encode(stdout) : stdout,
    stderr: '',
  });

  const defaults: Record<string, CommandResult> = {
    devices: ok('List of devices attached\nemulator-5554\tdevice\n'),
    'shell getprop ro.product.model': ok('sdk_gphone64_arm64\n'),
    'shell getprop ro.build.version.release': ok('12\n'),
    'exec-out screencap -p': ok(PNG),
    'shell cat /sdcard/git-qa-window-dump.xml': ok(DUMP),
  };

  return {
    ran,
    started,
    streamed,
    processes,
    get chunks() {
      return state.chunks;
    },
    set chunks(value: Uint8Array[]) {
      state.chunks = value;
    },
    run(_command, args) {
      ran.push([...args]);
      // -s <serial> は呼び分けの本質ではないので、突き合わせる前に落とす。
      const key = [...args].slice(args[0] === '-s' ? 2 : 0).join(' ');
      return Promise.resolve(overrides[key] ?? defaults[key] ?? ok());
    },
    start(_command, args) {
      started.push([...args]);
      const p = new FakeProcess();
      processes.push(p);
      return p;
    },
    stream(_command, args): StreamingProcess {
      streamed.push([...args]);
      const p = new FakeProcess();
      processes.push(p);
      const queued = state.chunks;
      return Object.assign(p, {
        chunks: {
          // eslint-disable-next-line @typescript-eslint/require-await -- 非同期の口に同期の中身を流す
          async *[Symbol.asyncIterator]() {
            for (const c of queued) yield c;
          },
        },
      });
    },
  };
}

const build = { source: 'example/sample-notes-app', label: 'debug' };

const makeAdapter = (): TargetAdapter =>
  createAndroidAdapter({
    build,
    runner: fakeRunner(),
    now: () => new Date('2026-09-02T00:00:00Z'),
  });

// 実装ごとに当てる束（Issue 002）。ここが通ることが答え合わせになる。
describeAdapterContract('Android（adb / scrcpy を差し替えたもの）', makeAdapter);

describe('接続', () => {
  it('端末の型番と OS の版を target に入れる', async () => {
    const session = await makeAdapter().connect();
    expect(session.target).toEqual({
      kind: 'android',
      device: 'sdk_gphone64_arm64',
      osVersion: '12',
      build,
    });
  });

  it('型番が取れないときは serial で代用する', async () => {
    const runner = fakeRunner({
      'shell getprop ro.product.model': { code: 0, stdout: new Uint8Array(), stderr: '' },
    });
    const session = await createAndroidAdapter({ build, runner }).connect();
    expect(session.target.kind === 'android' && session.target.device).toBe('emulator-5554');
  });

  it('端末が 1 台も無いときは、何が見えていたかを添えて落ちる', async () => {
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\n'),
        stderr: '',
      },
    });
    await expect(createAndroidAdapter({ build, runner }).connect()).rejects.toThrow(
      /1 台も見えていない/,
    );
  });

  it('繋げない状態の端末しか無いときは、その状態を添えて落ちる', async () => {
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\nR3C\tunauthorized\n'),
        stderr: '',
      },
    });
    await expect(createAndroidAdapter({ build, runner }).connect()).rejects.toThrow(
      /R3C=unauthorized/,
    );
  });

  it('端末が複数見えていて serial の指定が無ければ、選ばずに落ちる', async () => {
    // 黙って 1 台目を選ぶと、証跡に書いた相手と実際に触った相手がずれる。
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\nA\tdevice\nB\tdevice\n'),
        stderr: '',
      },
    });
    await expect(createAndroidAdapter({ build, runner }).connect()).rejects.toThrow(
      /2 台見えている/,
    );
  });

  it('serial を指定すれば、複数見えていても繋ぐ', async () => {
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\nA\tdevice\nB\tdevice\n'),
        stderr: '',
      },
    });
    const session = await createAndroidAdapter({ build, runner, serial: 'B' }).connect();
    expect(session.target.kind).toBe('android');
    expect(runner.ran.some((a) => a[0] === '-s' && a[1] === 'B')).toBe(true);
  });

  it('指定した serial が adb に見えていなければ、adb の言い分ではなく、何を書けばよいかで落ちる', async () => {
    // 相手の欄に `dbboard` とだけ書くと、ここまで来て adb が `device 'dbboard' not found` と返す。
    // Android の話が出るので、デスクトップアプリの名前を書いた人は何を間違えたか分からない（2026-12-08・利用者の声）。
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\nemulator-5554\tdevice\n'),
        stderr: '',
      },
    });
    const error: unknown = await createAndroidAdapter({ build, runner, serial: 'dbboard' })
      .connect()
      .then(
        () => undefined,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).toMatch(/「dbboard」という端末は adb に見えていない/);
    expect(message).toMatch(/emulator-5554=device/);
    expect(message).toMatch(/app:dbboard/);
    expect(message).toMatch(/http/);
    // getprop まで進んでいない（adb の生の言い分を出さない）
    expect(runner.ran.some((a) => a.includes('getprop'))).toBe(false);
  });

  it('指定した serial が見えているが device でなければ、その状態を言う', async () => {
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\nR3C\tunauthorized\n'),
        stderr: '',
      },
    });
    await expect(createAndroidAdapter({ build, runner, serial: 'R3C' }).connect()).rejects.toThrow(
      /R3C=unauthorized/,
    );
  });

  it('adb が失敗したら握り潰さずに落ちる', async () => {
    const runner = fakeRunner({
      devices: { code: 1, stdout: new Uint8Array(), stderr: 'adb: no permissions' },
    });
    await expect(createAndroidAdapter({ build, runner }).connect()).rejects.toThrow(
      /no permissions/,
    );
  });
});

describe('操作', () => {
  it('座標のタップをそのまま渡す', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.act({ kind: 'tap', target: { at: 'point', x: 12, y: 34 } });
    expect(runner.ran.at(-1)?.slice(-4)).toEqual(['input', 'tap', '12', '34']);
  });

  it('要素の参照は、画面を読んで座標へ解決してから叩く', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.act({ kind: 'tap', target: { at: 'element', ref: 'com.example:id/save' } });
    expect(runner.ran.at(-1)?.slice(-4)).toEqual(['input', 'tap', '200', '240']);
  });

  it('画面に無い要素を指したら、握り潰さずに落ちる', async () => {
    const session = await makeAdapter().connect();
    await expect(
      session.act({ kind: 'tap', target: { at: 'element', ref: 'com.example:id/nope' } }),
    ).rejects.toThrow(/見つからない要素/);
  });

  /** **名前の頭で押す**（2026-12-14）。1 つに決まるときだけ押し、2 つ以上は候補を言って止まる。 */
  it('頭で指した名前が 1 つなら押し、2 つ以上なら候補を言って止まる', async () => {
    const xml = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node text="受信する" resource-id="" class="android.widget.Button" content-desc="" bounds="[0,0][200,100]" clickable="true" />
  <node text="受信履歴" resource-id="" class="android.widget.Button" content-desc="" bounds="[200,0][400,100]" clickable="true" />
</hierarchy>`;
    const runner = fakeRunner({
      'shell cat /sdcard/git-qa-window-dump.xml': {
        code: 0,
        stdout: new TextEncoder().encode(xml),
        stderr: '',
      },
    });
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.act({ kind: 'tap', target: { at: 'element', ref: '受信す', match: 'prefix' } });
    expect(runner.ran.at(-1)?.slice(-5)).toEqual(['shell', 'input', 'tap', '100', '50']);
    await expect(
      session.act({ kind: 'tap', target: { at: 'element', ref: '受信', match: 'prefix' } }),
    ).rejects.toThrow(/2 つあり.*「受信する」・「受信履歴」/);
  });

  /** **種類で絞る**（2026-12-15・#42 を Android にも）。地の文の「開く」が先に並んでも、ボタンと書けばボタンを押す。 */
  it('種類を書けば、その種類のものだけを押し、無ければ種類を言って止まる', async () => {
    const xml = `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node text="開く" resource-id="" class="android.widget.TextView" content-desc="" bounds="[0,0][200,100]" clickable="true" />
  <node text="開く" resource-id="" class="android.widget.Button" content-desc="" bounds="[0,100][200,200]" clickable="true" />
</hierarchy>`;
    const runner = fakeRunner({
      'shell cat /sdcard/git-qa-window-dump.xml': {
        code: 0,
        stdout: new TextEncoder().encode(xml),
        stderr: '',
      },
    });
    const adapter = createAndroidAdapter({ build, runner });
    expect(adapter.capabilities.elementKinds).toBe(true);
    const session = await adapter.connect();
    await session.act({ kind: 'tap', target: { at: 'element', ref: '開く', kind: 'button' } });
    expect(runner.ran.at(-1)?.slice(-5)).toEqual(['shell', 'input', 'tap', '100', '150']);
    await expect(
      session.act({ kind: 'tap', target: { at: 'element', ref: '開く', kind: 'checkbox' } }),
    ).rejects.toThrow(/チェックボックス.*「開く」/);
  });

  /** **長押し**（2026-12-14）。端末に命令が無いので、同じ点を時間をかけてなぞる。 */
  it('長押しは、同じ点を 800 ms かけてなぞる input swipe になる', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.act({ kind: 'longPress', target: { at: 'point', x: 10, y: 20 } });
    expect(runner.ran.at(-1)?.slice(-8)).toEqual([
      'shell',
      'input',
      'swipe',
      '10',
      '20',
      '10',
      '20',
      '800',
    ]);
  });

  /** **部品の中の座標をなぞる**（2026-12-17・12 月の改善案 D）。枠 [100,200][300,280] の左上からの座標。 */
  it('「保存」の中を (10,10) から (50,50) へ：枠の左上に足した点を、ドラッグの長さでなぞる', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.act({
      kind: 'drag',
      from: { at: 'within', ref: '保存', x: 10, y: 10 },
      to: { at: 'within', ref: '保存', x: 50, y: 50 },
    });
    expect(runner.ran.at(-1)?.slice(-8)).toEqual([
      'shell',
      'input',
      'swipe',
      '110',
      '210',
      '150',
      '250',
      '1200',
    ]);
  });

  it('枠の外の座標は押さずに止まる', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await expect(
      session.act({
        kind: 'drag',
        from: { at: 'within', ref: '保存', x: 0, y: 0 },
        to: { at: 'within', ref: '保存', x: 500, y: 0 },
      }),
    ).rejects.toThrow(/枠の外/);
  });

  it('swipe の所要時間を省くと既定値になる', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.act({
      kind: 'swipe',
      from: { at: 'point', x: 1, y: 2 },
      to: { at: 'point', x: 3, y: 4 },
    });
    expect(runner.ran.at(-1)?.at(-1)).toBe('300');
  });
});

describe('画面の状態', () => {
  it('uiautomator の出力を、解釈せず生のまま返す', async () => {
    const session = await makeAdapter().connect();
    const observation = await session.observe();
    expect(observation.kind).toBe('android');
    expect(observation.raw).toBe(DUMP);
  });

  it('screencap が空を返したら落ちる', async () => {
    // 空の PNG を証跡として残すと、後から「撮れていた」と誤読される。
    const runner = fakeRunner({
      'exec-out screencap -p': { code: 0, stdout: new Uint8Array(), stderr: '' },
    });
    const session = await createAndroidAdapter({ build, runner }).connect();
    await expect(session.screenshot()).rejects.toThrow(/screencap が空/);
  });

  it('前面の窓が撮影を禁じていれば（FLAG_SECURE）、そう言う', async () => {
    // 社内アプリの履歴・詳細の画面で、絵が毎回「空を返した」になった（2026-12-08）。道具の不具合に見える。
    const runner = fakeRunner({
      'exec-out screencap -p': { code: 0, stdout: new Uint8Array(), stderr: '' },
      'shell dumpsys window': {
        code: 0,
        stdout: new TextEncoder().encode(
          '  Window #9 Window{12e75fd u0 com.example.app/.MainActivity}:\n      fl=LAYOUT_IN_SCREEN SECURE HARDWARE_ACCELERATED\n    isVisible=true\n',
        ),
        stderr: '',
      },
    });
    const session = await createAndroidAdapter({ build, runner }).connect();
    await expect(session.screenshot()).rejects.toThrow(/com\.example\.app.*撮影を禁じている/);
  });
});

/**
 * **映像が黒いままの理由**（2026-12-09・主指標の計測で踏んだ）。
 * FLAG_SECURE の窓が見えていると screenrecord は黒い絵を流し続ける。映像は止まっていないので、
 * 人の画面には何も出ず、1 件目で判定を置けずに止まった。
 */
describe('liveBlocker — 映像が本物の画面を映せない理由', () => {
  const windows = (flags: string) =>
    new TextEncoder().encode(
      `  Window #9 Window{12e75fd u0 com.example.app/.MainActivity}:\n      fl=${flags}\n    isVisible=true\n`,
    );

  it('撮影を禁じる窓が見えていれば、パッケージ名と「端末の窓を見て」を言う', async () => {
    const runner = fakeRunner({
      'shell dumpsys window': { code: 0, stdout: windows('LAYOUT_IN_SCREEN SECURE'), stderr: '' },
    });
    const session = await createAndroidAdapter({ build, runner }).connect();
    const said = await session.liveBlocker?.();
    expect(said).toContain('com.example.app');
    expect(said).toContain('FLAG_SECURE');
    expect(said).toContain('端末の窓を見て');
  });

  it('禁じる窓が無ければ、何も言わない', async () => {
    const runner = fakeRunner({
      'shell dumpsys window': { code: 0, stdout: windows('LAYOUT_IN_SCREEN'), stderr: '' },
    });
    const session = await createAndroidAdapter({ build, runner }).connect();
    expect(await session.liveBlocker?.()).toBeUndefined();
  });
});

describe('ライブビュー', () => {
  it('開くと scrcpy が起動し、閉じると止まる', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.liveView.open();
    expect(runner.started).toHaveLength(1);
    expect(runner.processes[0]?.isRunning).toBe(true);
    await session.liveView.close();
    expect(runner.processes[0]?.isRunning).toBe(false);
  });

  it('二重に開いても scrcpy は 1 つ', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.liveView.open();
    await session.liveView.open();
    expect(runner.started).toHaveLength(1);
  });

  it('セッションを閉じるとライブビューも止まる', async () => {
    const runner = fakeRunner();
    const session = await createAndroidAdapter({ build, runner }).connect();
    await session.liveView.open();
    await session.close();
    expect(runner.processes[0]?.isRunning).toBe(false);
    expect(session.liveView.isOpen).toBe(false);
  });
});

describe('ライブビュー（生 H.264 を流す方式）', () => {
  const streaming = (runner: CommandRunner) =>
    createAndroidAdapter({ build, runner, liveView: { mode: 'h264-stream' } });

  it('transport が h264-stream になる', async () => {
    // 受け手は transport の種類を見て、枠の中に描くか別窓かを決める。
    const session = await streaming(fakeRunner()).connect();
    expect(session.liveView.transport.kind).toBe('h264-stream');
  });

  it('端末に何も送り込まず、screenrecord の生 H.264 を流す', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([1])];
    const session = await streaming(runner).connect();
    await session.liveView.open();
    // **読み手が繋いだ時点で起こす。**開いただけでは端末を触らない。
    for await (const _chunk of session.liveView.frames!()) break;

    expect(runner.streamed.at(-1)).toEqual([
      '-s',
      'emulator-5554',
      'exec-out',
      'screenrecord',
      '--output-format=h264',
      '--time-limit=180',
      // 人が判断できる大きさで足りる。大きいほど操作から画面に出るまでが延びる。
      '--size',
      '720x1480',
      '--bit-rate',
      '4000000',
      '-',
    ]);
    // scrcpy は起動しない。
    expect(runner.started).toHaveLength(0);
  });

  it('1 回の長さは 180 秒を超えられない', async () => {
    // screenrecord 側の上限。超える値を渡されたら黙って丸める。
    const runner = fakeRunner();
    const session = await createAndroidAdapter({
      build,
      runner,
      liveView: { mode: 'h264-stream', timeLimitSec: 600 },
    }).connect();
    await session.liveView.open();
    runner.chunks = [new Uint8Array([1])];
    for await (const _chunk of session.liveView.frames!()) break;

    expect(runner.streamed.at(-1)).toContain('--time-limit=180');
  });

  it('流れてきたものを、そのまま読める', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([0, 0, 1, 0x67]), new Uint8Array([0, 0, 1, 0x65])];
    const session = await streaming(runner).connect();
    await session.liveView.open();

    // **繋ぎ直すので、勝手には尽きない**（screenrecord の 180 秒上限があるため）。
    // 流したぶんだけ読んで、中身が変わっていないことを見る。
    const got: Uint8Array[] = [];
    for await (const chunk of session.liveView.frames?.() ?? []) {
      got.push(chunk);
      if (got.length === runner.chunks.length) break;
    }
    expect(got).toEqual(runner.chunks);
  });

  it('開く前に読もうとしたら、空を返さずに落ちる', async () => {
    // 空を返すと「映像が来ない」に化けて、原因が分からなくなる。
    const session = await streaming(fakeRunner()).connect();
    expect(() => session.liveView.frames?.()).toThrow(/開く前に/);
  });

  it('別窓の方式では、映像を読む口を持たない', async () => {
    // 持たせると、別窓なのに映像が来ないのか、来ないだけなのかが区別できない。
    const session = await makeAdapter().connect();
    expect(session.liveView.transport.kind).toBe('external-window');
    // 口そのものが生えていないこと（undefined を返す口がある、ではない）。
    expect('frames' in session.liveView).toBe(false);
  });

  it('閉じると screenrecord も止まる', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([1])];
    const session = await streaming(runner).connect();
    await session.liveView.open();
    // 読み手がいる状態にしてから閉じる（開いただけでは端末を触らない）。
    for await (const _chunk of session.liveView.frames!()) break;
    await session.liveView.close();

    expect(runner.processes.at(-1)?.isRunning).toBe(false);
  });
});

describe('録画', () => {
  const withRecording = (runner: CommandRunner, times: string[]) => {
    let i = 0;
    return createAndroidAdapter({
      build,
      runner,
      recording: { requested: true, runsDir: 'runs/20260902-000000' },
      now: () => new Date(times[Math.min(i++, times.length - 1)] ?? times[0] ?? ''),
    });
  };

  it('録画しない設定なら not_requested を返す（録画失敗と区別できる）', async () => {
    const session = await makeAdapter().connect();
    await session.recording.start(1);
    expect(await session.recording.stop()).toEqual({ state: 'not_requested' });
  });

  it('録画するとケースごとのディレクトリへ出し、長さを返す', async () => {
    const runner = fakeRunner();
    const session = await withRecording(runner, [
      '2026-09-02T00:00:00Z',
      '2026-09-02T00:00:05Z',
    ]).connect();
    await session.recording.start(3);
    const result = await session.recording.stop();
    expect(result).toEqual({
      state: 'recorded',
      /**
       * **証跡は、別の機械でも開ける形で書く**（2026-09-12）。
       *
       * ここは長いあいだ**その機械の絶対パス**を書いていた。ワークスペースごと
       * 人へ渡す前提になったので、**置き場からの相対**にする（画面・動画と同じ形）。
       * 区切りも `/` に揃える —— Windows で録った証跡を macOS で開くため。
       */
      file: 'case-003/screen.mp4',
      durationMs: 5000,
    });
    expect(runner.started.at(-1)?.some((a) => a.startsWith('--record='))).toBe(true);
  });

  it('録画すると言われたのに始まっていなければ failed を返す', async () => {
    // 黙って not_requested にすると「録画オフで走らせた」と区別が付かなくなる（C20）。
    const session = await withRecording(fakeRunner(), ['2026-09-02T00:00:00Z']).connect();
    expect(await session.recording.stop()).toEqual({
      state: 'failed',
      reason: '録画が開始されていない',
    });
  });

  it('ライブビューと録画は別のプロセスにする', async () => {
    // 人が窓を閉じても録画は続くべきで、逆も同じ。
    const runner = fakeRunner();
    const session = await withRecording(runner, ['2026-09-02T00:00:00Z']).connect();
    await session.liveView.open();
    await session.recording.start(1);
    expect(runner.started).toHaveLength(2);
    await session.liveView.close();
    expect(runner.processes[1]?.isRunning).toBe(true);
  });
});

describe('readAndroidScreenText — セッションから画面の文字を取る', () => {
  it('uiautomator の dump から、画面で読める文字を集める', async () => {
    const session = await makeAdapter().connect();

    // 期待結果（「〜と表示される」）との突き合わせに使う所。
    await expect(readAndroidScreenText(session)).resolves.toContain('保存');
  });
});

describe('ライブ映像の繋ぎ直し', () => {
  /**
   * `screenrecord` には 180 秒の上限がある。**人は窓を開けっぱなしにする**ので、
   * 上限で切れたまま黙ると、画面が固まったように見える（実機で 3 時間半後に 0 バイトになった）。
   */
  const take = async (frames: AsyncIterable<Uint8Array>, count: number): Promise<number> => {
    let seen = 0;
    for await (const _chunk of frames) {
      seen += 1;
      if (seen >= count) break;
    }
    return seen;
  };

  it('上限で切れても、繋ぎ直して映像が続く', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([1]), new Uint8Array([2])];
    const adapter = createAndroidAdapter({ build, runner, liveView: { mode: 'h264-stream' } });
    const session = await adapter.connect();
    await session.liveView.open();

    const seen = await take(session.liveView.frames!(), 5);

    expect(seen).toBe(5);
    // 1 本 2 枚しか流れないので、5 枚読むには繋ぎ直しが要る。
    expect(runner.streamed.length).toBeGreaterThanOrEqual(3);
  });

  it('閉じたら繋ぎ直さない（端末を掴んだままにしない）', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([1])];
    const adapter = createAndroidAdapter({ build, runner, liveView: { mode: 'h264-stream' } });
    const session = await adapter.connect();
    await session.liveView.open();

    const frames = session.liveView.frames!();
    for await (const _chunk of frames) {
      await session.liveView.close();
      break;
    }
    const after = runner.streamed.length;
    // 閉じた後に読み直しても、新しい screenrecord は起きない。
    expect(after).toBe(1);
  });
});

describe('映像の読み手が入れ替わったとき', () => {
  const streamingAdapter = (runner: CommandRunner): TargetAdapter =>
    createAndroidAdapter({ build, runner, liveView: { mode: 'h264-stream' } });

  /**
   * **画面を読み込み直すと、橋へ繋ぎ直しに来る**（vite の再読み込み・webview の復帰）。
   * 端末側の映像を 1 回しか流せない作りだと、2 回目は真っ黒になる（**実機で起きた**）。
   */
  const drain = async (frames: AsyncIterable<Uint8Array>, count: number): Promise<number> => {
    let seen = 0;
    for await (const _chunk of frames) {
      seen += 1;
      if (seen >= count) break;
    }
    return seen;
  };

  it('読み直しても、また映像が来る', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([1]), new Uint8Array([2])];
    const session = await streamingAdapter(runner).connect();
    await session.liveView.open();

    expect(await drain(session.liveView.frames!(), 2)).toBe(2);
    // 1 人目が去った後、2 人目が繋いでくる。
    expect(await drain(session.liveView.frames!(), 2)).toBe(2);
  });

  it('読み手が去ったら、端末側の取り込みも止める', async () => {
    const runner = fakeRunner();
    runner.chunks = [new Uint8Array([1])];
    const session = await streamingAdapter(runner).connect();
    await session.liveView.open();

    await drain(session.liveView.frames!(), 1);

    // 止めないと、screenrecord が端末に残り続ける。
    expect(runner.processes.some((p) => !p.isRunning)).toBe(true);
  });
});

describe('listAndroidDevices — 繋がっている端末を並べる', () => {
  /**
   * **アプリを入口にするために要る**（Issue 011 段階 3）。
   * いまはターミナルで `adb devices` を打つしかなく、人が端末を選べない。
   */
  it('見えている端末を返す', async () => {
    const runner = fakeRunner();

    const devices = await listAndroidDevices({ runner });

    expect(devices).toEqual([{ serial: 'emulator-5554', state: 'device' }]);
  });

  it('1 台も見えていなければ空（落とさない）', async () => {
    // **選ぶ前の画面で落とすと、人は次に何をすればよいか分からない。**
    const runner = fakeRunner({
      devices: {
        code: 0,
        stdout: new TextEncoder().encode('List of devices attached\n'),
        stderr: '',
      },
    });

    await expect(listAndroidDevices({ runner })).resolves.toEqual([]);
  });
});

describe('映像が 1 枚も来なかったとき', () => {
  /**
   * **画面が消えていると screenrecord は 1 枚も返さない**（実機で踏んだ）。
   * 「映像が来ない」ではなく「画面が消えている」と言えるようにする。
   */
  const drainAll = async (frames: AsyncIterable<Uint8Array>): Promise<void> => {
    for await (const _chunk of frames) {
      // 1 枚も来ない前提。
    }
  };

  it('画面が消えていたら、そう言う', async () => {
    const runner = fakeRunner({
      'shell dumpsys power': {
        code: 0,
        stdout: new TextEncoder().encode('  mWakefulness=Asleep\n'),
        stderr: '',
      },
    });
    runner.chunks = [];
    const session = await createAndroidAdapter({
      build,
      runner,
      liveView: { mode: 'h264-stream' },
    }).connect();
    await session.liveView.open();

    await expect(drainAll(session.liveView.frames!())).rejects.toThrow(/画面が消えている/);
  });

  /**
   * **検証中にケーブルが抜けることがある**（実物を使った人の報告・Issue 014）。
   * そのとき出ていたのは「screenrecord が映像を 1 枚も返さずに終わった」で、
   * **抜けたことが人に伝わらなかった。**挿し直せば戻る、と言えるようにする。
   */
  it('端末が居なくなっていたら、ケーブルの話をする', async () => {
    const overrides: Record<string, CommandResult> = {};
    const runner = fakeRunner(overrides);
    runner.chunks = [];
    const session = await createAndroidAdapter({
      build,
      runner,
      liveView: { mode: 'h264-stream' },
    }).connect();
    await session.liveView.open();

    // ケーブルが抜けた。adb からも見えなくなる。
    overrides['devices'] = {
      code: 0,
      stdout: new TextEncoder().encode('List of devices attached\n'),
      stderr: '',
    };

    await expect(drainAll(session.liveView.frames!())).rejects.toThrow(
      /ケーブル[\s\S]*emulator-5554|emulator-5554[\s\S]*ケーブル/,
    );
  });

  /**
   * 端末は居て、画面も点いている。**残る原因は、画面を配る口の取り合い。**
   * 端末では `screenrecord` が同時に 1 本しか成立しない。
   *
   * 以前は `screenrecord が映像を 1 枚も返さずに終わった` としか言えず、
   * **人は何をすればいいか分からなかった**（実物を使った人が画面で踏んだ・2026-09-04）。
   */
  it('端末も画面も生きているなら、ほかの実行を疑うよう言う', async () => {
    const runner = fakeRunner({
      'shell dumpsys power': {
        code: 0,
        stdout: new TextEncoder().encode('  mWakefulness=Awake\n'),
        stderr: '',
      },
    });
    runner.chunks = [];
    const session = await createAndroidAdapter({
      build,
      runner,
      liveView: { mode: 'h264-stream' },
    }).connect();
    await session.liveView.open();

    await expect(drainAll(session.liveView.frames!())).rejects.toThrow(
      /ほかに git-qa が動いていたら閉じて/,
    );
  });
});

describe('起動', () => {
  const focused = (pkg: string | null): CommandResult => ({
    code: 0,
    stdout: new TextEncoder().encode(
      pkg === null
        ? '  mCurrentFocus=null\n  mFocusedApp=ActivityRecord{d4 u0 com.android.settings/.Settings t1}\n'
        : `  mCurrentFocus=Window{2c u0 ${pkg}/.Settings}\n`,
    ),
    stderr: '',
  });
  const resolvable = {
    'shell cmd package resolve-activity --brief com.android.settings': {
      code: 0,
      stdout: new TextEncoder().encode(
        'priority=0 isDefault=true\ncom.android.settings/.Settings\n',
      ),
      stderr: '',
    },
  };
  /** 起動のあと `dumpsys window` の返りを、呼ばれた回数で変える。 */
  const runnerFocusingAfter = (nullTimes: number) => {
    const runner = fakeRunner(resolvable);
    const inner = runner.run.bind(runner);
    let started = false;
    let asked = 0;
    runner.run = (command: string, args: readonly string[]) => {
      const key = [...args].slice(args[0] === '-s' ? 2 : 0).join(' ');
      if (key.startsWith('shell am start')) started = true;
      if (started && key === 'shell dumpsys window') {
        asked += 1;
        return Promise.resolve(focused(asked <= nullTimes ? null : 'com.android.settings'));
      }
      return inner(command, args);
    };
    return Object.assign(runner, { asks: () => asked });
  };
  const connectQuick = (runner: ReturnType<typeof fakeRunner>) =>
    createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: () => Promise.resolve(),
    }).connect();

  /**
   * **起動の直後は Splash Screen の窓が前に居て、タップが落ちる。**
   * Android 14 のエミュレータで実測：`mCurrentFocus` は約 1.0 秒 null のままで、その間に送ったタップは効かない
   * （uiautomator の dump には 0.4 秒から要素が出るので、木が安定したかでは分からない）。
   * 起動したら、焦点のある窓が起動したアプリになるまで待ってから次へ進む。
   */
  it('起動したら、焦点のある窓が起動したアプリになるまで待つ', async () => {
    const runner = runnerFocusingAfter(3);
    const session = await connectQuick(runner);

    await session.act({ kind: 'launch', app: 'com.android.settings' });

    expect(runner.asks()).toBe(4);
  });

  it('焦点が付いていれば、1 回見ただけで先へ進む', async () => {
    const runner = runnerFocusingAfter(0);
    const session = await connectQuick(runner);

    await session.act({ kind: 'launch', app: 'com.android.settings' });

    expect(runner.asks()).toBe(1);
  });

  it('焦点がいつまでも付かなくても、上限まで待ったら先へ進む（起動そのものは落とさない）', async () => {
    const runner = runnerFocusingAfter(Number.MAX_SAFE_INTEGER);
    const session = await connectQuick(runner);

    await expect(
      session.act({ kind: 'launch', app: 'com.android.settings' }),
    ).resolves.toBeUndefined();
    expect(runner.asks()).toBeGreaterThan(5);
    expect(runner.asks()).toBeLessThanOrEqual(60);
  });

  it('起動先を端末に聞いてから am start する', async () => {
    const runner = fakeRunner({
      'shell cmd package resolve-activity --brief com.android.settings': {
        code: 0,
        stdout: new TextEncoder().encode(
          'priority=0 isDefault=true\ncom.android.settings/.Settings\n',
        ),
        stderr: '',
      },
      'shell dumpsys window': focused('com.android.settings'),
    });
    const session = await createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: () => Promise.resolve(),
    }).connect();

    await session.act({ kind: 'launch', app: 'com.android.settings' });

    const am = runner.ran.filter((a) => a.includes('am')).map((a) => a.slice(-3).join(' '));
    expect(am).toEqual([
      'am force-stop com.android.settings',
      'start -n com.android.settings/.Settings',
    ]);
  });

  it('端末に無いアプリは、触らずに理由を出す', async () => {
    const runner = fakeRunner({
      'shell cmd package resolve-activity --brief com.example.nope': {
        code: 0,
        stdout: new TextEncoder().encode('No activity found\n'),
        stderr: '',
      },
    });
    const session = await createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
    }).connect();

    await expect(session.act({ kind: 'launch', app: 'com.example.nope' })).rejects.toThrow(
      /com\.example\.nope/,
    );
    expect(
      runner.ran.map((a) => a.join(' ')).filter((c) => c.startsWith('shell am start')),
    ).toEqual([]);
  });
});

/**
 * **画面はすぐには変わらない。**
 *
 * 押した直後に次の操作を送ると、まだ前の画面にいる。文字を送っても行き先が無く、
 * 黙って捨てられる（2026-09-04 の実機実行で 5 件目がこれで FAIL した）。
 * ここは人が待つのと同じで、**少し待ってから次へ行く。**
 */
describe('画面が落ち着くのを待つ', () => {
  it('操作のあいだに待つ', async () => {
    const waited: number[] = [];
    const session = await createAndroidAdapter({
      build,
      runner: fakeRunner(),
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: (ms) => {
        waited.push(ms);
        return Promise.resolve();
      },
    }).connect();

    await session.act({ kind: 'tap', target: { at: 'point', x: 1, y: 2 } });

    expect(waited.length).toBeGreaterThan(0);
  });

  it('まだ出ていない要素は、少し待って探し直す', async () => {
    // 1 回目の dump には無く、2 回目に出てくる画面。
    let dumps = 0;
    const runner = fakeRunner();
    const inner = runner.run.bind(runner);
    runner.run = (command: string, args: readonly string[]) => {
      if (args.join(' ').includes('cat /sdcard/git-qa-window-dump.xml')) {
        dumps += 1;
        return Promise.resolve({
          code: 0,
          stdout: new TextEncoder().encode(dumps === 1 ? '<hierarchy rotation="0" />' : DUMP),
          stderr: '',
        });
      }
      return inner(command, args);
    };

    const session = await createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: () => Promise.resolve(),
    }).connect();

    await session.act({ kind: 'tap', target: { at: 'element', ref: '保存' } });

    expect(dumps).toBeGreaterThan(1);
    expect(runner.ran.at(-1)?.slice(-4)).toEqual(['input', 'tap', '200', '240']);
  });

  it('待っても出てこなければ、見つからないと言う', async () => {
    const runner = fakeRunner({
      'shell cat /sdcard/git-qa-window-dump.xml': {
        code: 0,
        stdout: new TextEncoder().encode('<hierarchy rotation="0" />'),
        stderr: '',
      },
    });
    const session = await createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: () => Promise.resolve(),
    }).connect();

    await expect(
      session.act({ kind: 'tap', target: { at: 'element', ref: '保存' } }),
    ).rejects.toThrow(/保存/);
  });
});

/**
 * **送った文字は、黙って捨てられることがある。**
 *
 * 画面が切り替わった直後は、入力先がまだ受け取れる状態になっていない。
 * 実測（エミュレータ・2026-09-04）では 0.5 秒待っても入らず、1.0 秒で入った。
 * **待つ長さを決め打ちにすると、端末が変わった瞬間に破れる。**
 * だから時間ではなく、**入ったかどうかを見て、入っていなければもう一度送る。**
 */
describe('入力が入ったことを確かめる', () => {
  const empty = () =>
    `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="" focused="true" password="false" class="android.widget.EditText" bounds="[0,0][100,50]" />
</hierarchy>`;

  const typed = (text: string) =>
    `<?xml version='1.0' encoding='UTF-8'?>
<hierarchy rotation="0">
  <node index="0" text="${text}" focused="true" password="false" class="android.widget.EditText" bounds="[0,0][100,50]" />
</hierarchy>`;

  const runnerWithDumps = (dumps: string[]) => {
    const runner = fakeRunner();
    const inner = runner.run.bind(runner);
    let i = 0;
    runner.run = (command: string, args: readonly string[]) => {
      if (args.join(' ').includes('cat /sdcard/git-qa-window-dump.xml')) {
        const xml = dumps[Math.min(i, dumps.length - 1)] ?? '';
        i += 1;
        return Promise.resolve({ code: 0, stdout: new TextEncoder().encode(xml), stderr: '' });
      }
      return inner(command, args);
    };
    return runner;
  };

  const connect = async (runner: ReturnType<typeof fakeRunner>) =>
    createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: () => Promise.resolve(),
    }).connect();

  it('欄が空のままなら、届かなかったのでもう一度送る', async () => {
    // 送る前も送ったあとも空。**届いていない。**
    const runner = runnerWithDumps([empty(), empty(), typed('battery')]);
    const session = await connect(runner);

    await session.act({ kind: 'type', text: 'battery' });

    const sent = runner.ran.filter((a) => a.includes('text') && a.includes('battery'));
    expect(sent).toHaveLength(2);
  });

  it('入っていれば、二度送らない（二重入力にしない）', async () => {
    const runner = runnerWithDumps([empty(), typed('battery')]);
    const session = await connect(runner);

    await session.act({ kind: 'type', text: 'battery' });

    const sent = runner.ran.filter((a) => a.includes('text') && a.includes('battery'));
    expect(sent).toHaveLength(1);
  });

  it('何度送っても入らないなら、諦めて先へ進む（勝手に落とさない）', async () => {
    // 伏せ字の欄のように、入れても画面に出ない欄がある。**入らない＝失敗ではない。**
    // 送る前も後も空のまま。送り直しても入らない。**入らない＝失敗ではない。**
    const runner = runnerWithDumps([empty()]);
    const session = await connect(runner);

    await expect(session.act({ kind: 'type', text: 'battery' })).resolves.toBeUndefined();
  });

  /**
   * **端末の入力方式が、送った文字を変えてしまうことがある。**
   * 実機（ASUS Zenfone / Android 15・日本語）で `wifi` を送ったら「うぃふぃ」が入った。
   * 気づかずに送り直すと、**人の端末に二重に打ち込む**ことになる（実際にそうなった）。
   */
  const field = (text: string, password = false) =>
    `<hierarchy rotation="0"><node index="0" text="${text}" focused="true" password="${String(password)}" class="android.widget.EditText" bounds="[0,0][10,10]" /></hierarchy>`;

  it('別の文字に変わっていたら、送り直さずに理由を出す', async () => {
    const runner = runnerWithDumps([field(''), field('うぃふぃ')]);
    const session = await connect(runner);

    await expect(session.act({ kind: 'type', text: 'wifi' })).rejects.toThrow(/うぃふぃ/);
    const sent = runner.ran.filter((a) => a.includes('text') && a.includes('wifi'));
    expect(sent).toHaveLength(1);
  });

  /**
   * **`input text` は差し込みであって、置き換えではない。**
   * 欄に「Gitqa Taro」が入ったまま「 」を送ると "G itqa Taro" になった（2026-12-08・エミュレータ・主指標の計測で）。
   * シートの「X に Y と入力する」は値を置き換える約束（sheet-writing）なので、入っている文字を先に消す。
   */
  it('欄に文字が入っていれば、終わりへ動かして文字数ぶん消してから打つ（差し込まない）', async () => {
    const runner = runnerWithDumps([field('Gitqa Taro'), field('Hanako')]);
    const session = await connect(runner);

    await session.act({ kind: 'type', text: 'Hanako', target: { at: 'point', x: 5, y: 5 } });

    const joined = runner.ran.map((a) => a.join(' '));
    const tap = joined.findIndex((a) => a.includes('input tap 5 5'));
    const end = joined.findIndex((a) => a.includes('input keyevent KEYCODE_MOVE_END'));
    const del = joined.findIndex((a) => a.includes('KEYCODE_DEL'));
    const text = joined.findIndex((a) => a.includes('input text Hanako'));
    expect(tap).toBeGreaterThanOrEqual(0);
    expect(end).toBeGreaterThan(tap);
    expect(del).toBeGreaterThan(end);
    expect(text).toBeGreaterThan(del);
    // 10 文字ぶん消す（"Gitqa Taro"）
    expect(joined[del]?.split('KEYCODE_DEL')).toHaveLength(11);
  });

  /**
   * **キーボードの下に隠れた要素を押すと、キーボードの字が押される**（2026-12-08・エミュレータ・主指標の計測で "x" が入った）。
   * uiautomator の dump にキーボードは出ないので、`dumpsys window` の ime の枠で隠れているかを見る。
   * 隠れていれば、キーボードを閉じて（ESC）から探し直して押す。
   */
  const keyboardShown = {
    'shell dumpsys window': {
      code: 0,
      stdout: new TextEncoder().encode(
        '  mCurrentFocus=Window{a1 u0 com.example/.Main}\n        InsetsSource id=3 type=ime frame=[0,1517][1080,2400] visibleFrame=[0,1517][1080,2400] visible=true flags=\n',
      ),
      stderr: '',
    },
  };
  const saveAt = (bounds: string) =>
    `<hierarchy rotation="0"><node index="0" text="保存" bounds="${bounds}" /></hierarchy>`;
  const runnerWithKeyboard = (dumps: string[]) => {
    const runner = runnerWithDumps(dumps);
    const inner = runner.run.bind(runner);
    runner.run = (command: string, args: readonly string[]) => {
      const key = [...args].slice(args[0] === '-s' ? 2 : 0).join(' ');
      if (key === 'shell dumpsys window') return Promise.resolve(keyboardShown[key]);
      return inner(command, args);
    };
    return runner;
  };

  it('押す先がキーボードに隠れていれば、キーボードを閉じてから探し直して押す', async () => {
    // 閉じる前は 1600 付近（キーボードの枠の中）、閉じたあとは 900 付近に見える
    const runner = runnerWithKeyboard([
      saveAt('[100,1600][300,1680]'),
      saveAt('[100,900][300,980]'),
    ]);
    const session = await connect(runner);

    await session.act({ kind: 'tap', target: { at: 'element', ref: '保存' } });

    const joined = runner.ran.map((a) => a.join(' '));
    const esc = joined.findIndex((a) => a.includes('input keyevent KEYCODE_ESCAPE'));
    const tap = joined.findIndex((a) => a.includes('input tap 200 940'));
    expect(esc).toBeGreaterThanOrEqual(0);
    expect(tap).toBeGreaterThan(esc);
    expect(joined.some((a) => a.includes('input tap 200 1640'))).toBe(false);
  });

  it('キーボードが出ていても、押す先が隠れていなければ閉じない', async () => {
    const runner = runnerWithKeyboard([saveAt('[100,200][300,280]')]);
    const session = await connect(runner);

    await session.act({ kind: 'tap', target: { at: 'element', ref: '保存' } });

    const joined = runner.ran.map((a) => a.join(' '));
    expect(joined.some((a) => a.includes('KEYCODE_ESCAPE'))).toBe(false);
    expect(joined.some((a) => a.includes('input tap 200 240'))).toBe(true);
  });

  it('座標で指した所がキーボードに隠れていれば、閉じてから同じ座標を押す', async () => {
    const runner = runnerWithKeyboard([saveAt('[100,200][300,280]')]);
    const session = await connect(runner);

    await session.act({ kind: 'tap', target: { at: 'point', x: 500, y: 2000 } });

    const joined = runner.ran.map((a) => a.join(' '));
    const esc = joined.findIndex((a) => a.includes('input keyevent KEYCODE_ESCAPE'));
    const tap = joined.findIndex((a) => a.includes('input tap 500 2000'));
    expect(esc).toBeGreaterThanOrEqual(0);
    expect(tap).toBeGreaterThan(esc);
  });

  it('欄が空なら、消す操作を送らない', async () => {
    const runner = runnerWithDumps([field(''), field('Hanako')]);
    const session = await connect(runner);

    await session.act({ kind: 'type', text: 'Hanako', target: { at: 'point', x: 5, y: 5 } });

    expect(runner.ran.some((a) => a.includes('KEYCODE_DEL'))).toBe(false);
  });

  it('欄を指さない入力でも、焦点の欄に文字が入っていれば消してから打つ', async () => {
    const runner = runnerWithDumps([field('old'), field('new')]);
    const session = await connect(runner);

    await session.act({ kind: 'type', text: 'new' });

    const del = runner.ran.find((a) => a.includes('KEYCODE_DEL'));
    expect(del?.filter((k) => k === 'KEYCODE_DEL')).toHaveLength(3);
  });

  it('伏せ字の欄は責めない（中身が見えないのは当たり前）', async () => {
    const runner = runnerWithDumps([field('', true), field('••••', true)]);
    const session = await connect(runner);

    await expect(session.act({ kind: 'type', text: 'wifi' })).resolves.toBeUndefined();
  });
});

/**
 * **画面が消えたまま走らせると、1 件目が FAIL になる。**
 *
 * 消えている画面でも `uiautomator dump` は前の中身を返し、`am start` も静かに通る。
 * つまり**本当は失敗していないのに、失敗として証跡に残る** — いちばん悪い壊れ方。
 * 実機（ASUS Zenfone / Android 15）で実際にこれが起きた（2026-09-04）。
 *
 * 映像を出すときには既に見ていたが（`liveView.open`）、操作と画面読みでは見ていなかった。
 */
describe('画面が消えていたら、そう言う', () => {
  const asleep = () =>
    fakeRunner({
      'shell dumpsys power': {
        code: 0,
        stdout: new TextEncoder().encode('  mWakefulness=Asleep\n'),
        stderr: '',
      },
    });

  const connect = async (runner: ReturnType<typeof fakeRunner>) =>
    createAndroidAdapter({
      build,
      runner,
      now: () => new Date('2026-09-02T00:00:00Z'),
      sleep: () => Promise.resolve(),
    }).connect();

  it('操作しようとしたら止める', async () => {
    const session = await connect(asleep());

    await expect(session.act({ kind: 'tap', target: { at: 'point', x: 1, y: 2 } })).rejects.toThrow(
      /画面が消えている/,
    );
  });

  it('画面を読もうとしたら止める（消えた画面を「見た」ことにしない）', async () => {
    const session = await connect(asleep());

    await expect(session.observe()).rejects.toThrow(/画面が消えている/);
  });

  it('起きていれば、そのまま通す', async () => {
    const runner = fakeRunner({
      'shell dumpsys power': {
        code: 0,
        stdout: new TextEncoder().encode('  mWakefulness=Awake\n'),
        stderr: '',
      },
    });
    const session = await connect(runner);

    await expect(
      session.act({ kind: 'tap', target: { at: 'point', x: 1, y: 2 } }),
    ).resolves.toBeUndefined();
  });
});

/**
 * **前面に居るアプリ**（C121）。共有の実機を別の人が使い始めていないかを、コアが操作の前後で見比べる。
 */
describe('createAndroidAdapter — 前面のアプリ', () => {
  it('dumpsys window の mCurrentFocus からパッケージを返す', async () => {
    const runner = fakeRunner({
      'shell dumpsys window': {
        code: 0,
        stdout: new TextEncoder().encode(
          '  mCurrentFocus=Window{a1b2c3 u0 com.example.app/com.example.app.MainActivity}\n',
        ),
        stderr: '',
      },
    });
    const session = await createAndroidAdapter({ runner, build: { source: 'test' } }).connect();

    expect(await session.foreground?.()).toBe('com.example.app');
    await session.close();
  });

  it('読めなければ undefined（見張りの口が落ちても、操作は止めない）', async () => {
    const runner = fakeRunner({
      'shell dumpsys window': { code: 1, stdout: new Uint8Array(), stderr: 'error' },
    });
    const session = await createAndroidAdapter({ runner, build: { source: 'test' } }).connect();

    expect(await session.foreground?.()).toBeUndefined();
    await session.close();
  });
});

describe('createAndroidAdapter — ホーム画面のアプリ', () => {
  it('既定のランチャーを端末に聞き、パッケージを返す（一度読んだら覚える）', async () => {
    const runner = fakeRunner({
      'shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME':
        {
          code: 0,
          stdout: new TextEncoder().encode(
            'priority=0 preferredOrder=0 match=0x108000 specificIndex=-1 isDefault=true\ncom.google.android.apps.nexuslauncher/.NexusLauncherActivity\n',
          ),
          stderr: '',
        },
    });
    const session = await createAndroidAdapter({ runner, build: { source: 'test' } }).connect();

    expect(await session.homeApp?.()).toBe('com.google.android.apps.nexuslauncher');
    expect(await session.homeApp?.()).toBe('com.google.android.apps.nexuslauncher');
    expect(runner.ran.filter((args) => args.includes('resolve-activity'))).toHaveLength(1);
    await session.close();
  });

  it('読めなければ undefined（ホームを決めつけない）', async () => {
    const runner = fakeRunner({
      'shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME':
        { code: 0, stdout: new TextEncoder().encode('No activity found\n'), stderr: '' },
    });
    const session = await createAndroidAdapter({ runner, build: { source: 'test' } }).connect();
    expect(await session.homeApp?.()).toBeUndefined();
    await session.close();
  });
});
