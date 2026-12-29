import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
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
    assert.match(a1.content, /内核.*Demo 内核/, 'the reply states the bound kernel');
    assert.doesNotMatch(a1.content, /历史摘要|上下文迁移/, 'a first turn never carries a replay prefix');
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

    /**
     * A settled turn marks the task unread (docs §3.12.7). This is the *only* producer of the
     * flag, so it is asserted right where the run ends rather than in a separate fixture.
     */
    const settledSession = server.store.getSession(session.id);
    assert.equal(settledSession.unread, true, 'a finished turn is unread');
    assert.notEqual(settledSession.status, 'working');

    const types = events.filter((e) => e.sessionId === session.id || e.type === 'run:end').map((e) => e.type);
    assert.ok(types.includes('run:start'));
    assert.ok(types.includes('assistant:delta'));
    assert.ok(types.includes('assistant:thinking'));
    assert.ok(types.includes('tool:start'));
    assert.ok(types.includes('tool:end'));
    assert.ok(types.includes('assistant:done'));
    const deltas = events.filter((e) => e.type === 'assistant:delta' && e.sessionId === session.id).map((e) => e.delta).join('');
    assert.equal(deltas, a1.content);

    /**
     * ---- kernel binding: chosen at creation, immutable afterwards (docs §2.3) ----
     * The kernel is not a per-turn preference; it defines what produced the transcript, so the
     * only accepted PATCH is the one that echoes the current id back. Everything else is a 409 —
     * including a *valid, available* kernel, which is the case a UI-only lock would let through.
     */
    const beforeLock = server.store.getSession(session.id);
    assert.equal(beforeLock.harnessId, 'mock');

    const switchAway = await api(base, 'PATCH', `/api/sessions/${session.id}`, { harnessId: 'omp' });
    assert.equal(switchAway.status, 409);
    assert.match(switchAway.data.error, /建立会话|不可更改/);

    const unknownSwitch = await api(base, 'PATCH', `/api/sessions/${session.id}`, { harnessId: 'nope' });
    assert.equal(unknownSwitch.status, 409, 'an unknown kernel is refused by the same rule, not a 400');

    const locked = server.store.getSession(session.id);
    assert.equal(locked.harnessId, 'mock', 'the kernel survives a rejected switch');
    assert.equal(locked.messages.length, 2, 'the transcript is untouched');
    assert.equal('needsContext' in locked, false, 'the legacy migration flag is gone from the model');

    // Echoing the current kernel is a no-op, not an error: the UI sends unrelated patches with
    // the id included, and those must keep working.
    const echo = await api(base, 'PATCH', `/api/sessions/${session.id}`, { harnessId: 'mock', title: '改个标题' });
    assert.equal(echo.status, 200);
    assert.equal(echo.data.session.title, '改个标题');
    assert.deepEqual(Object.keys(echo.data).sort(), ['session'], 'the response carries only the session');

    const second = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '刚才聊了什么？' });
    assert.equal(second.status, 202);
    const done2 = await waitFor(
      async () => {
        const s = await api(base, 'GET', '/api/state');
        const cur = s.data.sessions.find((x) => x.id === session.id);
        return cur && cur.messages.length === 4 && cur.messages[3].status === 'done' ? cur : null;
      },
      { label: 'second mock turn on the same kernel' },
    );
    // The kernel never changed, so the native handle carries the conversation and the prompt is
    // exactly what the user typed: no replay prefix, no migration note in the reply.
    assert.match(done2.messages[3].content, /Demo 内核已收到消息/);
    assert.doesNotMatch(done2.messages[3].content, /历史摘要|上下文迁移/);
    assert.equal(done2.messages[3].harnessId, 'mock');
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
      // The title says the first message unless renamed; the rename above intentionally changed it,
    // so the restart assertion checks the *renamed* value (persistence, not the auto-title rule).
    assert.equal(restoredSession.title, '改个标题');

      // ---- removing a group KEEPS its tasks (WorkBuddy semantics) and never touches files ----
      const deleted = await api(second_server.url, 'DELETE', `/api/projects/${project.id}`);
      assert.equal(deleted.status, 200);
      assert.ok(deleted.data.sessionIds.includes(session.id));
      assert.equal(deleted.data.sessionsDeleted, false);
      assert.ok(deleted.data.detachedSessionIds.includes(session.id));
      const afterDelete = await api(second_server.url, 'GET', '/api/state');
      assert.equal(afterDelete.data.projects.length, 0);
      assert.equal(afterDelete.data.sessions.length, 1, 'the task survives the group removal');
      const survivor = afterDelete.data.sessions[0];
      assert.equal(survivor.id, session.id);
      assert.equal(survivor.projectId, null, 'and becomes ungrouped, i.e. shows up in "recent"');
      assert.equal(fs.existsSync(path.join(project.path, 'hello.txt')), true, 'removing a group must not delete local files');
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

