import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { createOpenBuddyServer } from '../server/app.js';
import { checkGroupName, folderLabel, nameWidth, projectRemovalCopy, truncateByNameWidth } from '../web/src/group-rules.ts';

/**
 * Covers the group editor and the move-to-group picker: folder list rules, the validate endpoint
 * that badges vanished folders, and the move semantics (cwd must not follow the task).
 */

function tmpDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `openbuddy-editor-${label}-`));
}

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

test('group-rules mirror the server: width, illegal chars, duplicates', () => {
  // Width accounting must match server/schema.js exactly, or the editor would let a name through
  // that the server then rejects.
  assert.equal(nameWidth('abc'), 3);
  assert.equal(nameWidth('中文'), 4);
  assert.equal(nameWidth(''), 0);
  assert.equal(truncateByNameWidth('a'.repeat(40)), 'a'.repeat(32));
  assert.equal(truncateByNameWidth('中'.repeat(20)), '中'.repeat(16));
  assert.equal(truncateByNameWidth('😀'.repeat(20)), '😀'.repeat(16), 'surrogate pairs stay intact');

  const siblings = [{ id: 'p1', name: 'Alpha' }];
  assert.equal(checkGroupName('Alpha', siblings, null).valid, false);
  assert.equal(checkGroupName('Alpha', siblings, null).message, '已存在同名分组，请换一个');
  assert.equal(checkGroupName('alpha', siblings, null).valid, true, 'case-sensitive');
  assert.equal(checkGroupName('Alpha', siblings, 'p1').valid, true, 'editing itself is fine');

  assert.equal(checkGroupName('', siblings, null).valid, false);
  assert.equal(checkGroupName('a/b', siblings, null).valid, false);
  assert.equal(checkGroupName('a'.repeat(33), siblings, null).valid, false);
  assert.equal(checkGroupName('a'.repeat(32), siblings, null).valid, true);
  assert.equal(checkGroupName('中'.repeat(16), siblings, null).valid, true);
  assert.equal(checkGroupName('中'.repeat(17), siblings, null).valid, false);

  assert.equal(folderLabel('C:\\repo\\alpha'), 'alpha');
  assert.equal(folderLabel('/home/me/beta'), 'beta');
  assert.equal(folderLabel('C:\\repo\\alpha\\'), 'alpha');
});

test('removal copy switches with the delete-conversations checkbox', () => {
  // Verbatim from `delete.space.*` / `delete.workspace.dialog.contentWithTasks`, with one
  // deliberate wording change: OpenBuddy has no 「全部任务」 section, the inbox is 「最近」.
  const project = { name: 'alpha' };

  assert.equal(projectRemovalCopy(project, 0, false), '确认后将从列表中移除该分组，请确认是否移除？');
  assert.equal(
    projectRemovalCopy(project, 3, false),
    '该分组下有 3 个任务。移除分组后这些任务将保留，可在「最近」中继续查看。',
  );
  assert.equal(
    projectRemovalCopy(project, 3, true),
    '该分组下有 3 个任务，移除分组后这些任务将被同时删除，确认移除？',
  );

  // Checking the box with zero tasks must not invent a "0 个任务" sentence.
  assert.equal(projectRemovalCopy(project, 0, true), '确认后将从列表中移除该分组，请确认是否移除？');
});

