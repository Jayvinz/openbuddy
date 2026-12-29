/**
 * Remaining search-dialog interactions (docs §10 搜索): the sidebar button entry, arrow-key
 * cycling, Enter opening a collapsed group's task, and the "仅显示前 50 个" truncation note.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/search-keys');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'ws');
fs.mkdirSync(workspace, { recursive: true });

const now = new Date().toISOString();
const projects = [
  { id: 'prj_k', name: '键位组', folders: [{ path: workspace }], sortOrder: 0, lastActivityAt: now, createdAt: now, updatedAt: now },
];
const mk = (i, title, extra = {}) => ({
  id: `ses_${String(i).padStart(3, '0')}`,
  title,
  projectId: 'prj_k',
  harnessId: 'mock',
  model: null,
  status: 'completed',
  createdAt: now,
  updatedAt: new Date(Date.now() - i * 1000).toISOString(),
  cwd: workspace,
  unread: false,
  ...extra,
});
const sessions = [
  mk(0, '关键词任务一'),
  mk(1, '关键词任务二'),
  mk(2, '关键词任务三'),
  ...Array.from({ length: 60 }, (_, i) => mk(10 + i, `批量填充 ${i}`)),
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions, settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4922,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('http://127.0.0.1:4922/', { waitUntil: 'networkidle' });
await page.waitForSelector('.sidebar', { timeout: 10000 });

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

// ---------- open via the sidebar button (not just Ctrl+K) ----------
await page.locator('.sidebar-search-btn').click();
await page.waitForTimeout(300);
const opened = (await page.locator('.search-panel').count()) > 0;
const focused = await page.evaluate(() => document.activeElement?.tagName === 'INPUT');
check('sidebar search button opens the dialog and focuses the input', opened && focused, `open=${opened} focused=${focused}`);

const meta = (await page.locator('.search-meta').textContent())?.replace(/\s+/g, ' ').trim();
check('empty query shows 最近任务', (meta || '').includes('最近任务'), meta);

// ---------- truncation note with > 50 results ----------
const note = await page.locator('.search-meta-note').textContent().catch(() => null);
check('more than 50 hits shows 仅显示前 50 个', note?.trim() === '仅显示前 50 个', `note="${note?.trim()}"`);

// ---------- arrow keys cycle ----------
const input = page.locator('.search-field input');
await input.fill('关键词');
await page.waitForTimeout(300);
const rows = await page.locator('.search-row').count();
check('three keyword hits', rows === 3, `rows=${rows}`);

const activeIndex = async () => {
  const el = page.locator('.search-row.is-active').first();
  return (await el.count()) ? Number(await el.getAttribute('data-search-index')) : -1;
};
const first = await activeIndex();
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(150);
const second = await activeIndex();
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(150);
const third = await activeIndex();
await page.keyboard.press('ArrowDown');
await page.waitForTimeout(150);
const wrapped = await activeIndex();
await page.keyboard.press('ArrowUp');
await page.waitForTimeout(150);
const upWrapped = await activeIndex();
check(
  'arrows cycle through hits and wrap at both ends',
  first === 0 && second === 1 && third === 2 && wrapped === 0 && upWrapped === 2,
  `${first} -> ${second} -> ${third} -> ${wrapped} -> up ${upWrapped}`,
);

// ---------- Enter opens the highlighted task ----------
await page.keyboard.press('ArrowUp'); // from index 2 back to index 1 (关键词任务二)
await page.waitForTimeout(150);
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
const closed = (await page.locator('.search-panel').count()) === 0;
check('Enter opens the highlighted task and closes the dialog', closed, `closed=${closed}`);

const active = await page.locator('.session-row.active .session-title').first().textContent().catch(() => null);
check('opened task is the highlighted one', (active || '').trim() === '关键词任务二', `active="${active?.trim()}"`);

// ---------- Enter on a collapsed group's hit expands that group ----------
// Collapse the group first, then open a hit inside it.
await page.locator('.section-groups .project-main').first().click();
await page.waitForTimeout(350);
const collapsedNow = (await page.locator('.project-sessions').count()) === 0;

await input.count().catch(() => {});
await page.keyboard.press('Control+k');
await page.waitForTimeout(300);
await page.locator('.search-field input').fill('关键词任务一');
await page.waitForTimeout(300);
await page.keyboard.press('Enter');
await page.waitForTimeout(600);
const expandedAgain = (await page.locator('.project-sessions').count()) > 0;
check('Enter on a collapsed group hit expands the group', collapsedNow && expandedAgain, `collapsedBefore=${collapsedNow} expandedAfter=${expandedAgain}`);

await page.screenshot({ path: '.tmp-manual/shots/search-keys.png' });
await browser.close();
await server.close();
fs.rmSync(root, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('failed:', failed.map((f) => f.name).join(' | '));
  process.exitCode = 1;
}
