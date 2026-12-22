import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';

import type { CommandOutcome, TargetSession } from '@git-qa/core';

import { killTree } from './app.js';

/**
 * **画面の無い相手のセッション**（C146）。CLI・バッチ・サーバの試験を、シートから流す。
 *
 * 映像の代わりに、**流した人の端末へ出力をそのまま流す**（`echo`）。人はそれを見て判定を置く。
 * **流す前に、毎回全文を人に見せて、人が押してから流す**（`confirm`）—— シートに書いた文字列は
 * そのままシェルへ渡るので、押す人の居ない入口ではこのセッションを作らない。
 */
export interface CommandSessionOptions {
  /** 流す場所。**シートの置き場所。**ファイルの末尾もこの中だけを読む。 */
  readonly cwd: string;
  /** 全文を人に見せて、流してよいかを聞く。`false` なら流さない。 */
  readonly confirm: (command: string) => Promise<boolean>;
  /** 1 本の上限。過ぎたら木ごと止める。 */
  readonly timeoutMs: number;
  /** 出力を、出た順にそのまま人へ流す。 */
  readonly echo: (chunk: string) => void;
  readonly build: { readonly source: string; readonly label: string };
}

/** 末尾として返す行の数（既定）。 */
const TAIL_LINES = 20;

export function createCommandSession(options: CommandSessionOptions): {
  session: TargetSession;
  /** 最後に流したコマンドの出力。**画面の文字**として読む（`「…」と表示される`）。 */
  lastOutput: () => string;
} {
  let last = '';
  let closed = false;
  let open = false;

  const runCommand = async (command: string): Promise<CommandOutcome> => {
    if (!(await options.confirm(command))) {
      throw new Error(`人が流さなかった: ${command}`);
    }
    const outcome = await spawnShell(command, options);
    last = outcome.output;
    return outcome;
  };

  const readFileTail = async (path: string, lines = TAIL_LINES): Promise<string> => {
    const full = resolve(options.cwd, path);
    const inside = relative(options.cwd, full);
    // **置き場所の外は読まない。**シートから人の家のファイルを証跡へ写させない。
    if (isAbsolute(path) || inside.startsWith('..') || isAbsolute(inside)) {
      throw new Error(`シートの置き場所の外は読まない: ${path}`);
    }
    const text = await readFile(full, 'utf8');
    return text.trimEnd().split(/\r?\n/).slice(-lines).join('\n');
  };

  const session: TargetSession = {
    target: { kind: 'command', build: options.build },
    liveView: {
      get isOpen() {
        return open;
      },
      transport: {
        kind: 'external-window',
        label: 'このターミナル（コマンドの出力をそのまま流す）',
      },
      open: () => {
        open = true;
        return Promise.resolve();
      },
      close: () => {
        open = false;
        return Promise.resolve();
      },
    },
    // **録る画面が無い。**出力は `run.json` の `commands` に残る。
    recording: {
      requested: false,
      start: () => Promise.resolve(),
      stop: () =>
        Promise.resolve({
          state: 'unsupported',
          reason: '画面の無い相手（出力は commands に残る）',
        }),
    },
    get isClosed() {
      return closed;
    },
    act: () => Promise.reject(new Error('画面の無い相手には押す所が無い（「…」を流す、と書く）')),
    observe: () =>
      Promise.resolve({ kind: 'command', capturedAt: new Date().toISOString(), raw: last }),
    screenshot: () =>
      Promise.reject(new Error('画面の無い相手には絵が無い（出力は run.json の commands に残る）')),
    runCommand,
    readFileTail,
    close: () => {
      closed = true;
      return Promise.resolve();
    },
  };
  return { session, lastOutput: () => last };
}

/** シェルで 1 本流す。標準出力と標準エラーを出た順に合わせる。 */
function spawnShell(command: string, options: CommandSessionOptions): Promise<CommandOutcome> {
  const began = Date.now();
  return new Promise((done, fail) => {
    const child = spawn(command, {
      cwd: options.cwd,
      shell: true,
      // 群を分けて、時間切れで木ごと止められるようにする（`killTree`）。
      detached: process.platform !== 'win32',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const take = (chunk: Buffer): void => {
      const text = chunk.toString('utf8');
      output += text;
      options.echo(text);
    };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, options.timeoutMs);
    child.on('error', (error) => {
      clearTimeout(timer);
      fail(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      done({
        output,
        exitCode: timedOut ? null : code,
        timedOut,
        durationMs: Date.now() - began,
      });
    });
  });
}