test('validate endpoint badges folders that disappeared', async () => {
  const root = tmpDir('validate');
  const dataDir = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'ws');
  const kept = path.join(workspaceRoot, 'kept');
  const doomed = path.join(workspaceRoot, 'doomed');
  fs.mkdirSync(kept, { recursive: true });
  fs.mkdirSync(doomed, { recursive: true });

  const server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    const created = await api(base, 'POST', '/api/projects', {
      name: '两组',
      folders: [
        { path: kept, primary: true },
        { path: doomed, primary: false },
      ],
    });
    assert.equal(created.status, 201);
    const project = created.data.project;

    const healthy = await api(base, 'GET', `/api/projects/${project.id}/validate`);
    assert.equal(healthy.status, 200);
    assert.equal(healthy.data.folders.length, 2);
    assert.ok(healthy.data.folders.every((f) => f.exists === true));
    assert.equal(healthy.data.folders.filter((f) => f.primary).length, 1);

    // Delete a folder out from under the group.
    fs.rmSync(doomed, { recursive: true, force: true });
    const after = await api(base, 'GET', `/api/projects/${project.id}/validate`);
    assert.equal(after.data.folders.find((f) => f.path.endsWith('doomed')).exists, false);
    assert.equal(after.data.folders.find((f) => f.path.endsWith('kept')).exists, true);

    // Saving must NOT silently drop the missing folder: the editor decides, not the store.
    const saved = await api(base, 'PATCH', `/api/projects/${project.id}`, {
      folders: [
        { path: kept, primary: true },
        { path: doomed, primary: false },
      ],
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.project.folders.length, 2, 'missing folder is preserved');

    // Unknown group is a 404, not an empty 200.
    assert.equal((await api(base, 'GET', '/api/projects/prj_nope/validate')).status, 404);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('editor save path: 16-folder cap, primary switch and duplicate rejection', () => {
  const dir = tmpDir('cap');
  try {
    const store = new Store({ dataDir: dir });

    // Folders beyond the cap are dropped rather than rejected, so the list stays usable.
    const many = Array.from({ length: 20 }, (_, i) => ({ path: path.join(dir, `f${i}`), primary: i === 0 }));
    const group = store.createProject({ name: '多目录', folders: many });
    assert.equal(group.folders.length, 16);
    assert.equal(group.folders.filter((f) => f.primary).length, 1);
    assert.equal(group.path, group.folders[0].path);

    // Switching the primary folder moves `path` with it.
    const switched = store.updateProject(group.id, {
      folders: group.folders.map((f, i) => ({ path: f.path, primary: i === 3 })),
    });
    assert.equal(switched.folders.find((f) => f.primary).path, group.folders[3].path);
    assert.equal(switched.path, group.folders[3].path);

    // Duplicate paths collapse to one entry.
    const deduped = store.updateProject(group.id, {
      folders: [{ path: path.join(dir, 'a'), primary: true }, { path: path.join(dir, 'a'), primary: false }],
    });
    assert.equal(deduped.folders.length, 1);

    // Renaming to a sibling's name is refused.
    store.createProject({ name: '另一个', folders: [{ path: path.join(dir, 'other') }] });
    assert.throws(() => store.updateProject(group.id, { name: '另一个' }), /已存在同名分组/);
    // Same name for itself is a no-op success.
    assert.equal(store.updateProject(group.id, { name: '多目录' }).name, '多目录');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('move to group never rewrites the task cwd and can detach', async () => {
  const root = tmpDir('move');
  const dataDir = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'ws');
  fs.mkdirSync(path.join(workspaceRoot, 'alpha'), { recursive: true });
  fs.mkdirSync(path.join(workspaceRoot, 'beta'), { recursive: true });

  const server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    const alpha = (await api(base, 'POST', '/api/projects', { path: 'alpha', name: 'alpha' })).data.project;
    const beta = (await api(base, 'POST', '/api/projects', { path: 'beta', name: 'beta' })).data.project;

    const session = (await api(base, 'POST', '/api/sessions', { projectId: alpha.id, harnessId: 'mock' })).data.session;
    const originalCwd = session.cwd;
    assert.equal(originalCwd, alpha.path);

    // Move into beta: the task keeps running where it was (docs §5).
    const moved = await api(base, 'PATCH', `/api/sessions/${session.id}`, { projectId: beta.id });
    assert.equal(moved.status, 200);
    assert.equal(moved.data.session.projectId, beta.id);
    assert.equal(moved.data.session.cwd, originalCwd, 'cwd must not follow the move');

    // Detach into "recent".
    const detached = await api(base, 'PATCH', `/api/sessions/${session.id}`, { projectId: null });
    assert.equal(detached.status, 200);
    assert.equal(detached.data.session.projectId, null);
    assert.equal(detached.data.session.cwd, originalCwd);

    // A detached task still runs from its own folder.
    const sent = await api(base, 'POST', `/api/sessions/${session.id}/messages`, { content: '移动到最近后还能跑吗' });
    assert.equal(sent.status, 202);

    const deadline = Date.now() + 20000;
    let done = null;
    while (Date.now() < deadline) {
      const state = await api(base, 'GET', '/api/state');
      const cur = state.data.sessions.find((s) => s.id === session.id);
      if (cur && cur.messages.length === 2 && cur.messages[1].status === 'done') {
        done = cur;
        break;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.ok(done, 'detached task completed a turn');

    // A dangling target is a 404 and leaves the task where it was.
    const bad = await api(base, 'PATCH', `/api/sessions/${session.id}`, { projectId: 'prj_nope' });
    assert.equal(bad.status, 404);
    const stillThere = await api(base, 'GET', '/api/state');
    assert.equal(stillThere.data.sessions.find((s) => s.id === session.id).projectId, null);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
