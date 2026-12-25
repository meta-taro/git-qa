#!/usr/bin/env node
/**
 * 公開リポに書く文の検査。
 *
 *   node scripts/public-text.mjs hook               Claude Code の PreToolUse（標準入力に JSON）。止めるときは exit 2
 *   node scripts/public-text.mjs commit-msg <file>  git の commit-msg。止めるときは exit 1
 *
 * 禁止語の一覧（1 行 1 語・grep -E の正規表現）は、一覧そのものが人の名前なのでリポの外に置く。
 * 既定は ~/.claude/deny-words.txt。GIT_QA_DENY_WORDS_FILE で差し替える。
 * 見つけた語そのものは出さず、一覧の何行目かだけを出す（端末の出力を貼られても漏れないように）。
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const ATTRIBUTION = /の(指示|依頼|要望|指摘)/;
const DATE_ONLY = /[（(]\d{4}-\d{2}-\d{2}[）)]/;

// 生成物。Lighthouse の報告は base64 の画像を含み、短い語が偶然に当たる。
const GENERATED = /^docs\/lighthouse\/|(^|\/)(pnpm-lock\.yaml|Cargo\.lock)$/;

const SLASH = new Set([
  'ts',
  'tsx',
  'js',
  'mjs',
  'cjs',
  'rs',
  'swift',
  'kt',
  'java',
  'c',
  'h',
  'go',
  'css',
]);
const HASH = new Set(['sh', 'bash', 'zsh', 'yml', 'yaml', 'toml', 'py', 'rb', 'ps1']);
const HTML = new Set(['html', 'xml', 'svg', 'vue']);

const extOf = (path) => {
  const name = path.split('/').pop() ?? '';
  if (name === 'pre-commit' || name === 'pre-push' || name === 'commit-msg') return 'sh';
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
};

export function isCommentLine(path, line) {
  const ext = extOf(path);
  const t = line.trim();
  if (SLASH.has(ext)) {
    return /^(\/\/|\/\*|\*)/.test(t) || /\s\/\/\s/.test(line) || /\s\/\*/.test(line);
  }
  if (HASH.has(ext)) return (t.startsWith('#') && !t.startsWith('#!')) || /\s#\s/.test(line);
  if (HTML.has(ext)) return t.startsWith('<!--') || t.includes('<!--');
  return false;
}

export function loadWords(text) {
  return text
    .split('\n')
    .map((w, i) => ({ n: i + 1, w: w.trim() }))
    .filter(({ w }) => w !== '' && !w.startsWith('#'))
    .map(({ n, w }) => ({ n, re: new RegExp(w) }));
}

const hitWords = (text, words) => words.filter(({ re }) => re.test(text)).map(({ n }) => n);

function readWords(required) {
  const file = process.env.GIT_QA_DENY_WORDS_FILE || join(homedir(), '.claude', 'deny-words.txt');
  if (!existsSync(file)) {
    if (required) return { error: `禁止語の一覧が無い（${file}）。置いてから書き直す` };
    return { words: [] };
  }
  const words = loadWords(readFileSync(file, 'utf8'));
  if (words.length === 0 && required) return { error: `禁止語の一覧が空（${file}）` };
  return { words };
}

const gitOut = (args, cwd) => {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return '';
  }
};

// 一覧を持たない外の協力者は止めない。このリポの持ち主の手元では、一覧が無いことを見逃さない。
function ownRepo(cwd) {
  const flag = process.env.GIT_QA_DENY_WORDS_REQUIRED;
  if (flag !== undefined) return flag === '1';
  return /[/:]meta-taro\/git-qa(\.git)?$/.test(gitOut(['remote', 'get-url', 'origin'], cwd).trim());
}

function commentProblems(path, text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (!isCommentLine(path, line)) return;
    if (ATTRIBUTION.test(line))
      out.push(`${i + 1} 行目のコメントに出どころ（誰が言ったか）がある。なぜ要るかだけを書く`);
    if (DATE_ONLY.test(line))
      out.push(`${i + 1} 行目のコメントに日付だけの括弧がある。いつ直したかは commit の文に書く`);
  });
  return out;
}

function hook(input) {
  const req = JSON.parse(input || '{}');
  const ti = req.tool_input ?? {};
  const cwd = req.cwd || process.cwd();
  const topRaw = gitOut(['rev-parse', '--show-toplevel'], cwd).trim();
  if (!topRaw || !ti.file_path) return 0;
  const top = real(resolve(topRaw));
  const rel = relative(
    top,
    real(isAbsolute(ti.file_path) ? ti.file_path : resolve(cwd, ti.file_path)),
  )
    .split(sep)
    .join('/');
  if (rel.startsWith('..') || isAbsolute(rel)) return 0;
  if (GENERATED.test(rel)) return 0;
  // git に入らない手元の記録は公開されない。そこで止めると、記録を書く手が止まる。
  if (ignored(top, rel)) return 0;

  const text = [ti.content, ti.new_string, ...(ti.edits ?? []).map((e) => e.new_string)]
    .filter((s) => typeof s === 'string')
    .join('\n');
  const { words, error } = readWords(ownRepo(top));
  if (error) return block([error]);
  const problems = hitWords(text, words).map(
    (n) => `禁止語 #${n} に一致（人の名前・社内の呼び名は公開リポに書かない）`,
  );
  problems.push(...commentProblems(rel, text));
  return problems.length ? block(problems.map((p) => `${rel}: ${p}`)) : 0;
}

