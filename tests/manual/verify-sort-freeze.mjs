/**
 * Browser check: switching to manual mode must not reshuffle the group list (docs §3.6 / §10).
 *
 * The fixture deliberately sets `sortOrder` to the reverse of the activity order, so any code path
 * that lets `sortOrder` drive the render *before* freezing would show an obvious jump.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/sort-guide');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'repo');
fs.mkdirSync(workspace, { recursive: true });

const t = (minutesAgo) => new Date(Date.now() - minutesAgo * 60000).toISOString();
// Activity order (what the user sees): 最新组 > 中间组 > 最旧组
// sortOrder is the exact reverse, so a naive flip would reverse the visible list.
const projects = [
  { id: 'prj_new', name: '最新组', folders: [{ path: workspace }], sortOrder: 2, pinned: false, lastActivityAt: t(1), createdAt: t(30), updatedAt: t(30) },
  { id: 'prj_mid', name: '中间组', folders: [{ path: workspace }], sortOrder: 1, pinned: false, lastActivityAt: t(10), createdAt: t(20), updatedAt: t(20) },
  { id: 'prj_old', name: '最旧组', folders: [{ path: workspace }], sortOrder: 0, pinned: false, lastActivityAt: t(60), createdAt: t(10), updatedAt: t(10) },
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions: [], settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4916,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const browser = await launchChromium();
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' — ' + detail : '')); };
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const sent = [];
page.on('request', async (req) => {
  if (req.method() === 'PATCH' && req.url().includes('/api/settings')) {
    sent.push(req.postData());
  }
});

await page.goto('http://127.0.0.1:4916/', { waitUntil: 'networkidle' });
await page.waitForSelector('.project-head', { timeout: 10000 });

const names = () => page.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
const beforeSwitch = await names();
console.log('before switch   :', JSON.stringify(beforeSwitch));

// Open the sort menu and pick 手动排序 (the direct path, which also must freeze the order).
await page.locator('.section-groups .section-menu-anchor .section-action').nth(1).click();
await page.waitForTimeout(200);
await page.locator('.section-groups .project-menu button:has-text("手动排序")').click();
await page.waitForTimeout(700);

const afterSwitch = await names();
console.log('after switch    :', JSON.stringify(afterSwitch));
check('menu switch keeps the visible order', JSON.stringify(beforeSwitch) === JSON.stringify(afterSwitch), JSON.stringify(afterSwitch));
console.log('settings request:', sent.at(-1));

const state = await (await fetch('http://127.0.0.1:4916/api/state')).json();
console.log('mode            :', state.settings.sidebar.groupSortMode);
console.log(
  'persisted order :',
  JSON.stringify(state.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => `${p.name}:${p.sortOrder}`)),
);

await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.project-head', { timeout: 10000 });
const afterReload = await names();
console.log('after reload    :', JSON.stringify(afterReload));
check('order survives a reload', JSON.stringify(beforeSwitch) === JSON.stringify(afterReload), JSON.stringify(afterReload));

// ---------- the guide-bubble path: a refused drag must also freeze the order ----------
// Reset the fixture first: reusing the state from the menu path would freeze an already-frozen
// order and make this check pass no matter what (a false green).
const resetFixture = () => {
  fs.writeFileSync(
    path.join(root, 'data', 'openbuddy.json'),
    JSON.stringify({ version: 2, projects, sessions: [], settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
  );
};
await server.close();
resetFixture();
const server2 = await createOpenBuddyServer({
  port: 4917,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});
const page2 = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page2.goto('http://127.0.0.1:4917/', { waitUntil: 'networkidle' });
await page2.waitForSelector('.project-head', { timeout: 10000 });
const names2 = () => page2.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
console.log('guide run start  :', JSON.stringify(await names2()));

// Trigger the refusal: drag a group while in updatedAt mode.
await page2.locator('.section-groups .project-main').nth(0).dragTo(page2.locator('.section-groups .project-block').nth(2)).catch(() => {});
await page2.waitForTimeout(400);
const guideOpen = (await page2.locator('.sort-guide').count()) > 0;
console.log('guide bubble     :', guideOpen);
check('a refused drag shows the guide bubble', guideOpen);

if (guideOpen) {
  const before = await names2();
  await page2.locator('.sort-guide button:has-text("切换为手动排序")').click();
  await page2.waitForTimeout(700);
  const after = await names2();
  console.log('before guide switch:', JSON.stringify(before));
  console.log('after  guide switch:', JSON.stringify(after));
  const jumped = JSON.stringify(before) !== JSON.stringify(after);
  console.log('jumped            :', jumped);
  check('guide switch keeps the visible order', !jumped, JSON.stringify(after));
  const st = await (await fetch('http://127.0.0.1:4917/api/state')).json();
  console.log('mode after guide  :', st.settings.sidebar.groupSortMode);
  console.log(
    'persisted order   :',
    JSON.stringify(st.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => `${p.name}:${p.sortOrder}`)),
  );
}

await page2.close();
await browser.close();
await server2.close();
fs.rmSync(root, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log("\n" + (results.length - failed.length) + "/" + results.length + " checks passed");
if (failed.length) process.exitCode = 1;
