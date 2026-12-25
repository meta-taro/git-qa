import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

/**
 * 公開リポに書く文の検査（scripts/public-text.mjs）。
 * 禁止語の一覧はリポの外に置くので、ここでは作った語だけで確かめる。
 */
const script = resolve(import.meta.dirname, '../../../scripts/public-text.mjs');

const ASK = 'の' + '指示';
const DATE_ONLY = '（' + '2026-01-02' + '）';

let dir: string;
let words: string;

const git = (...args: string[]): string =>
  execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' });

const run = (
  args: string[],
  input = '',
  env: Record<string, string> = {},
): { code: number; err: string } => {
  const r = spawnSync('node', [script, ...args], {
    cwd: dir,
    input,
    encoding: 'utf8',
    env: { ...process.env, GIT_QA_DENY_WORDS_FILE: words, ...env },
  });
  return { code: r.status ?? -1, err: r.stderr };
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'public-text-'));
  words = join(mkdtempSync(join(tmpdir(), 'public-text-words-')), 'words.txt');
  writeFileSync(words, 'ほげ山\nfoo-corp[.]example\n');
  git('init', '-q');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'test');
  writeFileSync(join(dir, '.gitignore'), 'notes.md\n');
});

const hook = (tool: string, input: Record<string, unknown>, env = {}) =>
  run(['hook'], JSON.stringify({ tool_name: tool, tool_input: input, cwd: dir }), env);

describe('書き込む前のフック', () => {
  it('禁止語を書けば止める（exit 2）', () => {
    const r = hook('Write', { file_path: join(dir, 'a.ts'), content: 'const x = "ほげ山";\n' });
    expect(r.code).toBe(2);
    expect(r.err).toContain('禁止語 #1');
  });

  it('正規表現の語も効く', () => {
    const r = hook('Edit', {
      file_path: join(dir, 'a.md'),
      old_string: 'a',
      new_string: 'foo-corp.example',
    });
    expect(r.code).toBe(2);
  });

  it('禁止語が無ければ通す（exit 0）', () => {
    const r = hook('Write', { file_path: join(dir, 'a.ts'), content: 'const x = 1;\n' });
    expect(r.code).toBe(0);
  });

  it('MultiEdit の全部を見る', () => {
    const r = hook('MultiEdit', {
      file_path: join(dir, 'a.ts'),
      edits: [
        { old_string: 'a', new_string: 'b' },
        { old_string: 'c', new_string: 'ほげ山' },
      ],
    });
    expect(r.code).toBe(2);
  });

  it('git に入らない手元の記録と、リポの外は見ない', () => {
    expect(hook('Write', { file_path: join(dir, 'notes.md'), content: 'ほげ山' }).code).toBe(0);
    expect(hook('Write', { file_path: join(tmpdir(), 'x.md'), content: 'ほげ山' }).code).toBe(0);
  });

  it('コメントに出どころ（「〜の指示」）を書けば止める', () => {
    const r = hook('Write', {
      file_path: join(dir, 'a.ts'),
      content: `// 人${ASK}で足した\nconst x = 1;\n`,
    });
    expect(r.code).toBe(2);
    expect(r.err).toContain('出どころ');
  });

  it('コメントに日付だけの括弧を書けば止める', () => {
    const r = hook('Write', { file_path: join(dir, 'a.sh'), content: `# 待つ${DATE_ONLY}\n` });
    expect(r.code).toBe(2);
  });

  it('コメントでない行の「〜の指示」は止めない', () => {
    const r = hook('Write', {
      file_path: join(dir, 'a.ts'),
      content: `const label = '人${ASK}を待つ';\n`,
    });
    expect(r.code).toBe(0);
  });

  it('自分のリポで一覧が無ければ、通さずに止める', () => {
    const r = hook(
      'Write',
      { file_path: join(dir, 'a.ts'), content: 'x' },
      { GIT_QA_DENY_WORDS_FILE: join(dir, 'none.txt'), GIT_QA_DENY_WORDS_REQUIRED: '1' },
    );
    expect(r.code).toBe(2);
    expect(r.err).toContain('一覧が無い');
  });
});

const commitMsg = (body: string) => {
  writeFileSync(join(dir, 'MSG'), body);
  return run(['commit-msg', join(dir, 'MSG')]);
};

