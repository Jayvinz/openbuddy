import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../server/store.js';
import {
  MAX_FOLDERS,
  SCHEMA_VERSION,
  migrateStateToV2,
  nameWidth,
  normalizeFolders,
  normalizeSidebar,
  primaryFolderPath,
  truncateByNameWidth,
  validateGroupName,
} from '../server/schema.js';

function tmpDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `openbuddy-${label}-`));
}

/** A realistic v1 file: 3 groups whose `createdAt` decides the current visual order. */
function writeV1File(dataDir, { version = 1 } = {}) {
  const state = {
    version,
    settings: { defaultHarnessId: 'mock' },
    projects: [
      { id: 'prj_old', name: '最旧', path: path.join(dataDir, 'repo-old'), createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-02T00:00:00.000Z' },
      { id: 'prj_new', name: '最新', path: path.join(dataDir, 'repo-new'), createdAt: '2024-03-01T00:00:00.000Z', updatedAt: '2024-03-02T00:00:00.000Z' },
      { id: 'prj_mid', name: '中间', path: path.join(dataDir, 'repo-mid'), createdAt: '2024-02-01T00:00:00.000Z', updatedAt: '2024-02-02T00:00:00.000Z' },
    ],
    sessions: [
      { id: 'ses_a', projectId: 'prj_new', title: 'A', harnessId: 'mock', createdAt: '2024-03-01T00:00:00.000Z', updatedAt: '2024-03-05T00:00:00.000Z', messages: [] },
      { id: 'ses_b', projectId: 'prj_old', title: 'B', harnessId: 'mock', createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-03T00:00:00.000Z', messages: [] },
      // Temporary sessions must not survive a reload.
      { id: 'ses_tmp', projectId: 'prj_mid', title: 'T', harnessId: 'mock', temporary: true, createdAt: '2024-02-01T00:00:00.000Z', updatedAt: '2024-02-01T00:00:00.000Z', messages: [] },
      // Dangling reference: its group no longer exists.
      { id: 'ses_ghost', projectId: 'prj_missing', title: 'G', harnessId: 'mock', createdAt: '2024-02-01T00:00:00.000Z', updatedAt: '2024-02-01T00:00:00.000Z', messages: [] },
    ],
  };
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'openbuddy.json'), JSON.stringify(state, null, 2), 'utf8');
  return state;
}

