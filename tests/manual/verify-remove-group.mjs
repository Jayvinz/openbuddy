/**
 * Browser check for the 「移除分组」 dialog (docs §4.6).
 *
 * Two things must be true, and neither can be proven from unit tests alone:
 * 1. The 「同时删除该分组下的所有对话」 checkbox exists, is unchecked by default, and rewrites the
 *    body copy when ticked.
 * 2. Ticking it actually sends `deleteSessions: true` — the UI and the request must not disagree.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/remove-group');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'repo');
fs.mkdirSync(workspace, { recursive: true });

const now = new Date().toISOString();
const projects = [
  { id: 'prj_keep', name: '保留任务组', folders: [{ path: workspace }], sortOrder: 0, lastActivityAt: now, createdAt: now, updatedAt: now },
  { id: 'prj_drop', name: '连对话一起删组', folders: [{ path: workspace }], sortOrder: 1, lastActivityAt: now, createdAt: now, updatedAt: now },
];
const mkSession = (id, projectId, title) => ({
  id,
  title,
  projectId,
  harnessId: 'mock',
  model: null,
  status: 'completed',
  createdAt: now,
  updatedAt: now,
  cwd: workspace,
  pinned: false,
  unread: false,
});
const sessions = [
  mkSession('ses_k1', 'prj_keep', '保留 A'),
  mkSession('ses_k2', 'prj_keep', '保留 B'),
  mkSession('ses_d1', 'prj_drop', '删除 A'),
  mkSession('ses_d2', 'prj_drop', '删除 B'),
  mkSession('ses_d3', 'prj_drop', '删除 C'),
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions, settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4913,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const browser = await launchChromium();
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok }); console.log((ok ? 'PASS  ' : 'FAIL  ') + name + (detail ? ' — ' + detail : '')); };
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('http://127.0.0.1:4913/', { waitUntil: 'networkidle' });
await page.waitForSelector('.sidebar', { timeout: 10000 });

const deletes = [];
page.on('request', (req) => {
  if (req.method() === 'DELETE' && req.url().includes('/api/projects/')) {
    deletes.push({ url: req.url().replace(/^.*\/api/, '/api'), body: req.postData() });
  }
});

const openMenu = async (name) => {
  await page.locator(`button[aria-label="${name} 分组操作"]`).first().click();
  await page.waitForTimeout(200);
};

const bodyText = () => page.locator('.modal-card .confirm-text').textContent();
const checkbox = () => page.locator('.modal-card .wt-delete-check input[type="checkbox"]');

// ---------- case 1: keep the tasks (default) ----------
await openMenu('保留任务组');
await page.locator('button:has-text("移除分组")').first().click();
await page.waitForSelector('.modal-card', { timeout: 5000 });

const defaultBody = (await bodyText())?.trim();
const present = (await checkbox().count()) === 1;
const defaultChecked = await checkbox().isChecked();
const label = (await page.locator('.modal-card .wt-delete-check').textContent())?.trim();
console.log('default body     :', defaultBody);
console.log('checkbox present :', present);
console.log('checkbox checked :', defaultChecked);
console.log('checkbox label   :', label);
check('checkbox exists, is unchecked by default, and carries the spec copy', present && !defaultChecked && label === '同时删除该分组下的所有对话', label);
check('default body promises the tasks are kept', defaultBody === '该分组下有 2 个任务。移除分组后这些任务将保留，可在「最近」中继续查看。', defaultBody);

// ticking must rewrite the body and warn about deletion
await checkbox().check();
await page.waitForTimeout(200);
const tickedBody = (await bodyText())?.trim();
console.log('ticked body      :', tickedBody);
check('ticking rewrites the copy to warn about deletion', tickedBody === '该分组下有 2 个任务，移除分组后这些任务将被同时删除，确认移除？', tickedBody);
await checkbox().uncheck();
await page.waitForTimeout(200);
const untickedBody = (await bodyText())?.trim();
console.log('unticked body    :', untickedBody);
check('unticking restores the keep copy', untickedBody === defaultBody, untickedBody);

await page.screenshot({ path: '.tmp-manual/shots/remove-group-dialog.png' });
await page.locator('.modal-card .btn-danger').click();
await page.waitForTimeout(800);
console.log('delete request   :', JSON.stringify(deletes.at(-1)));
check('unticked sends deleteSessions:false', deletes.at(-1)?.body === JSON.stringify({ deleteSessions: false }), deletes.at(-1)?.body);

let state = await (await fetch('http://127.0.0.1:4913/api/state')).json();
console.log(
  'after keep  -> groups:',
  state.projects.map((p) => p.name).join(','),
  '| sessions:',
  state.sessions.length,
  '| keep-group tasks still grouped:',
  state.sessions.filter((s) => s.projectId === 'prj_keep').length,
);

check('keep case: all 5 sessions survive and are detached', state.sessions.length === 5 && state.sessions.filter((s) => s.projectId === 'prj_keep').length === 0, 'sessions=' + state.sessions.length);

// ---------- case 2: delete the conversations too ----------
await page.waitForTimeout(300);
await openMenu('连对话一起删组');
await page.locator('button:has-text("移除分组")').first().click();
await page.waitForSelector('.modal-card', { timeout: 5000 });
await checkbox().check();
await page.waitForTimeout(200);
await page.locator('.modal-card .btn-danger').click();
await page.waitForTimeout(800);
console.log('delete request 2 :', JSON.stringify(deletes.at(-1)));
check('ticked sends deleteSessions:true', deletes.at(-1)?.body === JSON.stringify({ deleteSessions: true }), deletes.at(-1)?.body);

state = await (await fetch('http://127.0.0.1:4913/api/state')).json();
console.log('after drop  -> groups:', state.projects.map((p) => p.name).join(',') || '(none)');
console.log('after drop  -> sessions:', state.sessions.map((s) => s.title).join(','));

const toast = await page.locator('.toast').last().textContent().catch(() => null);
console.log('toast            :', toast?.trim());
check('ticked removes the group and its 3 tasks, keeping the other 2', state.projects.length === 0 && state.sessions.length === 2 && state.sessions.every((s) => s.title.startsWith('保留')), state.sessions.map((s) => s.title).join(','));
check('toast reports the deletion count', (toast || '').includes('3 个任务已删除'), toast?.trim());

await browser.close();
await server.close();
fs.rmSync(root, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' checks passed');
if (failed.length) process.exitCode = 1;
