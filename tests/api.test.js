import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createOpenBuddyServer } from '../server/app.js';

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openbuddy-test-'));
const dataDir = path.join(tmpRoot, 'data');
const workspaceRoot = path.join(tmpRoot, 'workspace');
const staticDir = path.join(tmpRoot, 'no-static');
fs.mkdirSync(workspaceRoot, { recursive: true });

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
  throw new Error(`Timed out waiting for ${label}. Last value: ${JSON.stringify(last)}`);
}

async function boot() {
  return createOpenBuddyServer({ port: 0, dataDir, workspaceRoot, staticDir, autoProbe: true });
}

test('API + mock kernel: projects, sessions, SSE streaming, kernel switch, stop, persistence', async () => {
  const server = await boot();
  const base = server.url;
  let ac;
  let reader;
  try {
    // ---- initial state & harness probes ----
    const initial = await api(base, 'GET', '/api/state');
    assert.equal(initial.status, 200);
    assert.equal(initial.data.harnesses.length, 5);
    const mock = initial.data.harnesses.find((h) => h.id === 'mock');
    assert.equal(mock.available, true);
    assert.equal(mock.builtin, true);
    assert.equal(initial.data.projects.length, 0);
    assert.equal(initial.data.app.name, 'OpenBuddy');

    // ---- SSE connection ----
    ac = new AbortController();
    const sseRes = await fetch(`${base}/api/events`, { signal: ac.signal });
    assert.equal(sseRes.status, 200);
    assert.match(sseRes.headers.get('content-type'), /text\/event-stream/);
    const events = [];
    reader = sseRes.body.getReader();
    const decoder = new TextDecoder();
    (async () => {
      let buffer = '';
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            const dataLine = block.split('\n').find((line) => line.startsWith('data: '));
            if (!dataLine) continue;
            try {
              events.push(JSON.parse(dataLine.slice(6)));
            } catch {
              /* ignore malformed frame */
            }
          }
        }
      } catch (error) {
        if (error?.name !== 'AbortError') throw error;
      }
    })();
    await waitFor(() => events.some((e) => e.type === 'hello'), { timeout: 4000, label: 'SSE hello' });

    // ---- project creation ----
    const created = await api(base, 'POST', '/api/projects', { path: 'my-app', name: '我的应用' });
    assert.equal(created.status, 201);
    assert.equal(created.data.createdDirectory, true);
    const project = created.data.project;
    assert.equal(project.name, '我的应用');
    assert.equal(fs.statSync(project.path).isDirectory(), true);
    fs.writeFileSync(path.join(project.path, 'hello.txt'), 'hi', 'utf8');

    const duplicate = await api(base, 'POST', '/api/projects', { path: project.path });
    assert.equal(duplicate.status, 409);
    fs.writeFileSync(path.join(workspaceRoot, 'not-a-dir.txt'), 'x', 'utf8');
    const notDir = await api(base, 'POST', '/api/projects', { path: 'not-a-dir.txt' });
    assert.equal(notDir.status, 400);
    const missingPath = await api(base, 'POST', '/api/projects', {});
    assert.equal(missingPath.status, 400);

    // ---- session creation ----
    const sessionRes = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' });
    assert.equal(sessionRes.status, 201);
    const session = sessionRes.data.session;
    assert.equal(session.title, '新会话');
    assert.equal(session.harnessId, 'mock');
    assert.deepEqual(session.messages, []);

    const badHarness = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'nope' });
    assert.equal(badHarness.status, 400);

    // ---- first turn ----
    const first = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '请介绍一下这个项目的基本情况' });
    assert.equal(first.status, 202);
    assert.ok(first.data.runId);
    const done1 = await waitFor(
      async () => {
        const s = await api(base, 'GET', '/api/state');
        const cur = s.data.sessions.find((x) => x.id === session.id);
        return cur && cur.messages.length === 2 && cur.messages[1].status === 'done' ? cur : null;
      },
      { label: 'first mock turn' },
    );
    assert.equal(done1.title, '请介绍一下这个项目的基本情况');
    assert.equal(done1.messages[0].role, 'user');
    const a1 = done1.messages[1];
    assert.equal(a1.role, 'assistant');
    assert.match(a1.content, /Demo 内核已收到消息/);
    assert.match(a1.content, /本会话新开始/);
    assert.equal(a1.kernelName, 'Demo 内核');
    assert.equal(a1.error, null);
    assert.equal(a1.toolCalls.length, 1);
    assert.equal(a1.toolCalls[0].name, 'list_files');
    assert.equal(a1.toolCalls[0].status, 'done');
    assert.match(a1.toolCalls[0].output, /hello\.txt/);
    assert.ok(a1.usage.totalTokens > 0);
    assert.ok(a1.durationMs >= 0);
    assert.ok(a1.thinking.length > 0);

    await waitFor(() => events.some((e) => e.type === 'run:end' && e.sessionId === session.id), { label: 'SSE run:end' });
    const types = events.filter((e) => e.sessionId === session.id || e.type === 'run:end').map((e) => e.type);
    assert.ok(types.includes('run:start'));
    assert.ok(types.includes('assistant:delta'));
    assert.ok(types.includes('assistant:thinking'));
    assert.ok(types.includes('tool:start'));
    assert.ok(types.includes('tool:end'));
    assert.ok(types.includes('assistant:done'));
    const deltas = events.filter((e) => e.type === 'assistant:delta' && e.sessionId === session.id).map((e) => e.delta).join('');
    assert.equal(deltas, a1.content);

    // ---- kernel switch semantics: preserves transcript, resets handle, replays context on next turn ----
    const raw = server.store.getSession(session.id);
    raw.harnessId = 'omp';
    raw.handle = 'old-native-handle';
    raw.needsContext = false;
    server.store.persist();

    const switched = await api(base, 'PATCH', `/api/sessions/${session.id}`, { harnessId: 'mock' });
    assert.equal(switched.status, 200);
    assert.equal(switched.data.harnessChanged, true);
    assert.equal(switched.data.contextMigrated, true);
    assert.equal(server.store.getSession(session.id).handle, null);
    assert.equal(server.store.getSession(session.id).messages.length, 2);

    const unknownSwitch = await api(base, 'PATCH', `/api/sessions/${session.id}`, { harnessId: 'nope' });
    assert.equal(unknownSwitch.status, 400);

    const second = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '刚才聊了什么？' });
    assert.equal(second.status, 202);
    const done2 = await waitFor(
      async () => {
        const s = await api(base, 'GET', '/api/state');
        const cur = s.data.sessions.find((x) => x.id === session.id);
        return cur && cur.messages.length === 4 && cur.messages[3].status === 'done' ? cur : null;
      },
      { label: 'second mock turn after kernel switch' },
    );
    assert.match(done2.messages[3].content, /已收到跨内核迁移的历史摘要/);
    assert.equal(done2.messages[3].harnessId, 'mock');
    assert.equal(done2.needsContext, false);
    assert.equal(done2.messages.length, 4);

    // ---- concurrent turn guard ----
    const third = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '这条消息会被手动停止' });
    assert.equal(third.status, 202);
    const concurrent = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '重复发送' });
    assert.equal(concurrent.status, 409);
    await new Promise((r) => setTimeout(r, 120));
    const stopped = await api(base, 'POST', `/api/sessions/${session.id}/stop`);
    assert.equal(stopped.status, 200);
    const done3 = await waitFor(
      async () => {
        const s = await api(base, 'GET', '/api/state');
        const cur = s.data.sessions.find((x) => x.id === session.id);
        return cur && cur.messages.length === 6 && cur.messages[5].status === 'stopped' ? { cur, state: s.data } : null;
      },
      { label: 'stopped mock turn' },
    );
    assert.match(done3.cur.messages[5].content, /已手动停止/);
    assert.equal(done3.state.activeRuns[session.id], undefined);
    const emptyMessage = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '   ' });
    assert.equal(emptyMessage.status, 400);
    const stopIdle = await api(base, 'POST', `/api/sessions/${session.id}/stop`);
    assert.equal(stopIdle.status, 404);

    // ---- settings ----
    const settings = await api(base, 'PATCH', '/api/settings', { defaultHarnessId: 'mock' });
    assert.equal(settings.status, 200);
    const stateAfterSettings = await api(base, 'GET', '/api/state');
    assert.equal(stateAfterSettings.data.settings.defaultHarnessId, 'mock');
    const badSettings = await api(base, 'PATCH', '/api/settings', { defaultHarnessId: 'nope' });
    assert.equal(badSettings.status, 400);

    // ---- empty session delete + persistence across restart ----
    const emptySession = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' });
    assert.equal(emptySession.status, 201);
    const delEmpty = await api(base, 'DELETE', `/api/sessions/${emptySession.data.session.id}`);
    assert.equal(delEmpty.status, 200);

    ac.abort();
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    await server.close();

    const second_server = await boot();
    try {
      const restored = await api(second_server.url, 'GET', '/api/state');
      assert.equal(restored.status, 200);
      assert.equal(restored.data.projects.length, 1);
      const restoredSession = restored.data.sessions.find((s) => s.id === session.id);
      assert.ok(restoredSession, 'session should survive a restart');
      assert.equal(restoredSession.messages.length, 6);
      assert.equal(restoredSession.messages[1].content, a1.content);
      assert.equal(restoredSession.title, '请介绍一下这个项目的基本情况');

      // ---- deleting a project removes its sessions but keeps files on disk ----
      const deleted = await api(second_server.url, 'DELETE', `/api/projects/${project.id}`);
      assert.equal(deleted.status, 200);
      assert.ok(deleted.data.sessionIds.includes(session.id));
      const afterDelete = await api(second_server.url, 'GET', '/api/state');
      assert.equal(afterDelete.data.projects.length, 0);
      assert.equal(afterDelete.data.sessions.length, 0);
      assert.equal(fs.existsSync(path.join(project.path, 'hello.txt')), true, 'deleting a project must not delete local files');
    } finally {
      await second_server.close();
    }
  } finally {
    try {
      ac?.abort();
      await reader?.cancel();
    } catch {
      /* ignore */
    }
    await server.close().catch(() => {});
  }
});