test('schema helpers: name width, truncation, validation, folders, sidebar', () => {
  // Width units: ASCII = 1, CJK = 2.
  assert.equal(nameWidth('abc'), 3);
  assert.equal(nameWidth('中文'), 4);
  assert.equal(nameWidth('a中'), 3);
  assert.equal(nameWidth(''), 0);

  // 32 ASCII is fine, 33 is not; 16 CJK is fine, 17 is not.
  assert.equal(validateGroupName('a'.repeat(32)).ok, true);
  assert.equal(validateGroupName('a'.repeat(33)).reason, 'too_long');
  assert.equal(validateGroupName('中'.repeat(16)).ok, true);
  assert.equal(validateGroupName('中'.repeat(17)).reason, 'too_long');

  assert.equal(validateGroupName('  ').reason, 'empty');
  assert.equal(validateGroupName('a/b').reason, 'illegal');
  assert.equal(validateGroupName('a:b').reason, 'illegal');
  assert.equal(validateGroupName('a|b').reason, 'illegal');
  assert.equal(validateGroupName('ok').ok, true);
  // Whitespace around a valid name is trimmed rather than rejected.
  assert.deepEqual(validateGroupName('  ok  '), { ok: true, name: 'ok', reason: null, message: null });

  // Reserved device names: only the strict path rejects them.
  assert.equal(validateGroupName('con').ok, true);
  assert.equal(validateGroupName('con', { strict: true }).reason, 'reserved');

  // Duplicates are case-sensitive and can exclude the edited group.
  const siblings = [{ id: 'p1', name: 'Alpha' }];
  assert.equal(validateGroupName('Alpha', { siblings }).reason, 'duplicate');
  assert.equal(validateGroupName('alpha', { siblings }).ok, true);
  assert.equal(validateGroupName('Alpha', { siblings, excludeId: 'p1' }).ok, true);

  // Truncation never exceeds the budget and never splits a surrogate pair.
  assert.equal(nameWidth(truncateByNameWidth('中'.repeat(20))), 32);
  assert.equal(nameWidth(truncateByNameWidth('a'.repeat(40))), 32);
  assert.equal(truncateByNameWidth('😀'.repeat(20)), '😀'.repeat(16));

  // Folders: dedupe by path, clamp to MAX_FOLDERS, exactly one primary.
  const folded = normalizeFolders([
    { path: 'C:/a', primary: false },
    { path: 'C:/A', primary: false },
    { path: 'C:/b', primary: false },
  ]);
  assert.ok(folded.length <= 2, 'duplicate paths collapse');
  assert.equal(folded.filter((f) => f.primary).length, 1);
  assert.equal(folded[0].primary, true, 'first entry becomes primary when none was marked');

  const many = normalizeFolders(Array.from({ length: MAX_FOLDERS + 5 }, (_, i) => ({ path: `C:/d${i}` })));
  assert.equal(many.length, MAX_FOLDERS);

  const legacy = normalizeFolders([], { legacyPath: 'C:/only' });
  assert.deepEqual(legacy, [{ path: 'C:/only', primary: true, displayName: null }]);
  assert.equal(primaryFolderPath({ path: 'C:/x', folders: [] }), 'C:/x');

  // Sidebar normalization keeps known keys, drops garbage, and never loses a section.
  assert.deepEqual(normalizeSidebar(null), {
    groupSortMode: 'updatedAt',
    hideOtherSectionsInRecent: true,
    sectionOrder: ['pinned', 'recent', 'groups'],
    failedSeenIds: [],
  });
  const custom = normalizeSidebar({ groupSortMode: 'manual', sectionOrder: ['pinned', 'pinned', 'bogus'] });
  assert.equal(custom.groupSortMode, 'manual');
  assert.deepEqual(custom.sectionOrder, ['pinned', 'recent', 'groups']);
  assert.equal(normalizeSidebar({ groupSortMode: 'nope' }).groupSortMode, 'updatedAt');

  // `pinned` is not reorderable (docs §3.14): a stored value that tries to move it is corrected,
  // because the sidebar renders this array in order and would otherwise move the pinned section.
  assert.deepEqual(normalizeSidebar({ sectionOrder: ['groups', 'pinned', 'recent'] }).sectionOrder, [
    'pinned',
    'groups',
    'recent',
  ]);
  assert.deepEqual(normalizeSidebar({ sectionOrder: ['recent', 'groups'] }).sectionOrder, [
    'pinned',
    'recent',
    'groups',
  ]);
});

