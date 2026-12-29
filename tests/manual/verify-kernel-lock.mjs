/**
 * The execution kernel is chosen when a session is created and cannot be changed afterwards
 * (docs/DESIGN.md §2.3 / §6). Verified in a real browser against a real server.
 *
 * What this proves:
 *   1. a draft still exposes the kernel picker — the ONLY place a kernel can be chosen;
 *   2. once the draft becomes a session, the topbar chip is read-only: no popover, clicking it
 *      opens nothing, and the tooltip explains why;
 *   3. the server refuses a switch even when called directly with a different kernel id, and
 *      leaves the session untouched — so the lock is not UI decoration.
 *
 * Self-contained like the other scripts here: private port, temporary data dir, cleaned up after.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { launchChromium } from './_browser.mjs';
import { createOpenBuddyServer } from '../../server/app.js';

const root = path.resolve('.tmp-manual/kernel-lock');
fs.rmSync(root, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'data'), { recursive: true });
fs.mkdirSync('.tmp-manual/shots', { recursive: true });

const workspace = path.join(root, 'ws');
fs.mkdirSync(workspace, { recursive: true });

// One pre-registered group pointing at the fixture workspace, so the script does not depend on
// the project-creation endpoint's name-uniqueness rules.
const now = new Date().toISOString();
fs.writeFileSync(
  path.join(root, 'data', 'openbuddy.json'),
  JSON.stringify(
    {
      version: 2,
      projects: [
        {
          id: 'prj_lock',
          name: '锁验证组',
          folders: [{ path: workspace, primary: true }],
          sortOrder: 0,
          lastActivityAt: now,
          createdAt: now,
          updatedAt: now,
        },
      ],
      sessions: [],
      settings: { defaultHarnessId: 'mock', sidebar: {} },
    },
    null,
    2,
  ),
);

const server = await createOpenBuddyServer({
  port: 4937,
  dataDir: path.join(root, 'data'),
  workspaceRoot: root,
  staticDir: path.resolve('web/dist'),
  // Probing is irrelevant here and slow on machines without the CLIs installed. The refused
  // switch below just uses a different id — the API answers 409 before looking at anything else,
  // which is exactly the property under test.
  autoProbe: false,
});
const base = server.url;

async function json(method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

let browser;
try {
  // ---- server-side lock, proven before touching the UI ----
  const sessionRes = await json('POST', '/api/sessions', { projectId: 'prj_lock', harnessId: 'mock' });
  assert.equal(sessionRes.status, 201);
  const sessionId = sessionRes.data.session.id;

  const refused = await json('PATCH', `/api/sessions/${sessionId}`, { harnessId: 'omp' });
  assert.equal(refused.status, 409, 'a different kernel id is refused');
  assert.match(refused.data.error, /建立会话|不可更改/);
  console.log('✓ server refuses kernel switch (409):', refused.data.error);

  const afterRefusal = await json('GET', '/api/state');
  const locked = afterRefusal.data.sessions.find((s) => s.id === sessionId);
  assert.equal(locked.harnessId, 'mock', 'kernel unchanged after a refused switch');

  const echo = await json('PATCH', `/api/sessions/${sessionId}`, { harnessId: 'mock', title: '锁定后的标题' });
  assert.equal(echo.status, 200, 'echoing the current kernel is a no-op, not an error');
  assert.equal(echo.data.session.title, '锁定后的标题', 'the rest of the patch still applies');
  assert.deepEqual(Object.keys(echo.data), ['session'], 'no legacy migration fields in the payload');
  console.log('✓ echoing the current kernel still allows edits (200, session-only payload)');

  // ---- UI ----
  browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(base, { waitUntil: 'networkidle' });

  // Enter a draft via the group's "+" button.
  const block = page.locator('.project-block', { hasText: '锁验证组' }).first();
  await block.waitFor({ timeout: 15000 });
  await block.hover();
  await block.locator('.proj-action.plus').click();

  await page.locator('.kernel-switch').first().waitFor({ timeout: 10000 });
  assert.equal(await page.locator('.kernel-locked').count(), 0, 'a draft shows a picker, not the lock');

  await page.locator('.kernel-switch').first().click();
  await page.locator('.kernel-popover').waitFor({ timeout: 5000 });
  const pickerCopy = (await page.locator('.kp-head').textContent()) || '';
  assert.match(pickerCopy, /不可再更改|不可更改/, 'the draft picker states the binding rule up front');
  await page.screenshot({ path: '.tmp-manual/shots/kernel-lock-1-draft-picker.png' });
  console.log('✓ draft state opens the kernel picker and explains the rule');
  await page.keyboard.press('Escape');

  // Send the first message: the draft becomes a session, the kernel binds.
  await page.locator('textarea').first().fill('锁定验证的第一条消息');
  await page.locator('button.send-btn').first().click();
  await page.locator('.kernel-locked').waitFor({ timeout: 30000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: '.tmp-manual/shots/kernel-lock-2-locked-chip.png' });

  assert.equal(await page.locator('.kernel-popover').count(), 0, 'the locked chip has no popover');
  const lockTitle = (await page.locator('.kernel-locked').getAttribute('title')) || '';
  assert.match(lockTitle, /不可更改/, 'the lock explains itself on hover');
  console.log('✓ session state renders a read-only locked chip:', lockTitle);

  await page.locator('.kernel-locked').click();
  await page.waitForTimeout(300);
  assert.equal(await page.locator('.kernel-popover').count(), 0, 'clicking the lock opens nothing');
  console.log('✓ clicking the locked chip opens nothing');

  // The migration mechanism is gone, not merely unreachable: no badge, no replay note in the
  // reply. Asserting the absence is what keeps a half-removed implementation from coming back.
  assert.equal(await page.locator('.context-badge').count(), 0, 'the migration badge is gone');
  const transcript = (await page.locator('.chat-scroll').textContent()) || '';
  assert.doesNotMatch(transcript, /上下文待迁移|历史摘要|上下文迁移/, 'no replay copy anywhere');

  assert.deepEqual(pageErrors, [], 'no uncaught page errors');
  console.log('✓ no page errors');
  console.log('screenshots: .tmp-manual/shots/kernel-lock-*.png');
} finally {
  await browser?.close();
  await server.close();
}
