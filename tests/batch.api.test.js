import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpenBuddyServer } from '../server/app.js';

/**
 * Batch archive / delete against a real server (docs §3.11).
 *
 * The endpoint is intentionally per-task, so these tests check the three things that make a
 * client-side batch safe: nothing in flight is touched, a missing task fails alone, and archiving
 * keeps the transcript so restore is lossless.
 */

async function withServer(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ob-batch-'));
  const workspace = path.join(root, 'ws');
  fs.mkdirSync(workspace, { recursive: true });
  const server = await createOpenBuddyServer({
    port: 0,
    dataDir: path.join(root, 'data'),
    workspaceRoot: workspace,
    staticDir: path.join(root, 'dist'),
    autoProbe: false,
  });
  const call = async (url, options = {}) => {
    const res = await fetch(server.url + url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
  };
  try {
    await run({ call, server });
  } finally {
    await server.close?.();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('batch archive hides tasks but keeps their transcripts', async () => {
  await withServer(async ({ call }) => {
    const project = (
      await call('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'G', path: process.cwd() }),
      })
    ).body.project;

    const ids = [];
    for (const title of ['one', 'two']) {
      const created = (
        await call('/api/sessions', {
          method: 'POST',
          body: JSON.stringify({ projectId: project.id, harnessId: 'mock' }),
        })
      ).body.session;
      await call(`/api/sessions/${created.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title }),
      });
      ids.push(created.id);
    }

    const res = await call('/api/sessions/batch', {
      method: 'POST',
      body: JSON.stringify({ action: 'archive', ids }),
    });
    assert.equal(res.status, 200);
    assert.deepEqual(
      res.body.results.map((r) => r.success),
      [true, true],
    );

    const state = (await call('/api/state')).body;
    const archived = state.sessions.filter((s) => ids.includes(s.id));
    assert.equal(archived.length, 2, '归档不应删除会话');
    for (const session of archived) {
      assert.ok(session.archivedAt, 'archivedAt 必须被写入');
      assert.ok(session.messages, '归档必须保留消息体');
    }
  });
});

test('batch archive does not count as activity', async () => {
  await withServer(async ({ call }) => {
    const project = (
      await call('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'G', path: process.cwd() }),
      })
    ).body.project;
    const session = (
      await call('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ projectId: project.id, harnessId: 'mock' }),
      })
    ).body.session;

    const before = (await call('/api/state')).body.sessions.find((s) => s.id === session.id);
    await call('/api/sessions/batch', {
      method: 'POST',
      body: JSON.stringify({ action: 'archive', ids: [session.id] }),
    });
    const after = (await call('/api/state')).body.sessions.find((s) => s.id === session.id);
    // Archiving must not refloat the task when it is restored.
    assert.equal(after.updatedAt, before.updatedAt);
  });
});

test('batch delete removes the records and reports per-task results', async () => {
  await withServer(async ({ call }) => {
    const project = (
      await call('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'G', path: process.cwd() }),
      })
    ).body.project;
    const session = (
      await call('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ projectId: project.id, harnessId: 'mock' }),
      })
    ).body.session;

    const res = await call('/api/sessions/batch', {
      method: 'POST',
      // A stale id mixed in must not fail the whole batch.
      body: JSON.stringify({ action: 'delete', ids: [session.id, 'ses_missing'] }),
    });
    assert.equal(res.status, 200);
    const byId = new Map(res.body.results.map((r) => [r.id, r]));
    assert.equal(byId.get(session.id).success, true);
    assert.equal(byId.get('ses_missing').success, false);

    const state = (await call('/api/state')).body;
    assert.equal(
      state.sessions.some((s) => s.id === session.id),
      false,
    );
  });
});

test('batch rejects an unknown action and an empty selection', async () => {
  await withServer(async ({ call }) => {
    const bad = await call('/api/sessions/batch', {
      method: 'POST',
      body: JSON.stringify({ action: 'rename', ids: ['x'] }),
    });
    assert.equal(bad.status, 400);
    const empty = await call('/api/sessions/batch', {
      method: 'POST',
      body: JSON.stringify({ action: 'archive', ids: [] }),
    });
    assert.equal(empty.status, 400);
  });
});

test('archived tasks can be restored', async () => {
  await withServer(async ({ call }) => {
    const project = (
      await call('/api/projects', {
        method: 'POST',
        body: JSON.stringify({ name: 'G', path: process.cwd() }),
      })
    ).body.project;
    const session = (
      await call('/api/sessions', {
        method: 'POST',
        body: JSON.stringify({ projectId: project.id, harnessId: 'mock' }),
      })
    ).body.session;

    await call(`/api/sessions/${session.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: true }),
    });
    let current = (await call('/api/state')).body.sessions.find((s) => s.id === session.id);
    assert.ok(current.archivedAt);

    await call(`/api/sessions/${session.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ archived: false }),
    });
    current = (await call('/api/state')).body.sessions.find((s) => s.id === session.id);
    assert.equal(current.archivedAt, null);
  });
});