describe('commit の文の検査（commit-msg）', () => {
  it('題だけの commit は止める', () => {
    const r = commitMsg('fix: something\n\nCo-Authored-By: x <noreply@anthropic.com>\n');
    expect(r.code).toBe(1);
    expect(r.err).toContain('本文');
  });

  it('理由の書いてある文は通す', () => {
    expect(commitMsg('fix: something\n\nThe old order lost the last row.\n').code).toBe(0);
  });

  it('禁止語の入った文は止める', () => {
    expect(commitMsg('fix: something\n\nAsked by ほげ山.\n').code).toBe(1);
  });

  it('「〜の指示」の入った文は止める', () => {
    const r = commitMsg(`fix: something\n\n人${ASK}で直した。\n`);
    expect(r.code).toBe(1);
    expect(r.err).toContain('出どころ');
  });

  it('git の注釈の行（#）は読まない', () => {
    expect(commitMsg('fix: a\n\nWhy it matters.\n# ほげ山\n').code).toBe(0);
  });
});

describe('足したコメントの意図（commit-msg）', () => {
  const stage = (name: string, text: string) => {
    writeFileSync(join(dir, name), text);
    git('add', name);
  };

  it('コメントを足したのに意図の節が無ければ止める', () => {
    stage('a.ts', '// 0 を返すと呼び手が止まる\nconst x = 1;\n');
    const r = commitMsg('feat: a\n\nAdds x.\n');
    expect(r.code).toBe(1);
    expect(r.err).toContain('コメントの意図');
  });

  it('コメント 1 つごとに 1 行あれば通す', () => {
    stage('a.ts', '// 0 を返すと呼び手が止まる\n// 続きの行\nconst x = 1;\n\n/* 別のコメント */\n');
    const r = commitMsg(
      'feat: a\n\nAdds x.\n\nコメントの意図:\n- a.ts:1 0 を返すと止まる理由\n- a.ts:5 外の仕様\n',
    );
    expect(r.code).toBe(0);
  });

  it('数が合わなければ止める', () => {
    stage('a.ts', '// 1 つめ\nconst x = 1;\n// 2 つめ\n');
    const r = commitMsg('feat: a\n\nAdds x.\n\nコメントの意図:\n- a.ts:1 理由\n');
    expect(r.code).toBe(1);
    expect(r.err).toContain('2');
  });

  it('既にあるコメントから日付を削っただけなら、新しいコメントに数えない', () => {
    stage('a.ts', `// 0 を返すと止まる${DATE_ONLY}。\nconst x = 1;\n`);
    git('commit', '-q', '--no-verify', '-m', 'first');
    stage('a.ts', '// 0 を返すと止まる。\nconst x = 1;\n');
    expect(commitMsg('chore: a\n\nDrops the date.\n').code).toBe(0);
  });

  it('文書（.md）の行はコメントに数えない', () => {
    stage('a.md', '# 見出し\n');
    expect(commitMsg('docs: a\n\nAdds a heading.\n').code).toBe(0);
  });
});

// Windows の CI では `bash` が WSL の入口に当たることがあり、git の木を読めない。この検査は Linux の CI と mac の手元で走る。
describe.skipIf(process.platform === 'win32')('個人情報の検査（oss-privacy-check.sh）', () => {
  const check = resolve(import.meta.dirname, '../../../.github/scripts/oss-privacy-check.sh');
  const privacy = (env: Record<string, string>) => {
    const r = spawnSync('bash', [check], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, ...env },
    });
    return { code: r.status ?? -1, err: r.stderr };
  };
  beforeEach(() => {
    writeFileSync(join(dir, 'a.txt'), 'x\n');
    git('add', 'a.txt');
    git('commit', '-q', '--no-verify', '-m', 'first');
  });

  it('持ち主の push で一覧が空なら、飛ばさずに落とす', () => {
    const r = privacy({ OSS_DENY_WORDS: '', OSS_DENY_WORDS_REQUIRED: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('deny-words-missing');
  });

  it('一覧の語は正規表現として当てる', () => {
    writeFileSync(join(dir, 'a.txt'), 'x\nfoo-corp.example\n');
    const r = privacy({ OSS_DENY_WORDS: 'foo-corp[.]example', OSS_DENY_WORDS_REQUIRED: '1' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('added-denyword');
    expect(r.err).not.toContain('foo-corp');
  });

  it('当たらなければ通す', () => {
    writeFileSync(join(dir, 'a.txt'), 'x\ny\n');
    expect(
      privacy({ OSS_DENY_WORDS: 'foo-corp[.]example', OSS_DENY_WORDS_REQUIRED: '1' }).code,
    ).toBe(0);
  });
});
