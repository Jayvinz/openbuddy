/**
 * Final wrap-up pass over the acceptance checklist items that only exist in the UI (docs §10).
 *
 * Each check prints PASS/FAIL with the observed value, so the doc can be updated from evidence
 * rather than from reading the source.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/wrapup');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'repo');
fs.mkdirSync(workspace, { recursive: true });

const now = new Date().toISOString();
const projects = [
  {
    id: 'prj_full',
    name: '多文件夹组',
    folders: [
      { path: workspace, primary: true },
      { path: path.join(root, 'second'), primary: false },
    ],
    sortOrder: 0,
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  },
];
const sessions = [
  { id: 'ses_a', title: '已归组任务', projectId: 'prj_full', harnessId: 'mock', status: 'completed', createdAt: now, updatedAt: now, cwd: workspace },
  { id: 'ses_b', title: '未归组任务', projectId: null, harnessId: 'mock', status: 'completed', createdAt: now, updatedAt: now, cwd: workspace },
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions, settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

// A second data dir with nothing at all, for the empty-state check.
const emptyRoot = path.join(root, 'empty');
fs.mkdirSync(path.join(emptyRoot, 'data'), { recursive: true });
fs.mkdirSync(path.join(emptyRoot, 'repo'), { recursive: true });
fs.writeFileSync(
  path.join(emptyRoot, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects: [], sessions: [], settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4914,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});
const emptyServer = await createOpenBuddyServer({
  port: 4915,
  dataDir: path.join(emptyRoot, 'data'),
  workspaceRoot: path.join(emptyRoot, 'repo'),
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

// ---------- empty state: all three sections ----------
await page.goto('http://127.0.0.1:4915/', { waitUntil: 'networkidle' });
await page.waitForSelector('.sidebar', { timeout: 10000 });
const sectionTitles = await page.$$eval('.sidebar-section .section-title', (els) => els.map((e) => e.textContent.trim()));
check('three sections render in order', JSON.stringify(sectionTitles) === '["置顶","最近","分组"]', sectionTitles.join(' > '));

const pinEmpty = await page.locator('.section-pinned .section-empty').textContent().catch(() => null);
const pinClickable = await page
  .locator('.section-pinned .section-empty')
  .evaluate((el) => {
    // 「拖到此处置顶」 must be提示文字 only — no click handler, not a button.
    const tag = el.tagName.toLowerCase();
    const inButton = Boolean(el.closest('button, a, [role="button"]'));
    return tag === 'div' && !inButton;
  })
  .catch(() => null);
check('pinned empty hint is not clickable', pinClickable === true, `text="${pinEmpty?.trim()}"`);

const recentEmpty = await page.locator('.section-recent .section-empty').textContent().catch(() => null);
check('recent empty hint', recentEmpty?.trim() === '暂无任务', `text="${recentEmpty?.trim()}"`);

const groupsEmpty = await page.locator('.section-groups .sidebar-empty').textContent().catch(() => null);
check(
  'groups empty state (deviation: 还没有分组 instead of 暂无任务)',
  Boolean(groupsEmpty && groupsEmpty.includes('还没有分组')),
  `text="${groupsEmpty?.trim().replace(/\s+/g, ' ')}"`,
);

// ---------- group row: default expanded, count survives collapsing ----------
await page.goto('http://127.0.0.1:4914/', { waitUntil: 'networkidle' });
await page.waitForSelector('.project-head', { timeout: 10000 });

const bodyVisible = (await page.locator('.project-sessions').count()) > 0;
check('groups default to expanded', bodyVisible, `.project-sessions present=${bodyVisible}`);

const countBefore = await page.locator('.project-count').first().textContent();
await page.locator('.project-main').first().click();
await page.waitForTimeout(300);
const bodyAfterCollapse = await page.locator('.project-sessions').count();
const countAfter = await page.locator('.project-count').first().textContent();
check('count still shown while collapsed', bodyAfterCollapse === 0 && countAfter?.trim() === countBefore?.trim(), `before=${countBefore?.trim()} after=${countAfter?.trim()}`);
await page.locator('.project-main').first().click();
await page.waitForTimeout(300);

// ---------- ownership: grouped task hidden from recent, ungrouped present ----------
const recentTitles = await page.$$eval('.section-recent .session-title', (els) => els.map((e) => e.textContent.trim()));
check(
  'grouped task hidden from recent (hideOtherSectionsInRecent default on)',
  !recentTitles.includes('已归组任务') && recentTitles.includes('未归组任务'),
  JSON.stringify(recentTitles),
);

// toggle the switch: grouped tasks must then also appear in recent
await page.locator('.section-recent .section-head .section-action').first().click();
await page.waitForTimeout(200);
const menuItems = await page.$$eval('.section-recent .project-menu button', (els) => els.map((e) => e.textContent.trim()));
const toggle = page.locator('.section-recent .project-menu button', { hasText: '隐藏其他分区的任务' }).first();
if (await toggle.count()) await toggle.click();
await page.waitForTimeout(600);
const recentTitles2 = await page.$$eval('.section-recent .session-title', (els) => els.map((e) => e.textContent.trim()));
check('switch off -> grouped task also appears in recent', recentTitles2.includes('已归组任务'), JSON.stringify(recentTitles2));

await page.close();

// ---------- 16-folder cap: the add button is disabled at the ceiling ----------
const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page2.goto('http://127.0.0.1:4914/', { waitUntil: 'networkidle' });
await page2.locator('button[aria-label="多文件夹组 分组操作"]').first().click();
await page2.locator('.project-menu button:has-text("编辑分组")').first().click();
await page2.waitForSelector('.modal-card', { timeout: 5000 });
const folderInput = page2.locator('.modal-card .folder-add input');
const addBtn = page2.locator('.modal-card .folder-add button');
// Start from a clean list of 1 (the group's primary folder): remove the extras if the fixture
// already had 2, so "how many clicks until the cap" is a real count.
const countFolders = () => page2.locator('.modal-card .folder-row').count();
let added = 0;
while ((await countFolders()) < 16 && added < 25) {
  const before = await countFolders();
  await folderInput.fill(path.join(workspace, `extra-${added + 1}`));
  await addBtn.click();
  await page2.waitForTimeout(100);
  const after = await countFolders();
  if (after !== before + 1) {
    check('folder add stopped early', false, `stuck at ${after} rows`);
    break;
  }
  added += 1;
}
const rows = await countFolders();
const fieldCount = await page2.locator('.modal-card .field-count').first().textContent();
const inputDisabled = await folderInput.isDisabled();
const btnDisabled = await addBtn.isDisabled();
const btnTitle = await addBtn.getAttribute('title');
// With the input still holding a path, a disabled button can only mean "at the cap".
await folderInput.fill(path.join(workspace, 'seventeenth')).catch(() => {});
await page2.waitForTimeout(150);
const btnDisabledWithText = await addBtn.isDisabled();
check(
  'add-folder button disabled at the 16 cap',
  rows === 16 && inputDisabled && btnDisabledWithText && btnTitle === '已达到 16 个文件夹上限',
  `rows=${rows} count="${fieldCount?.trim()}" inputLocked=${inputDisabled} btnDisabled=${btnDisabledWithText} title="${btnTitle}"`,
);
await page2.screenshot({ path: '.tmp-manual/shots/folder-cap.png' });

await page2.locator('.modal-card .modal-close').click().catch(() => {});
await page2.close();
await browser.close();

await server.close();
await emptyServer.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
fs.rmSync(root, { recursive: true, force: true });
if (failed.length) process.exitCode = 1;
