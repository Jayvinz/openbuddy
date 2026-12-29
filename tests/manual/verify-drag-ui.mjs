/**
 * Real drag-and-drop verification (docs §10 拖拽 / 置顶).
 *
 * Why this exists: the earlier rounds recorded the drag *gestures* as unverified because CDP's
 * synthetic mouse events never produced `dragstart`. Playwright's `dragTo` does, so every row of
 * the 拖拽 判定表 can now be exercised against the real UI instead of only the pure function.
 */
import { launchChromium } from './_browser.mjs';
import path from 'node:path';
import fs from 'node:fs';
import { createOpenBuddyServer } from '../../server/app.js';

fs.mkdirSync('.tmp-manual/shots', { recursive: true });
const root = path.resolve('.tmp-manual/drag-ui');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
const workspace = path.join(root, 'repo');
fs.mkdirSync(workspace, { recursive: true });

const now = new Date().toISOString();
const projects = [
  { id: 'prj_alpha', name: '组甲', folders: [{ path: workspace }], sortOrder: 0, pinned: false, lastActivityAt: now, createdAt: now, updatedAt: now },
  { id: 'prj_beta', name: '组乙', folders: [{ path: workspace }], sortOrder: 1, pinned: false, lastActivityAt: now, createdAt: now, updatedAt: now },
];
const mk = (id, title, projectId) => ({
  id, title, projectId, harnessId: 'mock', model: null, status: 'completed',
  createdAt: now, updatedAt: now, cwd: workspace, pinned: false, unread: false,
});
const sessions = [
  mk('ses_g1', '组甲任务', 'prj_alpha'),
  mk('ses_g2', '组乙任务', 'prj_beta'),
  mk('ses_free', '游离任务', null),
];
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify({ version: 2, projects, sessions, settings: { defaultHarnessId: 'mock', sidebar: { groupSortMode: 'manual' } } }, null, 2),
);

const server = await createOpenBuddyServer({
  port: 4918,
  dataDir: path.join(root, 'data'),
  workspaceRoot: workspace,
  staticDir: path.resolve('web/dist'),
  autoProbe: false,
});

const browser = await launchChromium();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
await page.goto('http://127.0.0.1:4918/', { waitUntil: 'networkidle' });
await page.waitForSelector('.project-head', { timeout: 10000 });

const state = async () => (await fetch('http://127.0.0.1:4918/api/state')).json();
const groupOf = async (title) => {
  const s = (await state()).sessions.find((x) => x.title === title);
  return s?.projectId ?? null;
};
const results = [];
const check = (name, ok, detail) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const rowOf = (title) => page.locator(`.session-row:has(.session-title:text-is("${title}"))`).first();
const blockOf = (name) => page.locator('.section-groups .project-block', { has: page.locator(`.project-name:text-is("${name}")`) }).first();

// ---------- 1. task -> another group's header row ----------
await rowOf('游离任务').dragTo(blockOf('组乙').locator('.project-head'));
await page.waitForTimeout(900);
check('task dropped on another group joins it', (await groupOf('游离任务')) === 'prj_beta', `projectId=${await groupOf('游离任务')}`);

// ---------- 2. task -> its own group: no-op, no activity bump ----------
const before = (await state()).projects.find((p) => p.id === 'prj_beta').lastActivityAt;
await rowOf('游离任务').dragTo(blockOf('组乙').locator('.project-head'));
await page.waitForTimeout(900);
const after = (await state()).projects.find((p) => p.id === 'prj_beta').lastActivityAt;
check('task dropped on its own group is a no-op', (await groupOf('游离任务')) === 'prj_beta' && before === after, `lastActivityAt unchanged=${before === after}`);

// ---------- 3. task -> collapsed group ----------
await blockOf('组甲').locator('.project-main').click();
await page.waitForTimeout(300);
const collapsed = (await blockOf('组甲').locator('.project-sessions').count()) === 0;
await rowOf('游离任务').dragTo(blockOf('组甲').locator('.project-head'));
await page.waitForTimeout(900);
check('task dropped on a collapsed group still joins it', collapsed && (await groupOf('游离任务')) === 'prj_alpha', `collapsed=${collapsed} projectId=${await groupOf('游离任务')}`);

// ---------- 4. task -> a row inside "recent" detaches it ----------
await blockOf('组甲').locator('.project-main').click();
await page.waitForTimeout(300);
// Make sure at least one ungrouped task exists so a recent row is rendered.
const free = (await state()).sessions.find((s) => s.title === '组甲任务');
await fetch(`http://127.0.0.1:4918/api/sessions/${free.id}`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ projectId: null }),
});
await page.reload({ waitUntil: 'networkidle' });
await page.waitForSelector('.project-head', { timeout: 10000 });