// 同じ場所が 2 つの名前を持つことがある（mac の /var と /private/var、Windows の短い名前 RUNNER~1 と長い名前）。
// git の答えと書き込む先の両方を OS の本当の名前に揃えないと、リポの中の書き込みを外と読み違えて素通りさせる。
function real(path) {
  if (existsSync(path)) return realpathSync.native(path);
  const parent = dirname(path);
  return parent === path ? path : join(real(parent), basename(path));
}

function ignored(top, rel) {
  try {
    execFileSync('git', ['check-ignore', '-q', '--no-index', rel], { cwd: top, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function block(lines) {
  process.stderr.write(
    `[公開する文の検査] 書き込みを止めた:\n${lines.map((l) => `  - ${l}`).join('\n')}\n`,
  );
  return 2;
}

/** 新しく足したコメント（1 つ＝続いた行のかたまり）。既にある行から一続きを削っただけの行は数えない。 */
export function addedComments(diff) {
  const blocks = [];
  let file = '';
  let removed = [];
  let ln = 0;
  let last = -2;
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) {
      file = raw.startsWith('+++ b/') ? raw.slice(6) : '';
      removed = [];
      last = -2;
      continue;
    }
    if (raw.startsWith('--- ')) continue;
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(raw);
    if (hunk) {
      ln = Number(hunk[1]);
      continue;
    }
    if (!file || GENERATED.test(file)) continue;
    if (raw.startsWith('-')) {
      removed.push(raw.slice(1).trim());
      continue;
    }
    if (!raw.startsWith('+')) continue;
    const line = raw.slice(1);
    const fresh = isCommentLine(file, line) && !removed.some((r) => shrunkFrom(line.trim(), r));
    if (fresh) {
      if (last !== ln - 1) blocks.push({ file, line: ln });
      last = ln;
    }
    ln++;
  }
  return blocks;
}

/** a が r から一続きの部分を削った（または同じ）ものか。 */
function shrunkFrom(a, r) {
  if (a.length > r.length) return false;
  let p = 0;
  while (p < a.length && a[p] === r[p]) p++;
  let s = 0;
  while (s < a.length - p && a[a.length - 1 - s] === r[r.length - 1 - s]) s++;
  return p + s >= a.length;
}

export function parseMessage(text) {
  const lines = text.split('\n').filter((l) => !l.startsWith('#'));
  const subjectAt = lines.findIndex((l) => l.trim() !== '');
  const rest = lines.slice(subjectAt + 1);
  const intent = [];
  const body = [];
  let inIntent = false;
  for (const l of rest) {
    if (l.trim() === 'コメントの意図:') {
      inIntent = true;
      continue;
    }
    if (inIntent && /^\s*-\s+\S/.test(l)) {
      intent.push(l);
      continue;
    }
    inIntent = false;
    if (l.trim() === '' || /^[A-Za-z-]+: \S/.test(l)) continue;
    body.push(l);
  }
  return { all: lines.join('\n'), body, intent };
}

function commitMsg(path) {
  const msg = parseMessage(readFileSync(path, 'utf8'));
  const cwd = process.cwd();
  const { words, error } = readWords(ownRepo(cwd));
  const problems = error ? [error] : [];
  for (const n of hitWords(msg.all, words))
    problems.push(`禁止語 #${n} に一致（commit の文は公開され、消せない）`);
  if (ATTRIBUTION.test(msg.all))
    problems.push('出どころ（誰が言ったか）が書いてある。なぜ要るかを書く');
  if (msg.body.length === 0)
    problems.push('本文が無い。何をしたかだけでなく、なぜ要るかを本文に書く');

  const blocks = addedComments(
    gitOut(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff'], cwd),
  );
  if (blocks.length > 0 && msg.intent.length !== blocks.length) {
    problems.push(
      `足したコメントが ${blocks.length} つある（${blocks.map((b) => `${b.file}:${b.line}`).join('・')}）。` +
        `「コメントの意図:」の節に、1 つごとに「- ファイル:行 なぜ要るか」を 1 行ずつ書く（いま ${msg.intent.length} 行）`,
    );
  }
  if (problems.length === 0) return 0;
  process.stderr.write(
    `[commit の文の検査] 止めた:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`,
  );
  return 1;
}

const [mode, arg] = process.argv.slice(2);
const main =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;
if (!main) {
  // 読み込まれただけ（別の道具から関数を使う）なら、何もしない。
} else if (mode === 'hook') {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (c) => (input += c));
  process.stdin.on('end', () => process.exit(hook(input)));
} else if (mode === 'commit-msg' && arg) {
  process.exit(commitMsg(arg));
} else if (mode !== undefined) {
  process.stderr.write('使い方: public-text.mjs hook | commit-msg <file>\n');
  process.exit(64);
}