test('migration v1 -> v2: lossless, order-preserving, backed up, idempotent', () => {
  const dir = tmpDir('migrate');
  try {
    writeV1File(dir);
    const original = fs.readFileSync(path.join(dir, 'openbuddy.json'), 'utf8');

    const store = new Store({ dataDir: dir });

    // ---- version + backup ----
    assert.equal(store.state.version, SCHEMA_VERSION);
    assert.equal(store.migration.migrated, true);
    assert.ok(store.migration.backupPath, 'a backup path is recorded');
    assert.ok(fs.existsSync(store.migration.backupPath), 'the backup file exists');
    assert.equal(fs.readFileSync(store.migration.backupPath, 'utf8'), original, 'backup is a byte-identical copy');
    assert.equal(store.readOnly, false);

    // ---- no group and no session was lost ----
    assert.equal(store.state.projects.length, 3);
    assert.deepEqual(
      store.state.projects.map((p) => p.id),
      ['prj_old', 'prj_new', 'prj_mid'],
      'stored order mirrors the v1 file, not the visual order',
    );

    // ---- visual order preserved: sortOrder follows createdAt DESC ----
    const ordered = store.listProjects();
    assert.deepEqual(ordered.map((p) => p.id), ['prj_new', 'prj_mid', 'prj_old']);
    assert.deepEqual(ordered.map((p) => p.sortOrder), [0, 1, 2]);

    // ---- each group gets exactly one primary folder matching its old path ----
    for (const project of store.state.projects) {
      assert.equal(project.folders.length, 1);
      assert.equal(project.folders[0].primary, true);
      assert.equal(project.folders[0].path, project.path);
      assert.equal(project.pinned, false);
      assert.equal(project.pinOrder, null);
      assert.equal(project.sourceKind, 'user');
    }

    // ---- no session silently fell into "recent" ----
    const live = store.state.sessions;
    assert.equal(live.length, 3, 'temporary session is dropped');
    assert.equal(live.filter((s) => s.projectId === 'prj_new').length, 1);
    assert.equal(live.filter((s) => s.projectId === 'prj_old').length, 1);
    assert.equal(store.getSession('ses_tmp'), null);

    // ---- dangling reference surfaces instead of vanishing ----
    const ghost = store.getSession('ses_ghost');
    assert.ok(ghost, 'session with a missing group is kept');
    assert.equal(ghost.projectId, null, 'and is detached into the recent section');

    // ---- cwd is backfilled from the owning group so the task can still run ----
    assert.equal(store.getSession('ses_a').cwd, store.getProject('prj_new').path);
    assert.equal(store.getSession('ses_a').worktree, null);

    // ---- lastActivityAt picks up the newest task ----
    assert.equal(store.getProject('prj_new').lastActivityAt, '2024-03-05T00:00:00.000Z');

    // ---- sidebar defaults ----
    assert.deepEqual(store.sidebarSettings, {
      groupSortMode: 'updatedAt',
      hideOtherSectionsInRecent: true,
      sectionOrder: ['pinned', 'recent', 'groups'],
      failedSeenIds: [],
    });

    // ---- idempotent: reloading does not migrate again or create another backup ----
    const backupsBefore = fs.readdirSync(dir).filter((f) => f.includes('v1-backup')).length;
    const second = new Store({ dataDir: dir });
    assert.equal(second.migration.migrated, false);
    assert.equal(fs.readdirSync(dir).filter((f) => f.includes('v1-backup')).length, backupsBefore);
    assert.equal(second.state.version, SCHEMA_VERSION);
    assert.deepEqual(second.state.projects.map((p) => p.id), store.state.projects.map((p) => p.id));
    assert.deepEqual(second.listProjects().map((p) => p.id), ['prj_new', 'prj_mid', 'prj_old']);
    second.close();
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('migration never rewrites the file when the backup cannot be written', () => {
  const dir = tmpDir('readonly');
  try {
    writeV1File(dir);
    const file = path.join(dir, 'openbuddy.json');
    const before = fs.readFileSync(file, 'utf8');

    // Simulate a backup failure (e.g. disk full / permission denied) by making copyFileSync throw.
    const originalCopy = fs.copyFileSync;
    fs.copyFileSync = () => {
      throw new Error('EACCES: permission denied');
    };
    let store;
    try {
      store = new Store({ dataDir: dir });
    } finally {
      fs.copyFileSync = originalCopy;
    }

    assert.equal(store.readOnly, true, 'store falls back to read-only');
    assert.equal(store.migration.migrated, true);
    assert.equal(store.migration.backupPath, null);
    // The user's v1 file is untouched, so a downgrade still works.
    assert.equal(fs.readFileSync(file, 'utf8'), before);

    // Writes are refused instead of clobbering the original.
    store.state.settings.defaultHarnessId = 'omp';
    store.persist();
    assert.equal(fs.readFileSync(file, 'utf8'), before);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('removeProject: delete-sessions vs keep-sessions semantics', () => {
  const dir = tmpDir('remove');
  try {
    const store = new Store({ dataDir: dir });
    const a = store.createProject({ name: '组A', folders: [{ path: path.join(dir, 'a') }] });
    const b = store.createProject({ name: '组B', folders: [{ path: path.join(dir, 'b') }] });

    const a1 = store.createSession({ projectId: a.id, harnessId: 'mock' });
    const a2 = store.createSession({ projectId: a.id, harnessId: 'mock' });
    const b1 = store.createSession({ projectId: b.id, harnessId: 'mock' });

    // ---- keep sessions: tasks detach into "recent" and remain runnable ----
    assert.equal(store.resolveSessionCwd(a1), a.path, 'cwd defaults to the primary folder');
    const kept = store.removeProject(a.id, { deleteSessions: false });
    assert.equal(kept.sessionsDeleted, false);
    assert.deepEqual(kept.sessionIds.sort(), [a1.id, a2.id].sort());
    assert.deepEqual(kept.detachedSessionIds.sort(), [a1.id, a2.id].sort());

    assert.equal(store.getProject(a.id), null, 'group is gone');
    assert.equal(store.getSession(a1.id).projectId, null, 'task survives, ungrouped');
    // The folder it ran in is preserved so the next turn still has a working directory.
    assert.equal(store.resolveSessionCwd(a1), a.path);

    // ---- delete sessions: legacy cascade ----
    const dropped = store.removeProject(b.id, { deleteSessions: true });
    assert.equal(dropped.sessionsDeleted, true);
    assert.deepEqual(dropped.detachedSessionIds, []);
    assert.equal(store.getSession(b1.id), null, 'task is deleted with its group');
    assert.equal(store.getSession(a1.id) !== null, true, 'other groups are untouched');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('move a session between groups and out to "recent"', () => {
  const dir = tmpDir('move');
  try {
    const store = new Store({ dataDir: dir });
    const a = store.createProject({ name: '源', folders: [{ path: path.join(dir, 'src') }] });
    const b = store.createProject({ name: '目标', folders: [{ path: path.join(dir, 'dst') }] });
    const session = store.createSession({ projectId: a.id, harnessId: 'mock' });
    assert.equal(session.cwd, a.path);

    // Moving does NOT rewrite cwd (docs §5): the group's folders describe where new tasks run,
    // so repointing an existing task would look like its files had moved.
    store.setSessionProject(session.id, b.id);
    assert.equal(store.getSession(session.id).projectId, b.id);
    assert.equal(store.getSession(session.id).cwd, a.path, 'cwd stays with the task');

    // A worktree task keeps its own cwd across a move.
    const wt = store.createSession({ projectId: b.id, harnessId: 'mock' });
    wt.worktree = {
      sourceCwd: b.path,
      worktreePath: path.join(dir, 'wt'),
      taskBranch: 'workbuddy/main-1',
      baseBranch: 'main',
    };
    store.setSessionProject(wt.id, a.id);
    assert.equal(wt.cwd, b.path, 'worktree cwd is not rewritten by a move');
    assert.equal(store.resolveSessionCwd(wt), wt.worktree.worktreePath, 'worktree path wins');

    // Detaching keeps the folder so the task can still run from "recent".
    store.setSessionProject(session.id, null);
    assert.equal(store.getSession(session.id).projectId, null);
    assert.equal(store.resolveSessionCwd(store.getSession(session.id)), a.path, 'still runs in its own folder');

    // Unknown target group is a 404, not a silent no-op.
    assert.throws(() => store.setSessionProject(session.id, 'prj_nope'), /目标分组不存在/);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('project ordering, pinning and folder updates', () => {
  const dir = tmpDir('order');
  try {
    const store = new Store({ dataDir: dir });
    const a = store.createProject({ name: 'A', folders: [{ path: path.join(dir, 'a') }] });
    const b = store.createProject({ name: 'B', folders: [{ path: path.join(dir, 'b') }] });
    const c = store.createProject({ name: 'C', folders: [{ path: path.join(dir, 'c') }] });
    assert.deepEqual(store.listProjects().map((p) => p.id), [a.id, b.id, c.id], 'append order');

    // Manual reorder: unknown ids ignored, unspecified ones pushed to the end.
    store.reorderProjects([c.id, a.id]);
    assert.deepEqual(store.listProjects().map((p) => p.id), [c.id, a.id, b.id]);

    // Pinning gets a monotonically increasing pinOrder; unpinning clears it.
    store.setProjectPinned(a.id, true);
    store.setProjectPinned(c.id, true);
    assert.ok(store.getProject(a.id).pinOrder < store.getProject(c.id).pinOrder);
    store.setProjectPinned(a.id, false);
    assert.equal(store.getProject(a.id).pinOrder, null);

    // Multi-folder update mirrors `path` and re-checks cross-group conflicts.
    const second = path.join(dir, 'a2');
    store.updateProject(a.id, {
      folders: [
        { path: path.join(dir, 'a'), primary: false },
        { path: second, primary: true },
      ],
    });
    const updated = store.getProject(a.id);
    assert.equal(updated.folders.length, 2);
    assert.equal(updated.path, second, 'path mirrors the primary folder');
    assert.equal(primaryFolderPath(updated), second);

    // A folder cannot become the primary of two groups.
    assert.throws(
      () => store.updateProject(b.id, { folders: [{ path: second, primary: true }] }),
      /已作为分组/,
    );

    // Names: duplicate rejected, illegal characters rejected, width enforced.
    assert.throws(() => store.updateProject(b.id, { name: 'A' }), /已存在同名分组/);
    assert.throws(() => store.updateProject(b.id, { name: 'bad/name' }), /名称不能包含/);
    assert.throws(() => store.updateProject(b.id, { name: '中'.repeat(17) }), /超出字数上限/);
    // Renaming the same group to its own name is fine.
    assert.equal(store.updateProject(b.id, { name: 'B' }).name, 'B');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('ungrouped sessions can be created and run', async () => {
  const dir = tmpDir('ungrouped');
  try {
    const workDir = path.join(dir, 'cwd');
    fs.mkdirSync(workDir, { recursive: true });

    const store = new Store({ dataDir: dir });
    // No project, but an explicit cwd: this is what "remove group, keep tasks" produces.
    const session = store.createSession({ projectId: null, harnessId: 'mock', cwd: workDir });
    assert.equal(session.projectId, null);
    assert.equal(store.resolveSessionCwd(session), workDir);
    assert.equal(store.sessionMeta(session).projectId, null);
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('corrupt data file is isolated, not destroyed', () => {
  const dir = tmpDir('corrupt');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'openbuddy.json'), '{ not json', 'utf8');
    const store = new Store({ dataDir: dir });
    assert.equal(store.state.version, SCHEMA_VERSION);
    assert.equal(store.readOnly, false, 'starting clean still allows writing');
    const salvaged = fs.readdirSync(dir).filter((f) => f.includes('.corrupt-'));
    assert.equal(salvaged.length, 1, 'the corrupt file is kept aside');
    assert.equal(fs.readFileSync(path.join(dir, salvaged[0]), 'utf8'), '{ not json');
    store.close();
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('pure migration is deterministic for an already-v2 state', () => {
  const v2 = migrateStateToV2({
    version: SCHEMA_VERSION,
    settings: { defaultHarnessId: 'omp', sidebar: { groupSortMode: 'manual', sectionOrder: ['groups', 'pinned', 'recent'] } },
    projects: [
      { id: 'p1', name: 'One', path: '/tmp/one', folders: [{ path: '/tmp/one', primary: true }], sortOrder: 7, pinned: true, pinOrder: 2, createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z' },
    ],
    sessions: [
      { id: 's1', projectId: 'p1', title: 'S', harnessId: 'mock', cwd: '/tmp/one', createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z', messages: [] },
    ],
  });
  assert.equal(v2.migrated, false);
  assert.equal(v2.state.projects[0].sortOrder, 7, 'manual order is preserved');
  assert.equal(v2.state.projects[0].pinned, true);
  assert.equal(v2.state.projects[0].pinOrder, 2);
  assert.equal(v2.state.settings.sidebar.groupSortMode, 'manual');
  // `pinned` is not reorderable (docs §3.14); the other two keep their stored relative order.
  assert.deepEqual(v2.state.settings.sidebar.sectionOrder, ['pinned', 'groups', 'recent']);
  assert.equal(v2.state.sessions[0].cwd, '/tmp/one');

  // Same input twice -> identical output.
  const again = migrateStateToV2(v2.state);
  assert.deepEqual(again.state, v2.state);
});

/**
 * The kernel is bound at creation (docs §2.3), so the cross-kernel replay seed `needsContext` was
 * removed from the model. A data file written by an older build still carries the key, and the
 * migration spreads the raw session — without an explicit drop it would ride along on every read
 * and quietly resurrect a field the whole codebase no longer understands.
 */
test('a legacy needsContext key does not survive migration', () => {
  const migrated = migrateStateToV2({
    version: SCHEMA_VERSION,
    settings: { defaultHarnessId: 'mock' },
    projects: [
      { id: 'p1', name: 'One', path: '/tmp/one', folders: [{ path: '/tmp/one', primary: true }], sortOrder: 0, createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z' },
    ],
    sessions: [
      { id: 's1', projectId: 'p1', title: 'S', harnessId: 'mock', cwd: '/tmp/one', needsContext: true, createdAt: '2024-01-01T00:00:00.000Z', updatedAt: '2024-01-01T00:00:00.000Z', messages: [] },
    ],
  });

  const session = migrated.state.sessions[0];
  assert.equal(session.id, 's1');
  assert.equal('needsContext' in session, false, 'the legacy key is stripped, not passed through');
  assert.equal(session.handle, null, 'other defaults are still applied');
});
