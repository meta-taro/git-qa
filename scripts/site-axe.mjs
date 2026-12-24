/**
 * **配布ページ（`site/`）を axe で測り、違反が 1 つでもあれば落ちる**（2026-12-25）。
 *
 *   pnpm check:site-a11y
 *
 * 目安は WCAG 2.2 AA。全ページを 4 つの幅（1280・390・320・200% 拡大＝640）で測る。
 * 狭い幅でだけ出る違反がある（横に送れる箱にキーボードで入れない、など・2026-12-25 に実際に出た）。
 *
 * ブラウザは入っている Chrome を使う（`channel: 'chrome'`）。Playwright のブラウザを落とさない。
 * 頁は手元で出す（本番を見に行かない。直したものを出す前に確かめるため）。
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AxeBuilder } from '@axe-core/playwright';
import { chromium } from 'playwright-core';

const SITE = fileURLToPath(new URL('../site/', import.meta.url));

const PAGES = [
  '',
  'en/',
  'download.html',
  'releases.html',
  'roadmap.html',
  'cases/',
  'cases/agent-mcp.html',
  'cases/regression-sheet.html',
  'cases/who-verified.html',
];

const VIEWS = [
  { name: '1280', width: 1280, height: 900 },
  { name: '390', width: 390, height: 844 },
  { name: '320', width: 320, height: 640 },
  { name: '200%', width: 640, height: 450 },
];

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
};

/** `site/` をそのまま出す。外の通信（アクセス解析）は止める（測る相手は頁だけ）。 */
function serve() {
  const server = createServer((request, response) => {
    let path = decodeURIComponent((request.url ?? '/').split('?')[0]);
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(SITE, path));
    if (!file.startsWith(SITE)) {
      response.writeHead(403).end();
      return;
    }
    readFile(file).then(
      (body) => {
        response.writeHead(200, {
          'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        });
        response.end(body);
      },
      () => {
        response.writeHead(404).end();
      },
    );
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve(server);
    });
  });
}

const server = await serve();
const base = `http://127.0.0.1:${String(server.address().port)}/`;
const browser = await chromium.launch({ channel: 'chrome' });
let found = 0;
try {
  for (const page of PAGES) {
    for (const view of VIEWS) {
      const context = await browser.newContext({
        viewport: { width: view.width, height: view.height },
      });
      await context.route(/^https?:\/\/(?!127\.0\.0\.1)/, (route) => route.abort());
      const tab = await context.newPage();
      await tab.goto(base + page, { waitUntil: 'load' });
      const result = await new AxeBuilder({ page: tab }).withTags(TAGS).analyze();
      for (const v of result.violations) {
        found += v.nodes.length;
        console.error(
          `✗ /${page}（${view.name}）${v.id}（${v.impact ?? ''}・${String(v.nodes.length)} か所）: ${v.help}`,
        );
        for (const node of v.nodes.slice(0, 3)) console.error(`    ${node.target.join(' ')}`);
      }
      await context.close();
    }
  }
} finally {
  await browser.close();
  server.close();
}

if (found > 0) {
  console.error(`[site-a11y] axe の違反が ${String(found)} か所ある（WCAG 2.2 AA）`);
  process.exit(1);
}
console.log(
  `[site-a11y] ${String(PAGES.length)} 頁 × ${String(VIEWS.length)} 幅で、axe の違反は 0`,
);