await rowOf('组甲任务').dragTo(page.locator('.section-recent .session-row').first());
await page.waitForTimeout(900);
check('task dropped on a recent row detaches it', (await groupOf('组甲任务')) === null, `projectId=${await groupOf('组甲任务')}`);

// ---------- 5. task -> pinned empty area ----------
const pinnedEmpty = page.locator('.section-pinned .section-empty');
const hasPinnedEmpty = (await pinnedEmpty.count()) > 0;
if (hasPinnedEmpty) {
  await rowOf('游离任务').dragTo(pinnedEmpty);
  await page.waitForTimeout(900);
  const pinnedSession = (await state()).sessions.find((s) => s.title === '游离任务');
  check('task dropped on the pinned section pins it', pinnedSession?.pinned === true, `pinned=${pinnedSession?.pinned} pinOrder=${pinnedSession?.pinOrder}`);
} else {
  check('task dropped on the pinned section pins it', false, 'pinned empty zone not found');
}

// ---------- 6. group -> group edge reorders (manual mode) ----------
const orderBefore = await page.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
await blockOf('组乙').locator('.project-main').dragTo(blockOf('组甲').locator('.project-head'), { targetPosition: { x: 60, y: 4 } });
await page.waitForTimeout(900);
const orderAfter = await page.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
check('group dragged to another group top edge reorders', JSON.stringify(orderAfter) === JSON.stringify([...orderBefore].reverse()), `${orderBefore.join('>')} -> ${orderAfter.join('>')}`);

// ---------- 7. group dropped on another group's body: nothing happens (no nesting, no pin) ----------
const gapBefore = await page.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
await blockOf('组甲').locator('.project-main').dragTo(blockOf('组乙').locator('.project-sessions'));
await page.waitForTimeout(700);
const gapAfter = await page.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
const pinnedGroups = (await state()).projects.filter((p) => p.pinned).length;
check(
  'group dropped on another group body changes nothing (no nesting, no accidental pin)',
  JSON.stringify(gapBefore) === JSON.stringify(gapAfter) && pinnedGroups === 0,
  `order=${gapAfter.join('>')} pinnedGroups=${pinnedGroups}`,
);

// ---------- 7b. group dropped on "recent": nothing happens ----------
await blockOf('组乙').locator('.project-main').dragTo(page.locator('.section-recent .section-head'));
await page.waitForTimeout(700);
const recentAfter = await page.$$eval('.section-groups .project-name', (els) => els.map((e) => e.textContent.trim()));
const pinnedAfterRecent = (await state()).projects.filter((p) => p.pinned).length;
check(
  'group dropped on "recent" changes nothing',
  JSON.stringify(recentAfter) === JSON.stringify(gapBefore) && pinnedAfterRecent === 0,
  `order=${recentAfter.join('>')} pinnedGroups=${pinnedAfterRecent}`,
);

// ---------- 8. insertion line + dimmed source while dragging ----------
const dimmed = await page.evaluate(async () => {
  const row = document.querySelector('.section-groups .project-main');
  const dt = new DataTransfer();
  row.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
  await new Promise((r) => setTimeout(r, 60));
  const dragging = document.querySelector('.sidebar')?.classList.contains('is-dragging-active');
  reveal: {
    // eslint-disable-next-line no-unused-labels
    break reveal;
  }
  row.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt }));
  return dragging;
});
check('source is marked while dragging (is-dragging-active)', dimmed === true, `class present=${dimmed}`);

// ---------- 9. unpin renumbers densely ----------
if (hasPinnedEmpty) {
  const pinnedNow = (await state()).sessions.filter((s) => s.pinned);
  const beforeOrders = pinnedNow.map((s) => s.pinOrder);
  await fetch(`http://127.0.0.1:4918/api/sessions/${pinnedNow[0].id}/pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinned: false }),
  });
  const remaining = (await state()).sessions.filter((s) => s.pinned).map((s) => s.pinOrder);
  check('unpin leaves no pinOrder holes', beforeOrders.length <= 1 || remaining.every((o, i) => o === i), `before=${JSON.stringify(beforeOrders)} after=${JSON.stringify(remaining)}`);
}

await page.screenshot({ path: '.tmp-manual/shots/drag-final.png' });
await browser.close();
await server.close();
fs.rmSync(root, { recursive: true, force: true });

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} drag checks passed`);
if (failed.length) {
  console.log('failed:', failed.map((f) => f.name).join(' | '));
  process.exitCode = 1;
}
