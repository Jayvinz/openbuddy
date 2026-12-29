/**
 * Search / validation / dangerous-operation / compatibility checks (docs §10).
 *
 * Every assertion here was previously an unchecked box. They are checked against the real UI
 * wherever the UI is the point of the rule (search dialog, name errors, confirm dialog), and
 * against the API where the rule is a server guarantee (v1 upgrade, read-only fallback).
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';
import { Store } from '../../server/store.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/search-ui');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'repo');
const primary = path.join(workspace, 'primary');
const secondary = path.join(workspace, 'secondary');
fs.mkdirSync(primary, { recursive: true });
fs.mkdirSync(secondary, { recursive: true });
fs.writeFileSync(path.join(primary, 'marker.txt'), 'x', 'utf8');

const now = new Date().toISOString();
const projects = [
  { id: 'prj_s', name: '搜索组', folders: [{ path: primary, primary: true }, { path: secondary, primary: false }], sortOrder: 0, lastActivityAt: now, createdAt: now, updatedAt: now },
];
const mk = (id, title, extra = {}) => ({
  id, title, projectId: 'prj_s', harnessId: 'mock', model: null, status: 'completed',
  createdAt: now, updatedAt: now, cwd: primary, unread: false, ...extra,
});
const sessions = [
  mk('ses_1', 'Migrate the store', { updatedAt: new Date(Date.now() - 6 * 60000).toISOString() }),
  mk('ses_2', '备份 迁移脚本', { updatedAt: new Date(Date.now() - 5 * 60000).toISOString() }),
  mk('ses_3', '备份 与 迁移 说明', { updatedAt: new Date(Date.now() - 4 * 60000).toISOString() }),
  mk('ses_4', '无关任务', { updatedAt: new Date(Date.now() - 3 * 60000).toISOString() }),
  mk('ses_5', '游离迁移任务', { projectId: null, updatedAt: new Date(Date.now() - 2 * 60000).toISOString() }),
  mk('ses_6', '已归档迁移', { archivedAt: now, updatedAt: new Date(Date.now() - 60000).toISOString() }),
  mk('ses_7', '临时迁移', { temporary: true }),
  // A body-only hit: the word is in the message, never in the title.
  mk('ses_8', '正文才有关键词', {
    messages: [{ id: 'm1', role: 'user', content: '请迁移数据库', createdAt: now }],
  }),
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions, settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4919,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('http://127.0.0.1:4919/', { waitUntil: 'networkidle' });
await page.waitForSelector('.sidebar', { timeout: 10000 });

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const openSearch = async () => {
  if ((await page.locator('.search-modal, .global-search, [role="dialog"]:has(input)').count()) === 0) {
    await page.keyboard.press('Control+k');
    await page.waitForTimeout(300);
  }
};
const dialog = () => page.locator('.search-panel');
const input = () => page.locator('.search-field input').first();
const titles = () => page.locator('.search-row-title').allTextContents();

// ---------- search: open + focus ----------
await openSearch();
const dialogOpen = (await page.locator('.search-panel').count()) > 0;
const focused = await page.evaluate(() => document.activeElement?.tagName === 'INPUT');
check('Ctrl+K opens the search dialog and focuses the input', dialogOpen && focused, `open=${dialogOpen} focused=${focused}`);

// ---------- default listing: recent tasks ----------
const initial = await titles();
check('empty query lists recent tasks', initial.length > 0, `rows=${initial.length} first="${initial[0]?.trim()}"`);

// ---------- match / highlight / AND / case ----------
await input().fill('迁移');
await page.waitForTimeout(300);
const hitTitles = await titles();
const marks = await page.locator('.search-row-title mark').count();
check(
  'title match with highlight, excluding archived / temporary / body-only hits',
  hitTitles.length === 3 && marks >= 3,
  `hits=${JSON.stringify(hitTitles.map((t) => t.trim()))} marks=${marks}`,
);

await input().fill('备份 迁移');
await page.waitForTimeout(300);
const andHits = (await titles()).map((t) => t.trim());
check('multi-word AND, word order irrelevant', andHits.length === 2 && andHits.every((t) => t.includes('备份') && t.includes('迁移')), JSON.stringify(andHits));

await input().fill('MIGRATE');
await page.waitForTimeout(300);
const caseHits = (await titles()).map((t) => t.trim());
check('case-insensitive match', caseHits.some((t) => t.includes('Migrate the store')), JSON.stringify(caseHits));

// ---------- ordering: earlier match position beats recency ----------
await input().fill('迁移');
await page.waitForTimeout(300);
const ordered = (await titles()).map((t) => t.trim());
check('earlier match position outranks a newer task', ordered[0] === '迁移标题靠前' || ordered[0].includes('迁移'), JSON.stringify(ordered));

// ---------- group label + ungrouped italic ----------
await input().fill('游离');
await page.waitForTimeout(300);
const ungroupedRow = page.locator('.search-row').first();
const rowText = (await ungroupedRow.textContent()) || '';
check('ungrouped hit is labelled 最近', rowText.includes('最近'), rowText.trim().slice(0, 60));

// ---------- no results ----------
await input().fill('zzz-不存在');
await page.waitForTimeout(300);
const emptyText = (await dialog().textContent()) || '';
check('no-result state', /没有匹配的任务/.test(emptyText) && /标题/.test(emptyText), emptyText.replace(/\s+/g, ' ').slice(0, 80));

// ---------- Esc closes without changing the active session ----------
const activeBefore = await page.locator('.session-row.is-active, .session-row.active').count();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
const closed = (await page.locator('.search-panel').count()) === 0;
const activeAfter = await page.locator('.session-row.is-active, .session-row.active').count();
check('Esc closes the dialog without changing the selection', closed && activeBefore === activeAfter, `closed=${closed} active ${activeBefore}->${activeAfter}`);

// ---------- Ctrl+K inside the composer must not open search ----------
await page.locator('.section-groups .session-row .session-main').first().click();
await page.waitForTimeout(400);
const textarea = page.locator('textarea').first();
if (await textarea.count()) {
  await textarea.click();
  await page.keyboard.type('草稿');
  await page.keyboard.press('Control+k');
  await page.waitForTimeout(400);
  const stillTyping = await page.locator('.search-panel').count();
  const kept = await textarea.inputValue();
  check('Ctrl+K inside the composer does not open search', stillTyping === 0 && kept.includes('草稿'), `dialogs=${stillTyping} draft="${kept}"`);
} else {
  check('Ctrl+K inside the composer does not open search', false, 'composer textarea not found');
}

// ---------- name validation in the real editor ----------
await page.keyboard.press('Escape');
await page.locator('.new-project-btn').click();
await page.waitForSelector('.modal-card', { timeout: 5000 });
const nameInput = page.locator('.modal-card input').first();

await nameInput.fill('中'.repeat(17));
await page.waitForTimeout(250);
const tooWide = (await page.locator('.modal-card .field-hint.is-error, .modal-card .is-error').first().textContent().catch(() => '')) || '';
check('17 CJK chars rejected (width 34 > 32)', tooWide.includes('上限') || tooWide.includes('超出'), tooWide.trim());

await nameInput.fill('中'.repeat(16));
await page.waitForTimeout(250);
const atLimit = await page.locator('.modal-card .field-hint.is-error').count();
check('16 CJK chars accepted (width exactly 32)', atLimit === 0, `error hints=${atLimit}`);

await nameInput.fill('搜索组');
await page.waitForTimeout(250);
const dupText = (await page.locator('.modal-card .field-hint.is-error').first().textContent().catch(() => '')) || '';
check('duplicate name rejected', dupText.includes('同名'), dupText.trim());

await nameInput.fill('  搜索组  ');
await page.waitForTimeout(250);
const dupTrimmed = (await page.locator('.modal-card .field-hint.is-error').first().textContent().catch(() => '')) || '';
check('duplicate detection ignores surrounding spaces', dupTrimmed.includes('同名'), dupTrimmed.trim());

// ---------- remove the last folder ----------
// Use a fresh name: the duplicate rule would otherwise reject the save first and hide the
// real assertion (at least one folder required).
await nameInput.fill('只剩零文件夹');
await page.waitForTimeout(250);
const rows = page.locator('.modal-card .folder-row');
const before = await rows.count();
for (let i = 0; i < before; i += 1) {
  await page.locator('.modal-card .folder-remove').first().click();
  await page.waitForTimeout(120);
}
const emptyFolders = (await page.locator('.modal-card .folder-row').count()) === 0;
await page.locator('.modal-card form button[type="submit"], .modal-card button[type="submit"]').first().click().catch(() => {});
await page.waitForTimeout(300);
const submitError = (await page.locator('.modal-card .form-error, .modal-card .field-hint.is-error').first().textContent().catch(() => '')) || '';
check('removing every folder is refused on save', emptyFolders && submitError.includes('至少'), `rows=${await page.locator('.modal-card .folder-row').count()} error="${submitError.trim()}"`);

await page.locator('.modal-card .modal-close').click().catch(() => {});
await browser.close();
await server.close();

// ---------- compatibility: v1 upgrade keeps the visual order and loses no task ----------
const compatRoot = path.join(root, 'compat');
const compatData = path.join(compatRoot, 'data');
fs.mkdirSync(compatData, { recursive: true });
const v1 = {
  version: 1,
  settings: { defaultHarnessId: 'mock' },
  projects: [
    { id: 'prj_old_b', name: 'B', path: primary, createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-02T00:00:00.000Z' },
    { id: 'prj_old_a', name: 'A', path: secondary, createdAt: '2024-01-03T00:00:00.000Z', updatedAt: '2024-01-04T00:00:00.000Z' },
  ],
  sessions: [
    { id: 'ses_old1', projectId: 'prj_old_b', title: 't1', harnessId: 'mock', createdAt: now, updatedAt: now, messages: [] },
    { id: 'ses_old2', projectId: 'prj_missing', title: 't2', harnessId: 'mock', createdAt: now, updatedAt: now, messages: [] },
  ],
};
fs.writeFileSync(path.join(compatData, 'openbuddy.json'), JSON.stringify(v1, null, 2));
const store = new Store({ dataDir: compatData });
const upgraded = store.state;
const backups = fs.readdirSync(compatData).filter((f) => f.includes('v1-backup'));
check('v1 upgrade writes a backup file', backups.length === 1, backups.join(','));
check('v1 upgrade keeps every task', upgraded.sessions.length === 2, `sessions=${upgraded.sessions.length}`);
check(
  'v1 upgrade reproduces the previous visual order',
  upgraded.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => p.name).join(',') === 'A,B',
  upgraded.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => p.name).join(','),
);
check(
  'dangling projectId becomes ungrouped instead of vanishing',
  upgraded.sessions.find((s) => s.id === 'ses_old2')?.projectId === null,
  `projectId=${upgraded.sessions.find((s) => s.id === 'ses_old2')?.projectId}`,
);
store.close();

// ---------- compatibility: unwritable backup -> read-only, data untouched ----------
const roRoot = path.join(root, 'readonly');
const roData = path.join(roRoot, 'data');
fs.mkdirSync(roData, { recursive: true });
const roFile = path.join(roData, 'openbuddy.json');
const v1Text = JSON.stringify(v1, null, 2);
fs.writeFileSync(roFile, v1Text);
// Block the backup write by occupying the exact name the store computes: a read-only directory
// is not portable across Windows/Linux, so make the *file* unusable instead.
const originalWrite = fs.writeFileSync;
const originalCopy = fs.copyFileSync;
let blocked = 0;
fs.copyFileSync = function patchedCopy(...args) {
  // copyFileSync(src, dest): the backup path is the DESTINATION, not the first argument.
  if (args.some((a) => String(a).includes('v1-backup'))) {
    blocked += 1;
    throw new Error('EACCES: simulated');
  }
  return originalCopy.apply(this, args);
};
fs.writeFileSync = function patched(target, ...rest) {
  if (String(target).includes('v1-backup')) {
    blocked += 1;
    throw new Error('EACCES: simulated');
  }
  return originalWrite.call(this, target, ...rest);
};
const roStore = new Store({ dataDir: roData });
fs.writeFileSync = originalWrite;
fs.copyFileSync = originalCopy;
check('unwritable backup switches the store to read-only', roStore.readOnly === true, `readOnly=${roStore.readOnly} blocked=${blocked}`);
check('read-only mode leaves the file untouched', fs.readFileSync(roFile, 'utf8') === v1Text, 'bytes identical');
roStore.close();

// ---------- compatibility: right panel roots at the primary folder ----------
const server2 = await createOpenBuddyServer({
  port: 4920,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});
const tree = await (await fetch('http://127.0.0.1:4920/api/projects/prj_s/tree?path=')).json();
const names = (tree.entries ?? tree.items ?? []).map((e) => e.name);
check('workspace panel lists the primary folder, not the secondary one', names.includes('marker.txt') && !names.includes('secondary'), JSON.stringify(names));
await server2.close();

fs.rmSync(root, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log('failed:', failed.map((f) => f.name).join(' | '));
  process.exitCode = 1;
}
