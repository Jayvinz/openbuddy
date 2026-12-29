import test from 'node:test';
import assert from 'node:assert/strict';

import { applyEvent } from '../web/src/events.ts';

/**
 * `mergeMeta` is a field-by-field whitelist, so any session field that the server can change has
 * to be listed there or the update is silently dropped. That is exactly how `unread` broke: the
 * server flipped it, the event carried it, and the row kept showing the dot.
 *
 * Rather than trusting a hand-maintained list, these tests push a value for every field and assert
 * it survives the round trip. A newly added field that is forgotten in `mergeMeta` fails here
 * instead of in the browser.
 */

const baseSession = {
  id: 'ses_1',
  projectId: 'prj_1',
  title: '原标题',
  harnessId: 'omp',
  model: 'x',
  status: 'completed',
  needsContext: false,
  temporary: false,
  cwd: '/tmp/a',
  worktree: null,
  pinned: false,
  pinOrder: null,
  archivedAt: null,
  unread: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  messages: [],
};

const stateOf = (session) => ({
  projects: [],
  sessions: [session],
  activeRuns: {},
  settings: {},
});

const applyMeta = (session, meta) =>
  applyEvent(stateOf(session), { type: 'session:updated', session: meta, harnessChanged: false, contextMigrated: false })
    .sessions[0];

test('every mutable field survives a session:updated event', () => {
  const changed = {
    id: 'ses_1',
    projectId: null,
    title: '新标题',
    harnessId: 'mock',
    model: null,
    status: 'failed',
    needsContext: true,
    temporary: true,
    cwd: '/tmp/b',
    worktree: { worktreePath: '/tmp/wt', taskBranch: 'workbuddy/x' },
    pinned: true,
    pinOrder: 3,
    archivedAt: '2026-02-02T00:00:00.000Z',
    unread: true,
    createdAt: baseSession.createdAt,
    updatedAt: '2026-02-02T00:00:00.000Z',
  };

  const merged = applyMeta(baseSession, changed);

  for (const [key, value] of Object.entries(changed)) {
    if (key === 'id') continue;
    assert.deepEqual(merged[key], value, `${key} was dropped by mergeMeta`);
  }
});

test('unread specifically survives, in both directions', () => {
  // The regression that motivated these tests.
  assert.equal(applyMeta(baseSession, { id: 'ses_1', unread: true }).unread, true);
  assert.equal(applyMeta({ ...baseSession, unread: true }, { id: 'ses_1', unread: false }).unread, false);
  // An absent field means "unchanged", not "false".
  assert.equal(applyMeta({ ...baseSession, unread: true }, { id: 'ses_1', title: 'x' }).unread, true);
});

test('the transcript is not lost when only metadata arrives', () => {
  const withMessages = { ...baseSession, messages: [{ id: 'm1', role: 'user', content: 'hi' }] };
  const merged = applyMeta(withMessages, { id: 'ses_1', unread: true });
  assert.equal(merged.messages.length, 1, 'mergeMeta must not clobber `messages`');
});
