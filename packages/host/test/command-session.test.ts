import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createCommandSession } from '../src/command-session.js';

/**
 * **画面の無い相手のセッション**（C146）。流す前に人に全文を見せ、押されたら流す。
 * 流す場所はシートの置き場所。ファイルの末尾も、その中だけを読む。
 */
let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'git-qa-cmd-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const make = (confirm: (command: string) => Promise<boolean> = () => Promise.resolve(true)) =>
  createCommandSession({
    cwd: dir,
    confirm,
    timeoutMs: 5000,
    echo: () => undefined,
    build: { source: 'example/cli', label: 'dev' },
  });

describe('createCommandSession', () => {
  it('人に全文を見せてから流し、出力と終了コードを返す', async () => {
    const asked: string[] = [];
    const { session } = make((command) => {
      asked.push(command);
      return Promise.resolve(true);
    });
    const outcome = await session.runCommand?.('echo hello && exit 3');
    expect(asked).toEqual(['echo hello && exit 3']);
    expect(outcome?.output).toContain('hello');
    expect(outcome?.exitCode).toBe(3);
    expect(outcome?.timedOut).toBe(false);
    expect(session.target.kind).toBe('command');
  });

  it('人が押さなければ流さない', async () => {
    const { session } = make(() => Promise.resolve(false));
    await writeFile(join(dir, 'keep.txt'), 'x');
    await expect(session.runCommand?.('rm keep.txt')).rejects.toThrow(/流さなかった/);
    const { readFile } = await import('node:fs/promises');
    expect(await readFile(join(dir, 'keep.txt'), 'utf8')).toBe('x');
  });

  it('シートの置き場所で流す', async () => {
    await writeFile(join(dir, 'marker.txt'), 'here');
    const { session } = make();
    const outcome = await session.runCommand?.('cat marker.txt');
    expect(outcome?.output).toContain('here');
  });

  it('上限を過ぎたら止める', async () => {
    const { session } = createCommandSession({
      cwd: dir,
      confirm: () => Promise.resolve(true),
      timeoutMs: 200,
      echo: () => undefined,
      build: { source: 'example/cli', label: 'dev' },
    });
    const outcome = await session.runCommand?.('sleep 5');
    expect(outcome?.timedOut).toBe(true);
    expect(outcome?.exitCode).toBeNull();
  });

  it('画面の文字は、最後に流したコマンドの出力', async () => {
    const { session, lastOutput } = make();
    expect(lastOutput()).toBe('');
    await session.runCommand?.('echo one');
    expect(lastOutput()).toContain('one');
  });

  it('ファイルの末尾を、置き場所の中だけ読む', async () => {
    await mkdir(join(dir, 'logs'));
    const lines = Array.from({ length: 30 }, (_, i) => `line ${String(i + 1)}`).join('\n');
    await writeFile(join(dir, 'logs', 'out.log'), `${lines}\n`);
    const { session } = make();
    const tail = (await session.readFileTail?.('logs/out.log')) ?? '';
    expect(tail).toContain('line 30');
    expect(tail).not.toContain('line 10\n');
    await expect(session.readFileTail?.('../outside.log')).rejects.toThrow(/置き場所の外/);
    await expect(session.readFileTail?.('/etc/hosts')).rejects.toThrow(/置き場所の外/);
  });
});
