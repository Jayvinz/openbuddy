/**
 * Worktree count soft reminder (docs §6.5), verified in a real browser against real git repos.
 *
 * WorkBuddy's behaviour (from asar, `WbWorktreeChip`):
 *  - threshold 25 linked worktrees; copy `worktree.countWarning` shows the HARD limit (50);
 *  - fires only while the Worktree switch is on and a base branch is resolved;
 *  - warning toast, auto-dismisses after 6s (`duration: 6e3`);
 *  - once per repository until the draft switches repositories;
 *  - the count is refreshed when the picker opens.
 *
 * The fixture uses `git worktree add --no-checkout --detach` so building 25+ worktrees stays fast.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/worktree-warning');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });

function makeRepo(name, initialWorktrees) {
  const repo = path.join(root, name);
  fs.mkdirSync(repo, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'OpenBuddy Test');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(repo, 'README.md'), '# fixture\n', 'utf8');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  let next = 0;
  const addLinked = () => {
    next += 1;
    const target = path.join(root, `${name}-linked`, `${String(next).padStart(2, '0')}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    git('worktree', 'add', '--no-checkout', '--detach', target);
  };
  for (let i = 0; i < initialWorktrees; i += 1) addLinked();
  return { repo, addLinked };
}

const warnRepo = makeRepo('warn-repo', 25);
const belowRepo = makeRepo('below-repo', 24);

const now = new Date().toISOString();
const projects = [
  {
    id: 'prj_warn',
    name: '告警组',
    folders: [{ path: warnRepo.repo, primary: true }],
    sortOrder: 0,
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'prj_below',
    name: '对照24组',
    folders: [{ path: belowRepo.repo, primary: true }],
    sortOrder: 1,
    lastActivityAt: now,
    createdAt: now,
    updatedAt: now,
  },
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions: [], settings: { defaultHarnessId: 'mock', sidebar: {} } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4936,
  dataDir: path.join(root, 'data'),
  workspaceRoot: root,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});
const base = server.url;
const browser = await launchChromium();
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const warnings = () => page.locator('.toast-warning');
const warnText = async () => (await warnings().count()) ? (await warnings().last().textContent())?.trim() : '';
const openDraftFor = async (groupName) => {
  const block = page.locator('.project-block', { hasText: groupName }).first();
  await block.hover();
  await block.locator('.proj-action.plus').click();
  await page.waitForSelector('.ct-worktree', { timeout: 8000 });
  await page.waitForTimeout(350);
};
const openPicker = async () => {
  await page.locator('.ct-worktree').click();
  await page.waitForSelector('.wt-picker', { timeout: 6000 });
  await page.waitForTimeout(300);
};

const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto(base + '/', { waitUntil: 'networkidle' });
await page.waitForSelector('.project-block', { timeout: 10000 });

try {
  // ---------- 1. below-threshold repo: switch on does NOT warn ----------
  await openDraftFor('对照24组');
  await openPicker();
  await page.locator('.wt-switch').click();
  await page.waitForTimeout(900);
  check('24 linked worktrees: turning the switch on shows no warning', (await warnings().count()) === 0, `toasts=${await page.locator('.toast').count()}`);

  // ---------- 2. the count is refreshed when the picker opens (24 -> 25) ----------
  // Add the 25th worktree behind the app's back, then reopen the picker like a user would.
  belowRepo.addLinked();
  await page.locator('.ct-worktree').click(); // close
  await page.waitForTimeout(250);
  await openPicker(); // remount -> GET /api/worktrees/count
  await page.waitForSelector('.toast-warning', { timeout: 5000 });
  await page.waitForTimeout(250);
  const secondText = await warnText();
  const expected25 = 'Worktree 任务工作区即将达到上限（25/50），可清理闲置任务，释放空间后再新建。';
  check('reopening the picker refreshes the count and fires the warning at 25', secondText === expected25, secondText);

  // ---------- 3. auto-dismisses after ~6s ----------
  const t0 = Date.now();
  await warnings().last().waitFor({ state: 'detached', timeout: 9000 });
  const elapsed = Date.now() - t0;
  check('the warning auto-dismisses after about 6 seconds', elapsed >= 4500 && elapsed <= 8200, `${elapsed}ms remaining`);

  // ---------- 4. setting the draft enabled again after switching drafts warns once per repo ----------
  // Same repo, new draft is a different cwd -> ref reset -> warns again.
  await openDraftFor('告警组');
  // Switch is off in a fresh draft: no warning yet.
  await page.waitForTimeout(600);
  check('a fresh draft starts with the switch off and no warning', (await warnings().count()) === 0);
  await openPicker();
  await page.locator('.wt-switch').click();
  await page.waitForSelector('.toast-warning', { timeout: 5000 });
  await page.waitForTimeout(250);
  const firstText = await warnText();
  check('25 linked worktrees: turning the switch on shows the exact WorkBuddy copy', firstText === expected25, firstText);
  await page.screenshot({ path: '.tmp-manual/shots/worktree-count-warning.png' });

  // ---------- 5. toggling off and on again in the SAME draft does not repeat ----------
  await warnings().last().waitFor({ state: 'detached', timeout: 9000 });
  await page.locator('.wt-switch').click(); // off
  await page.waitForTimeout(200);
  await page.locator('.wt-switch').click(); // on again
  await page.waitForTimeout(900);
  check('toggling the switch off/on in the same draft does not repeat the warning', (await warnings().count()) === 0, `toasts=${await page.locator('.toast').count()}`);
} finally {
  await browser.close();
  await server.close();
  fs.rmSync(root, { recursive: true, force: true });
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