test('workspace panel APIs: tree, file preview, raw images, git changes, artifacts, temporary sessions', async () => {
  const panelRoot = path.join(workspaceRoot, 'panel-project');
  fs.mkdirSync(path.join(panelRoot, 'src'), { recursive: true });
  fs.writeFileSync(path.join(panelRoot, '.gitignore'), 'node_modules/\n', 'utf8');
  fs.writeFileSync(path.join(panelRoot, 'README.md'), '# Panel Project\n\nHello **panel**.\n', 'utf8');
  fs.writeFileSync(path.join(panelRoot, 'src', 'app.js'), 'export const answer = 42;\n', 'utf8');
  fs.mkdirSync(path.join(panelRoot, 'node_modules', 'pkg'), { recursive: true });
  fs.writeFileSync(path.join(panelRoot, 'node_modules', 'pkg', 'index.js'), 'module.exports = {};\n', 'utf8');

  let gitReady = false;
  try {
    const gitEnv = { ...process.env, GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com' };
    execFileSync('git', ['init', '-q'], { cwd: panelRoot, env: gitEnv });
    execFileSync('git', ['add', '--', '.gitignore', 'README.md', 'src/app.js'], { cwd: panelRoot, env: gitEnv });
    execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: panelRoot, env: gitEnv });
    gitReady = true;
  } catch {
    gitReady = false;
  }
  fs.writeFileSync(path.join(panelRoot, 'README.md'), '# Panel Project\n\nHello **panel** again.\n', 'utf8');
  fs.writeFileSync(path.join(panelRoot, 'src', 'app.js'), 'export const answer = 43;\n', 'utf8');
  fs.writeFileSync(path.join(panelRoot, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255]));
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
    'base64',
  );
  fs.writeFileSync(path.join(panelRoot, 'pixel.png'), png);

  const server = await boot();
  const base = server.url;
  try {
    const created = await api(base, 'POST', '/api/projects', { name: 'Panel', path: panelRoot });
    assert.equal(created.status, 201);
    const project = created.data.project;

    // ---- folder tree ----
    const tree = await api(base, 'GET', `/api/projects/${project.id}/tree`);
    assert.equal(tree.status, 200);
    assert.equal(tree.data.path, '');
    const names = tree.data.entries.map((e) => e.name);
    assert.ok(names.includes('src'));
    assert.ok(names.includes('README.md'));
    assert.ok(!names.includes('node_modules'), 'noisy folders are hidden');
    const dirsFirst = tree.data.entries.findIndex((e) => e.type === 'file');
    assert.ok(tree.data.entries.slice(0, dirsFirst).every((e) => e.type === 'dir'));
    const src = await api(base, 'GET', `/api/projects/${project.id}/tree?path=src`);
    assert.equal(src.status, 200);
    assert.deepEqual(src.data.entries.map((e) => e.path), ['src/app.js']);

    // ---- file preview ----
    const md = await api(base, 'GET', `/api/projects/${project.id}/file?path=README.md`);
    assert.equal(md.status, 200);
    assert.equal(md.data.file.kind, 'markdown');
    assert.match(md.data.file.content, /Hello \*\*panel\*\*/);
    const code = await api(base, 'GET', `/api/projects/${project.id}/file?path=src%2Fapp.js`);
    assert.equal(code.data.file.kind, 'text');
    assert.match(code.data.file.content, /answer = 43/);
    const binary = await api(base, 'GET', `/api/projects/${project.id}/file?path=blob.bin`);
    assert.equal(binary.data.file.kind, 'binary');
    assert.equal(binary.data.file.content, null);
    const image = await api(base, 'GET', `/api/projects/${project.id}/file?path=pixel.png`);
    assert.equal(image.status, 200);
    assert.equal(image.data.file.kind, 'image');
    assert.match(image.data.file.rawUrl, /\/raw\?path=pixel\.png/);
    const raw = await fetch(`${base}${image.data.file.rawUrl}`);
    assert.equal(raw.status, 200);
    assert.equal(raw.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await raw.arrayBuffer()), png);
    const rawNonImage = await fetch(`${base}/api/projects/${project.id}/raw?path=README.md`);
    assert.equal(rawNonImage.status, 415);

    // ---- traversal and missing files ----
    const traversal = await api(base, 'GET', `/api/projects/${project.id}/file?path=..%2F..%2Fsecret.txt`);
    assert.equal(traversal.status, 400);
    const missing = await api(base, 'GET', `/api/projects/${project.id}/file?path=nope.txt`);
    assert.equal(missing.status, 404);
    const missingProject = await api(base, 'GET', '/api/projects/prj_missing/tree');
    assert.equal(missingProject.status, 404);

    // ---- changes ----
    const changes = await api(base, 'GET', `/api/projects/${project.id}/changes`);
    assert.equal(changes.status, 200);
    assert.equal(typeof changes.data.isRepo, 'boolean');
    assert.ok(Array.isArray(changes.data.files));
    if (gitReady) {
      assert.equal(changes.data.isRepo, true);
      const byPath = new Map(changes.data.files.map((f) => [f.path, f]));
      assert.equal(byPath.get('README.md')?.code, 'M');
      assert.equal(byPath.get('src/app.js')?.code, 'M');
      assert.equal(byPath.get('pixel.png')?.code, 'U');
      assert.ok(byPath.get('README.md').additions >= 1);
    }

    // ---- artifacts: tool-referenced file + uncommitted workspace files ----
    const sessionRes = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' });
    assert.equal(sessionRes.status, 201);
    const sessionId = sessionRes.data.session.id;
    server.store.getSession(sessionId).messages.push({
      id: 'msg_artifact_tool',
      role: 'assistant',
      content: '',
      toolCalls: [
        {
          id: 'tool_artifact_1',
          name: 'write_file',
          args: { file_path: path.join(panelRoot, 'README.md') },
          status: 'done',
          output: 'ok',
        },
      ],
      createdAt: new Date().toISOString(),
    });
    const artifacts = await api(base, 'GET', `/api/projects/${project.id}/artifacts?sessionId=${sessionId}`);
    assert.equal(artifacts.status, 200);
    const artifactPaths = artifacts.data.artifacts.map((a) => a.path);
    assert.ok(artifactPaths.includes('README.md'));
    if (gitReady) {
      assert.ok(artifactPaths.includes('pixel.png'));
      assert.ok(artifactPaths.includes('src/app.js'));
      assert.equal(artifacts.data.artifacts.find((a) => a.path === 'pixel.png').kind, 'image');
    }

    // ---- temporary sessions: flagged on create, removed on restart ----
    const temp = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock', temporary: true });
    assert.equal(temp.status, 201);
    assert.equal(temp.data.session.temporary, true);
    const tempId = temp.data.session.id;
    const sent = await api(base, 'POST', `/api/sessions/${tempId}/messages`, { content: '临时对话' });
    assert.equal(sent.status, 202);
    await waitFor(
      async () => {
        const s = await api(base, 'GET', '/api/state');
        const cur = s.data.sessions.find((x) => x.id === tempId);
        return cur && cur.messages.length === 2 && cur.messages[1].status === 'done' ? cur : null;
      },
      { label: 'temporary session reply' },
    );
    const delTemp = await api(base, 'DELETE', `/api/sessions/${tempId}`);
    assert.equal(delTemp.status, 200);

    // leave a second temporary session behind to make sure restart cleans it up
    const temp2 = await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock', temporary: true });
    assert.equal(temp2.status, 201);
    const temp2Id = temp2.data.session.id;
    assert.equal(server.store.state.sessions.some((s) => s.id === temp2Id), true);
    await server.close();

    const second = await boot();
    try {
      const restored = await api(second.url, 'GET', '/api/state');
      assert.equal(restored.data.sessions.some((s) => s.id === temp2Id), false, 'temporary sessions do not survive restarts');
      assert.equal(restored.data.sessions.some((s) => s.id === sessionId), true);
    } finally {
      await second.close();
    }
  } finally {
    await server.close().catch(() => {});
  }
});

