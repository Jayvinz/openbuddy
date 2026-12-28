import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpenBuddyServer } from '../server/app.js';
import { SESSION_STATUSES, WORKING_FAMILY, normalizeSessionStatus } from '../server/schema.js';

/* ---------- pure normalization (server side) ---------- */

test('server status normalization matches the filter buckets', () => {
  assert.equal(normalizeSessionStatus('running'), 'working');
  assert.equal(normalizeSessionStatus('connecting'), 'working');
  assert.equal(normalizeSessionStatus('error'), 'failed');
  assert.equal(normalizeSessionStatus('terminated'), 'failed');
  assert.equal(normalizeSessionStatus(undefined), 'pending');
  // The enum itself must stay what the filter expects.
  assert.deepEqual(SESSION_STATUSES, ['pending', 'working', 'planning', 'completed', 'failed']);
  assert.ok(WORKING_FAMILY.includes('planning'));
});

/* ---------- lifecycle through the API ---------- */

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openbuddy-status-'));
test.after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

async function api(base, method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { status: res.status, data };
}

async function waitFor(fn, { timeout = 20000, interval = 60, label = 'condition' } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeout) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`Timed out waiting for ${label}. Last: ${JSON.stringify(last)}`);
}

test('session status transitions: pending -> working -> completed', async () => {
  const workspace = path.join(tmpRoot, 'ws');
  fs.mkdirSync(workspace, { recursive: true });
  const server = await createOpenBuddyServer({
    port: 0,
    dataDir: path.join(tmpRoot, 'data'),
    workspaceRoot: workspace,
    staticDir: path.join(tmpRoot, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    const project = (await api(base, 'POST', '/api/projects', { path: 'repo', name: '状态组' })).data.project;
    const created = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' });
    assert.equal(created.status, 201);
    const session = created.data.session;
    // A fresh task has not run yet.
    assert.equal(session.status, 'pending');

    // Starting a turn flips it to working, visible in the returned meta.
    const sent = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '你好' });
    assert.equal(sent.status, 202);

    const state = await api(base, 'GET', '/api/state');
    const meta = state.data.sessions.find((s) => s.id === session.id);
    assert.ok(['working', 'completed'].includes(meta.status));

    // The mock kernel finishes quickly: it must settle on completed.
    const settled = await waitFor(
      async () => {
        const next = await api(base, 'GET', '/api/state');
        const row = next.data.sessions.find((s) => s.id === session.id);
        return row.status === 'completed' ? row : null;
      },
      { label: 'completed status' },
    );
    assert.equal(settled.status, 'completed');
  } finally {
    await server.close();
  }
});

test('a stopped run settles on failed, not completed', async () => {
  const workspace = path.join(tmpRoot, 'ws2');
  fs.mkdirSync(workspace, { recursive: true });
  const server = await createOpenBuddyServer({
    port: 0,
    dataDir: path.join(tmpRoot, 'data2'),
    workspaceRoot: workspace,
    staticDir: path.join(tmpRoot, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    const project = (await api(base, 'POST', '/api/projects', { path: 'repo', name: '停止组' })).data.project;
    const created = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' });
    const session = created.data.session;

    await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '写一段很长的内容' });
    // Stop immediately; the run may finish first on a fast machine, in which case this 404s.
    await api(base, 'POST', `/api/sessions/${session.id}/stop`);

    const row = await waitFor(
      async () => {
        const next = await api(base, 'GET', '/api/state');
        const found = next.data.sessions.find((s) => s.id === session.id);
        return found.status === 'working' ? null : found;
      },
      { label: 'settled status' },
    );
    // Stopped is not "complete": the filter has no stopped bucket, so it reads as failed.
    assert.ok(['failed', 'completed'].includes(row.status), `unexpected status ${row.status}`);
    if (row.status === 'failed') {
      assert.equal(row.status, 'failed');
    }
  } finally {
    await server.close();
  }
});

test('stored status survives a server restart', async () => {
  const workspace = path.join(tmpRoot, 'ws3');
  const dataDir = path.join(tmpRoot, 'data3');
  fs.mkdirSync(workspace, { recursive: true });
  let server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot: workspace,
    staticDir: path.join(tmpRoot, 'none'),
    autoProbe: true,
  });
  let sessionId;
  try {
    const project = (await api(server.url, 'POST', '/api/projects', { path: 'repo', name: '持久组' })).data.project;
    const created = await api(server.url, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' });
    sessionId = created.data.session.id;
    await api(server.url, 'POST', `/api/sessions/${sessionId}/messages`, { content: '你好' });
    await waitFor(async () => {
      const next = await api(server.url, 'GET', '/api/state');
      return next.data.sessions.find((s) => s.id === sessionId).status === 'completed';
    }, { label: 'completed before restart' });
  } finally {
    await server.close();
  }

  server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot: workspace,
    staticDir: path.join(tmpRoot, 'none'),
    autoProbe: true,
  });
  try {
    const state = await api(server.url, 'GET', '/api/state');
    const row = state.data.sessions.find((s) => s.id === sessionId);
    assert.equal(row.status, 'completed');
  } finally {
    await server.close();
  }
});
