import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import { createOpenBuddyServer } from '../server/app.js';

/**
 * These tests pin the rules that are easiest to get subtly wrong in a three-section sidebar
 * (docs/PROJECT_GROUP_ALIGNMENT.md §3.6–3.7):
 * - group sorting compares `lastActivityAt`, so renaming must not reorder anything
 * - "recent" is the ungrouped inbox, not "all tasks"
 * - the pinned section is one mixed list ordered by `pinOrder`
 * - removing a group keeps its tasks
 */

function tmpDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `openbuddy-sections-${label}-`));
}

function project(overrides = {}) {
  return {
    id: 'prj',
    name: 'G',
    path: 'C:/repo',
    folders: [{ path: 'C:/repo', primary: true, displayName: null }],
    pinned: false,
    pinOrder: null,
    sortOrder: 0,
    sourceKind: 'user',
    lastActivityAt: '2024-01-01T00:00:00.000Z',
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function session(overrides = {}) {
  return {
    id: 'ses',
    projectId: null,
    title: 'T',
    harnessId: 'mock',
    model: null,
    needsContext: false,
    pinned: false,
    pinOrder: null,
    archivedAt: null,
    createdAt: '2024-01-01T00:00:00.000Z',
    updatedAt: '2024-01-01T00:00:00.000Z',
    messages: [],
    ...overrides,
  };
}

const SIDEBAR = { groupSortMode: 'updatedAt', hideOtherSectionsInRecent: true, sectionOrder: ['pinned', 'recent', 'groups'] };

/**
 * The selectors are plain TypeScript with no React dependency, and Node strips types natively,
 * so they can be imported directly instead of being re-implemented here.
 */
function loadSelectors() {
  return import('../web/src/sidebar-sections.ts');
}

test('sidebar selectors: recent inbox, group sorting and mixed pinning', async () => {
  const m = await loadSelectors();

  const settings = { ...SIDEBAR };
  const grouped = session({ id: 's_grouped', projectId: 'p1', updatedAt: '2024-03-01T00:00:00.000Z' });
  const ungrouped = session({ id: 's_free', projectId: null, updatedAt: '2024-02-01T00:00:00.000Z' });
  const pinnedFree = session({ id: 's_pinned', projectId: null, pinned: true, pinOrder: 0, updatedAt: '2024-04-01T00:00:00.000Z' });
  const archived = session({ id: 's_arch', projectId: null, archivedAt: '2024-05-01T00:00:00.000Z' });
  const temporary = session({ id: 's_tmp', projectId: null, temporary: true });
  const all = [grouped, ungrouped, pinnedFree, archived, temporary];

  // ---- hideOtherSectionsInRecent ON: only ungrouped, unpinned, live tasks ----
  assert.deepEqual(
    m.listRecent(all, settings).map((s) => s.id),
    ['s_free'],
    'grouped, pinned, archived and temporary tasks are all excluded',
  );

  // ---- OFF: everything visible except archived/temporary, so tasks may repeat across sections ----
  assert.deepEqual(
    m.listRecent(all, { ...settings, hideOtherSectionsInRecent: false }).map((s) => s.id),
    ['s_pinned', 's_grouped', 's_free'],
  );

  // ---- group sorting: updatedAt mode compares lastActivityAt, not updatedAt ----
  const renamed = project({
    id: 'p_renamed',
    name: '刚改名',
    updatedAt: '2024-12-31T00:00:00.000Z', // metadata change only
    lastActivityAt: '2024-01-01T00:00:00.000Z',
  });
  const active = project({ id: 'p_active', lastActivityAt: '2024-06-01T00:00:00.000Z', updatedAt: '2024-06-01T00:00:00.000Z' });
  assert.deepEqual(
    m.sortGroups([renamed, active], 'updatedAt').map((p) => p.id),
    ['p_active', 'p_renamed'],
    'a rename must not float a group to the top',
  );

  // ---- manual mode honours sortOrder; null entries trail ----
  const a = project({ id: 'p_a', sortOrder: 2 });
  const b = project({ id: 'p_b', sortOrder: 0 });
  const c = project({ id: 'p_c', sortOrder: null });
  assert.deepEqual(
    m.sortGroups([a, b, c], 'manual').map((p) => p.id),
    ['p_b', 'p_a', 'p_c'],
  );

  // ---- pinned list mixes both kinds purely by pinOrder ----
  const pinnedGroup = project({ id: 'p_pin', pinned: true, pinOrder: 1 });
  const pinnedTask = session({ id: 's_pin', pinned: true, pinOrder: 0 });
  const entries = m.listPinned([pinnedGroup], [pinnedTask, pinnedFree]);
  assert.deepEqual(entries.map((e) => e.key), ['task:s_pin', 'task:s_pinned', 'group:p_pin'].slice(0, entries.length));
  assert.equal(entries[0].kind, 'task');
  assert.equal(entries[entries.length - 1].kind, 'group', 'higher pinOrder sorts later regardless of kind');

  // ---- group counts ignore archived tasks ----
  assert.equal(m.countGroupTasks([grouped, session({ id: 'x', projectId: 'p1', archivedAt: '2024-01-01T00:00:00.000Z' })], 'p1'), 1);
});

test('pinned store: mixed ordering, dense renumbering and unpin', () => {
  const dir = tmpDir('pin');
  try {
    const store = new Store({ dataDir: dir });
    const a = store.createProject({ name: 'A', folders: [{ path: path.join(dir, 'a') }] });
    const b = store.createProject({ name: 'B', folders: [{ path: path.join(dir, 'b') }] });
    const t1 = store.createSession({ projectId: a.id, harnessId: 'mock' });
    const t2 = store.createSession({ projectId: a.id, harnessId: 'mock' });

    // Pin order is a single shared sequence across groups and tasks.
    store.setPinned('task', t1.id, true);
    store.setPinned('group', b.id, true);
    store.setPinned('task', t2.id, true);
    assert.equal(store.getSession(t1.id).pinOrder, 0);
    assert.equal(store.getProject(b.id).pinOrder, 1);
    assert.equal(store.getSession(t2.id).pinOrder, 2);

    // Insert before an existing entry.
    store.setPinned('group', a.id, true, `task:${t1.id}`);
    assert.equal(store.getProject(a.id).pinOrder, 0);
    assert.equal(store.getSession(t1.id).pinOrder, 1, 'shifted down');

    // Unpinning renumbers the survivors so the values stay dense.
    store.setPinned('group', a.id, false);
    assert.equal(store.getProject(a.id).pinned, false);
    assert.equal(store.getProject(a.id).pinOrder, null);
    assert.equal(store.getSession(t1.id).pinOrder, 0);
    assert.equal(store.getProject(b.id).pinOrder, 1);
    assert.equal(store.getSession(t2.id).pinOrder, 2);

    // Explicit reorder of the mixed list.
    store.reorderPinned([`task:${t2.id}`, `group:${b.id}`, `task:${t1.id}`]);
    assert.equal(store.getSession(t2.id).pinOrder, 0);
    assert.equal(store.getProject(b.id).pinOrder, 1);
    assert.equal(store.getSession(t1.id).pinOrder, 2);

    // Idempotent: pinning an already-pinned item keeps one entry.
    store.setPinned('task', t1.id, true);
    const pinned = store.state.sessions.filter((s) => s.pinned).length + store.state.projects.filter((p) => p.pinned).length;
    assert.equal(pinned, 3);

    assert.throws(() => store.setPinned('group', 'prj_nope', true), /分组不存在/);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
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

test('API: removing a group keeps its tasks and they remain runnable', async () => {
  const root = tmpDir('api');
  const dataDir = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'ws');
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    // ---- state exposes the sidebar settings ----
    const initial = await api(base, 'GET', '/api/state');
    assert.deepEqual(initial.data.settings.sidebar, {
      groupSortMode: 'updatedAt',
      hideOtherSectionsInRecent: true,
      sectionOrder: ['pinned', 'recent', 'groups'],
      failedSeenIds: [],
    });

    const created = await api(base, 'POST', '/api/projects', { path: 'repo', name: '待删组' });
    assert.equal(created.status, 201);
    const project = created.data.project;
    assert.equal(project.folders.length, 1);
    assert.equal(project.folders[0].primary, true);
    assert.equal(project.sourceKind, 'user');

    const s1 = (await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' })).data.session;
    const s2 = (await api(base, 'POST', '/api/sessions', { projectId: project.id, harnessId: 'mock' })).data.session;
    assert.equal(s1.cwd, project.path, 'cwd defaults to the primary folder');

    // ---- default removal keeps tasks ----
    const removed = await api(base, 'DELETE', `/api/projects/${project.id}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.data.sessionsDeleted, false);
    assert.deepEqual(removed.data.detachedSessionIds.sort(), [s1.id, s2.id].sort());
    assert.deepEqual(removed.data.sessionIds.sort(), [s1.id, s2.id].sort());

    const after = await api(base, 'GET', '/api/state');
    assert.equal(after.data.projects.length, 0, 'group is gone');
    assert.equal(after.data.sessions.length, 2, 'tasks survive');
    for (const s of after.data.sessions) {
      assert.equal(s.projectId, null, 'and are ungrouped, so they show up in "recent"');
    }

    // ---- a detached task can still run: this is what makes the keep-tasks semantics honest ----
    const sent = await api(base, 'POST', `/api/sessions/${s1.id}/messages`, { content: '分组没了还能跑吗' });
    assert.equal(sent.status, 202, JSON.stringify(sent.data));

    const deadline = Date.now() + 20000;
    let finished = null;
    while (Date.now() < deadline) {
      const state = await api(base, 'GET', '/api/state');
      const cur = state.data.sessions.find((s) => s.id === s1.id);
      if (cur && cur.messages.length === 2 && cur.messages[1].status === 'done') {
        finished = cur;
        break;
      }
      await new Promise((r) => setTimeout(r, 80));
    }
    assert.ok(finished, 'the ungrouped task completed a turn');
    assert.match(finished.messages[1].content, /Demo 内核已收到消息/);

    // ---- explicit opt-in still deletes the conversations ----
    const group2 = (await api(base, 'POST', '/api/projects', { path: 'repo2', name: '组2' })).data.project;
    const t3 = (await api(base, 'POST', '/api/sessions', { projectId: group2.id, harnessId: 'mock' })).data.session;
    const hard = await api(base, 'DELETE', `/api/projects/${group2.id}`, { deleteSessions: true });
    assert.equal(hard.status, 200);
    assert.equal(hard.data.sessionsDeleted, true);
    const finalState = await api(base, 'GET', '/api/state');
    assert.equal(finalState.data.sessions.some((s) => s.id === t3.id), false, 'task deleted on request');
    assert.equal(finalState.data.sessions.some((s) => s.id === s2.id), true, 'previous detached tasks untouched');
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('API: pin endpoints, sidebar settings and reorder', async () => {
  const root = tmpDir('api2');
  const dataDir = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'ws');
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    const p1 = (await api(base, 'POST', '/api/projects', { path: 'one', name: '一' })).data.project;
    const p2 = (await api(base, 'POST', '/api/projects', { path: 'two', name: '二' })).data.project;
    const t1 = (await api(base, 'POST', '/api/sessions', { projectId: p1.id, harnessId: 'mock' })).data.session;

    // ---- pin a task, then a group: one shared sequence ----
    const pinTask = await api(base, 'POST', `/api/sessions/${t1.id}/pin`, { pinned: true });
    assert.equal(pinTask.status, 200);
    assert.equal(pinTask.data.session.pinned, true);
    assert.equal(pinTask.data.session.pinOrder, 0);

    const pinGroup = await api(base, 'POST', `/api/projects/${p2.id}/pin`, { pinned: true });
    assert.equal(pinGroup.status, 200);
    assert.equal(pinGroup.data.project.pinned, true);
    assert.equal(pinGroup.data.project.pinOrder, 1);

    // ---- insert before an existing entry ----
    const insertBefore = await api(base, 'POST', `/api/projects/${p1.id}/pin`, {
      pinned: true,
      beforeId: `task:${t1.id}`,
    });
    assert.equal(insertBefore.data.project.pinOrder, 0);
    const stateAfter = await api(base, 'GET', '/api/state');
    assert.equal(stateAfter.data.sessions.find((s) => s.id === t1.id).pinOrder, 1, 'shifted down');

    // ---- unpin ----
    const unpin = await api(base, 'POST', `/api/sessions/${t1.id}/pin`, { pinned: false });
    assert.equal(unpin.data.session.pinned, false);
    assert.equal(unpin.data.session.pinOrder, null);

    // ---- mixed reorder ----
    const reorder = await api(base, 'POST', '/api/pinned/reorder', { order: [`group:${p2.id}`, `group:${p1.id}`] });
    assert.equal(reorder.status, 200);

    // ---- sidebar settings round-trip ----
    const settings = await api(base, 'PATCH', '/api/settings', {
      sidebar: { groupSortMode: 'manual', hideOtherSectionsInRecent: false },
    });
    assert.equal(settings.status, 200);
    assert.equal(settings.data.settings.sidebar.groupSortMode, 'manual');
    assert.equal(settings.data.settings.sidebar.hideOtherSectionsInRecent, false);

    // ---- reordering groups switches the mode to manual so the drag is not undone ----
    await api(base, 'PATCH', '/api/settings', { sidebar: { groupSortMode: 'updatedAt' } });
    const reordered = await api(base, 'POST', '/api/projects/reorder', { order: [p2.id, p1.id] });
    assert.equal(reordered.status, 200);
    // Nested under `sidebar`, like `settings:updated`, so one client reducer handles both.
    // A flat shape here used to make the client drop the new mode silently.
    assert.equal(reordered.data.settings.sidebar.groupSortMode, 'manual');
    assert.equal(reordered.data.projects.find((p) => p.id === p2.id).sortOrder, 0);
    assert.equal(reordered.data.projects.find((p) => p.id === p1.id).sortOrder, 1);

    // Invalid payloads are rejected rather than silently ignored.
    assert.equal((await api(base, 'POST', `/api/sessions/${t1.id}/pin`, {})).status, 400);
    assert.equal((await api(base, 'POST', '/api/projects/reorder', {})).status, 400);
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/**
 * Switching into manual mode must not reshuffle the list (docs §3.6 / §10).
 *
 * The two modes read different fields — `updatedAt` sorts by `lastActivityAt`, manual sorts by
 * `sortOrder` — so a naive flip makes every group jump to wherever the v2 migration left its
 * sortOrder. The client therefore sends the order it is currently rendering and the server
 * freezes exactly that.
 */
test('switching to manual mode freezes the visible order instead of reshuffling', async () => {
  const root = tmpDir('freeze');
  const dataDir = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'ws');
  fs.mkdirSync(workspaceRoot, { recursive: true });

  const server = await createOpenBuddyServer({
    port: 0,
    dataDir,
    workspaceRoot,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  try {
    const ids = [];
    for (const name of ['old', 'mid', 'new']) {
      const created = await api(base, 'POST', '/api/projects', { path: name, name });
      ids.push(created.data.project.id);
      // Spread creation times so `updatedAt` order is deterministic and differs from creation
      // order later on.
      await new Promise((r) => setTimeout(r, 5));
    }
    const [oldId, midId, newId] = ids;

    // Push `old` to the top of the activity ordering by touching it with a newer task.
    const t = (await api(base, 'POST', '/api/sessions', { projectId: oldId, harnessId: 'mock' })).data.session;
    assert.equal(t.projectId, oldId);

    // The rendered order in `updatedAt` mode: whoever has the newest activity first.
    const stateBefore = await api(base, 'GET', '/api/state');
    const rendered = stateBefore.data.projects
      .slice()
      .sort((a, b) => String(b.lastActivityAt ?? b.updatedAt).localeCompare(String(a.lastActivityAt ?? a.updatedAt)))
      .map((p) => p.id);
    assert.deepEqual(rendered, [oldId, newId, midId], 'newest activity first');

    // Flip into manual mode carrying the rendered order, exactly like the client does.
    const flipped = await api(base, 'PATCH', '/api/settings', {
      sidebar: { groupSortMode: 'manual' },
      groupOrder: rendered,
    });
    assert.equal(flipped.status, 200);
    assert.equal(flipped.data.settings.sidebar.groupSortMode, 'manual');

    // The response carries the frozen sortOrders, otherwise the client would keep stale values.
    assert.deepEqual(
      flipped.data.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => p.id),
      rendered,
      'frozen order matches what the user saw',
    );

    const stateAfter = await api(base, 'GET', '/api/state');
    assert.deepEqual(
      stateAfter.data.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => p.id),
      rendered,
      'persisted order survives a reload',
    );

    // Ids the client omitted must not be dropped or duplicated.
    const partial = await api(base, 'PATCH', '/api/settings', {
      sidebar: { groupSortMode: 'updatedAt' },
      groupOrder: [],
    });
    assert.equal(partial.status, 200);
    const backToManual = await api(base, 'PATCH', '/api/settings', {
      sidebar: { groupSortMode: 'manual' },
      groupOrder: [midId],
    });
    const order = backToManual.data.projects.slice().sort((a, b) => a.sortOrder - b.sortOrder).map((p) => p.id);
    assert.equal(order[0], midId, 'the mentioned id moves first');
    assert.equal(order.length, 3, 'no group is lost');
    assert.equal(new Set(order).size, 3, 'no group is duplicated');
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('API: multi-folder groups resolve their workspace root from the primary folder', async () => {
  const root = tmpDir('multi');
  const dataDir = path.join(root, 'data');
  const workspaceRoot = path.join(root, 'ws');
  const primary = path.join(workspaceRoot, 'primary');
  const secondary = path.join(workspaceRoot, 'secondary');
  fs.mkdirSync(primary, { recursive: true });
  fs.mkdirSync(secondary, { recursive: true });
  fs.writeFileSync(path.join(primary, 'only-in-primary.txt'), 'x', 'utf8');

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
      name: '多文件夹',
      folders: [
        { path: primary, primary: false },
        { path: secondary, primary: true },
      ],
    });
    assert.equal(created.status, 201);
    const project = created.data.project;
    assert.equal(project.folders.length, 2);
    assert.equal(project.path, fs.realpathSync.native(secondary), 'path mirrors the primary folder');
    assert.equal(project.folders.find((f) => f.primary).path, fs.realpathSync.native(secondary));

    // Workspace views are rooted at the primary folder, so the primary's files are visible.
    const tree = await api(base, 'GET', `/api/projects/${project.id}/tree`);
    assert.equal(tree.status, 200);
    assert.equal(tree.data.entries.some((e) => e.name === 'only-in-primary.txt'), false);

    // Switch the primary folder and the root follows.
    const switched = await api(base, 'PATCH', `/api/projects/${project.id}`, {
      folders: [
        { path: primary, primary: true },
        { path: secondary, primary: false },
      ],
    });
    assert.equal(switched.status, 200);
    assert.equal(switched.data.project.path, fs.realpathSync.native(primary));
    const tree2 = await api(base, 'GET', `/api/projects/${project.id}/tree`);
    assert.equal(tree2.data.entries.some((e) => e.name === 'only-in-primary.txt'), true);

    // Extra folders must already exist; only the first may be auto-created.
    const missingSecond = await api(base, 'POST', '/api/projects', {
      name: '缺目录',
      folders: [{ path: path.join(workspaceRoot, 'fresh') }, { path: path.join(workspaceRoot, 'nope') }],
    });
    assert.equal(missingSecond.status, 400);
    assert.equal(fs.existsSync(path.join(workspaceRoot, 'nope')), false, 'no stray directory created');
  } finally {
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