test('unread flag and failed-seen set (docs §3.12.7)', async () => {
  const server = await boot();
  const base = server.url;
  try {
    const project = await api(base, 'POST', '/api/projects', { name: '未读组', path: workspaceRoot });
    const projectId = project.data.project.id;

    const created = await api(base, 'POST', '/api/sessions', { projectId, harnessId: 'mock' });
    const sessionId = created.data.session.id;
    // A brand-new task is not "new to the user".
    assert.equal(created.data.session.unread, false);
    assert.equal(created.data.session.status, 'pending');

    // Mark read is a no-op on something already read, but must still be accepted.
    const readAgain = await api(base, 'PATCH', `/api/sessions/${sessionId}`, { unread: false });
    assert.equal(readAgain.status, 200);
    assert.equal(readAgain.data.session.unread, false);

    const markRead = await api(base, 'PATCH', `/api/sessions/${sessionId}`, { unread: true });
    assert.equal(markRead.status, 200);
    assert.equal(markRead.data.session.unread, true);

    // Marking read must not count as activity: it cannot reorder the sidebar.
    const before = await api(base, 'GET', '/api/state');
    const beforeSession = before.data.sessions.find((s) => s.id === sessionId);
    await api(base, 'PATCH', `/api/sessions/${sessionId}`, { unread: false });
    const after = await api(base, 'GET', '/api/state');
    const afterSession = after.data.sessions.find((s) => s.id === sessionId);
    assert.equal(afterSession.updatedAt, beforeSession.updatedAt, 'unread toggle must not bump updatedAt');
    assert.equal(afterSession.unread, false);

    // Unread is accepted while a task is not running; the 409 guard only covers harness switches.
    assert.equal((await api(base, 'PATCH', `/api/sessions/${sessionId}`, { unread: true })).status, 200);

    // ---- failed-seen set ----
    const empty = await api(base, 'GET', '/api/state');
    assert.deepEqual(empty.data.settings.sidebar.failedSeenIds, []);

    const put = await api(base, 'PUT', '/api/sidebar/failed-seen', { ids: [sessionId, sessionId, '  ', 42] });
    assert.equal(put.status, 200);
    // Duplicates, blanks and non-strings are dropped.
    assert.deepEqual(put.data.ids, [sessionId]);

    // Replacing is idempotent and wholesale.
    const again = await api(base, 'PUT', '/api/sidebar/failed-seen', { ids: [sessionId] });
    assert.deepEqual(again.data.ids, [sessionId]);

    const replaced = await api(base, 'PUT', '/api/sidebar/failed-seen', { ids: ['other'] });
    assert.deepEqual(replaced.data.ids, ['other']);

    // It survives a reload, because it lives in the state file rather than in memory.
    const reloaded = await api(base, 'GET', '/api/state');
    assert.deepEqual(reloaded.data.settings.sidebar.failedSeenIds, ['other']);

    // A bad body is a 400, not a silent wipe of the set.
    const bad = await api(base, 'PUT', '/api/sidebar/failed-seen', { ids: 'nope' });
    assert.equal(bad.status, 400);
    const stillThere = await api(base, 'GET', '/api/state');
    assert.deepEqual(stillThere.data.settings.sidebar.failedSeenIds, ['other']);

    // The cap keeps the newest 500.
    const many = Array.from({ length: 520 }, (_, i) => `ses_${String(i).padStart(4, '0')}`);
    const capped = await api(base, 'PUT', '/api/sidebar/failed-seen', { ids: many });
    assert.equal(capped.data.ids.length, 500);
    assert.equal(capped.data.ids[499], many[519], 'newest ids survive the trim');
    assert.equal(capped.data.ids[0], many[20], 'oldest ids are dropped');
  } finally {
    await server.close();
  }
});
