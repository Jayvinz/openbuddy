/**
 * Create-group flow through the FULL editor (docs §4.1).
 *
 * Previously the sidebar 「新建分组」 opened the legacy single-path modal, so the spec'd editor
 * (name + multiple folders + primary + 16 cap) was reachable only via 「编辑分组」. This checks
 * the main entry now uses the full editor and still drops the user into a new task draft.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/create-group');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'ws');
const folderB = path.join(workspace, 'folderB');
fs.mkdirSync(folderB, { recursive: true });

fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects: [], sessions: [], settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4921,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('http://127.0.0.1:4921/', { waitUntil: 'networkidle' });
await page.waitForSelector('.sidebar', { timeout: 10000 });

const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

await page.locator('.new-project-btn').click();
await page.waitForSelector('.modal-card', { timeout: 5000 });

const title = await page.locator('.modal-card h2').textContent();
const hasFolderField = (await page.locator('.modal-card .folder-add').count()) > 0;
check('「新建分组」 opens the full editor (not a single-path modal)', title?.includes('新建分组') && hasFolderField, `title="${title?.trim()}" folderAdd=${hasFolderField}`);

// Fill name + two folders, mark the second as primary.
const nameInput = page.locator('.modal-card input').first();
await nameInput.fill('工作区');
await page.waitForTimeout(150);

const folderInput = page.locator('.modal-card .folder-add input');
const addBtn = page.locator('.modal-card .folder-add button');
await folderInput.fill(workspace);
await addBtn.click();
await page.waitForTimeout(150);
await folderInput.fill(folderB);
await addBtn.click();
await page.waitForTimeout(150);

const rowCount = await page.locator('.modal-card .folder-row').count();
check('editor has two folders listed', rowCount === 2, `rows=${rowCount}`);

// Mark folder B as primary.
await page.locator('.modal-card .folder-row').nth(1).locator('button:has-text("设为主要")').click().catch(() => {});
await page.waitForTimeout(150);
const primaryLabels = await page.locator('.modal-card .folder-row .folder-badge, .modal-card .folder-row .folder-primary-tag').allTextContents().catch(() => []);
check('primary can be switched', primaryLabels.length >= 1, JSON.stringify(primaryLabels));

await page.locator('.modal-card button[type="submit"]').click();
await page.waitForTimeout(1200);

const state = await (await fetch('http://127.0.0.1:4921/api/state')).json();
const created = state.projects[0];
check('group created with both folders', Boolean(created) && created.folders.length === 2, created ? `folders=${created.folders.map((f) => f.path).join(',')}` : 'no project');
check('primary folder is the one the user picked', created?.folders?.find((f) => f.primary)?.path?.endsWith('folderB') === true, created?.folders?.find((f) => f.primary)?.path);

const panelText = (await page.locator('.workspace').textContent().catch(() => '')) || '';
const draftOpen = (await page.locator('textarea').count()) > 0;
check('creating a group drops the user into a new task draft', draftOpen, `textarea=${draftOpen}`);
check('group appears in the sidebar', (await page.locator('.project-name').allTextContents()).some((t) => t.includes('工作区')), '');

await page.screenshot({ path: '.tmp-manual/shots/create-group.png' });
await browser.close();
await server.close();
fs.rmSync(root, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
