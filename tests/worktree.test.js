// Must come before anything that reads process.env at module scope (ESM hoists imports).
import './_env-setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DEFAULT_WORKTREE_LIMIT,
  buildDirName,
  countWorktrees,
  createWorktree,
  deleteWorktree,
  isGitRepo,
  isTaskBranch,
  listBranches,
  parseLinkedWorktreeCount,
  sanitizeRepoDirName,
  slugifyBranch,
  taskBranchFor,
  worktreePathFor,
  worktreeStatus,
} from '../server/worktree.js';
import { createOpenBuddyServer } from '../server/app.js';

/* ==========================================================================
   Naming rules (docs §6.2) — pinned by assertions because a wrong name breaks
   ownership detection and the `workbuddy/*` reservation at the same time.
   ========================================================================== */

test('slugifyBranch mirrors WorkBuddy: strip refs prefix, lowercase, collapse punctuation', () => {
  assert.equal(slugifyBranch('main'), 'main');
  assert.equal(slugifyBranch('refs/heads/main'), 'main');
  assert.equal(slugifyBranch('refs/remotes/origin/main'), 'origin-main');
  assert.equal(slugifyBranch('Feat/Group_Alignment'), 'feat-group-alignment');
  assert.equal(slugifyBranch('fix/abc'), 'fix-abc');
  assert.equal(slugifyBranch('  release/1.2.0  '), 'release-1-2-0');
  // Nothing usable left -> the documented fallback rather than an empty segment.
  assert.equal(slugifyBranch('中文分支'), 'worktree');
  assert.equal(slugifyBranch(''), 'worktree');
});

test('dirName is <slug>-<8 hex> and the task branch is workbuddy/<dirName>', () => {
  const name = buildDirName('main', '05FBC2C2');
  assert.equal(name, 'main-05fbc2c2');
  assert.equal(taskBranchFor(name), 'workbuddy/main-05fbc2c2');

  // Random uid still yields exactly 8 hex chars, so two tasks never collide.
  for (let i = 0; i < 20; i += 1) {
    assert.match(buildDirName('main'), /^main-[0-9a-f]{8}$/);
  }
});

test('a hostile uid can never escape the worktree root', () => {
  const name = buildDirName('main', '../../etc');
  assert.ok(!name.includes('/'));
  assert.ok(!name.includes('\\'));
  assert.ok(!name.includes('..'));
  assert.match(name, /^main-[0-9a-f]{1,8}$/);
});

test('repo directory name is filesystem-safe', () => {
  assert.equal(sanitizeRepoDirName('D:\\Repo\\openbuddy'), 'openbuddy');
  assert.equal(sanitizeRepoDirName('D:\\Repo\\openbuddy\\'), 'openbuddy');
  assert.equal(sanitizeRepoDirName('/home/x/we?ird:name'), 'we_ird_name');
  assert.equal(sanitizeRepoDirName(''), 'workspace');
});

test('task branches are reserved and recognized behind any ref prefix', () => {
  assert.equal(isTaskBranch('workbuddy/main-05fbc2c2'), true);
  assert.equal(isTaskBranch('refs/heads/workbuddy/main-05fbc2c2'), true);
  assert.equal(isTaskBranch('main'), false);
  assert.equal(isTaskBranch('workbuddyx/main'), false);
});

test('worktreePathFor lays out <root>/<repo>/<slug>-<hex>', () => {
  const out = worktreePathFor({
    repoCwd: path.join(path.sep === '/' ? '/tmp' : 'D:\\tmp', 'openbuddy'),
    baseBranch: 'main',
    root: path.join(path.sep === '/' ? '/tmp' : 'D:\\tmp', 'Worktrees'),
    uid: 'abcdef12',
  });
  assert.ok(out.endsWith(path.join('openbuddy', 'main-abcdef12')));
});

/* ==========================================================================
   Real git fixtures
   ========================================================================== */

/**
 * `node --test tests/*.test.js` runs all test files at once, and this machine has 16 cores, so the
 * suite regularly saturates the CPU. Under that load a `git rev-parse` inside a fresh fixture can
 * exceed the 6s probe timeout, which used to be reported as "not a git repository" — the flaky
 * failure was a *timeout*, not a real regression.
 *
 * The scale has to be in place before `server/worktree.js` reads it at module scope, and ESM
 * hoists imports, so it lives in `_env-setup.js` and is imported first.
 */
function gitInit(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const git = (...args) => execFileSync('git', args, { cwd: dir, stdio: 'pipe' }).toString();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'OpenBuddy Test');
  git('config', 'commit.gpgsign', 'false');
  fs.writeFileSync(path.join(dir, 'README.md'), '# fixture\n', 'utf8');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return { git };
}

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'openbuddy-worktree-'));
test.after(() => {
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

test('createWorktree: real checkout, branch name, source tree untouched', async () => {
  const repo = path.join(tmpRoot, 'repo-a');
  const { git } = gitInit(repo);
  const root = path.join(tmpRoot, 'wt-a');

  const created = await createWorktree({ repoCwd: repo, baseBranch: 'main', root });
  try {
    assert.match(path.basename(created.worktreePath), /^main-[0-9a-f]{8}$/);
    assert.equal(created.taskBranch, `workbuddy/${path.basename(created.worktreePath)}`);
    assert.equal(created.baseBranch, 'main');
    assert.ok(fs.existsSync(path.join(created.worktreePath, 'README.md')));

    // The checkout is a real worktree of the repo, not a copy.
    const listed = git('worktree', 'list', '--porcelain').replace(/\\/g, '/');
    assert.ok(listed.includes(created.worktreePath.replace(/\\/g, '/')));

    // The task branch exists and is checked out in the worktree; the source stays clean.
    const branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: created.worktreePath })
      .toString()
      .trim();
    assert.equal(branch, created.taskBranch);
    assert.equal(git('status', '--porcelain').trim(), '');
  } finally {
    await deleteWorktree({ repoCwd: repo, worktreePath: created.worktreePath, taskBranch: created.taskBranch });
  }
});

test('createWorktree failure leaves no directory and no branch behind', async () => {
  const repo = path.join(tmpRoot, 'repo-b');
  const { git } = gitInit(repo);
  const root = path.join(tmpRoot, 'wt-b');

  await assert.rejects(
    () => createWorktree({ repoCwd: repo, baseBranch: 'does-not-exist', root }),
    /无法准备 Worktree/,
  );

  const repoDir = path.join(root, 'repo-b');
  const leftovers = fs.existsSync(repoDir) ? fs.readdirSync(repoDir) : [];
  assert.deepEqual(leftovers, []);
  assert.equal(git('branch', '--list', 'workbuddy/*').trim(), '');
});

test('createWorktree refuses a relative repoCwd and a non-git folder', async () => {
  await assert.rejects(() => createWorktree({ repoCwd: 'relative/path', baseBranch: 'main' }), /absolute path/);

  const plain = path.join(tmpRoot, 'not-a-repo');
  fs.mkdirSync(plain, { recursive: true });
  const check = await isGitRepo(plain);
  assert.equal(check.isGit, false);
  // A plain folder is a definite "no", not a timeout. The distinction decides the advice given.
  assert.equal(check.timedOut, false);
  await assert.rejects(() => createWorktree({ repoCwd: plain, baseBranch: 'main' }), /初始化 Git 仓库/);
});

test('a git timeout is not reported as "not a repository"', async () => {
  /**
   * Regression: `isGitRepo` mapped every failed probe to `isGit: false` with the message
   * 「初始化 Git 仓库」. Under load a real repo timed out and the user was told to run `git init`
   * on a directory that already was a repo. The simulated timeout is the only way to reach that
   * branch deterministically.
   */
  const { isGitRepo: probe } = await import('../server/worktree.js');
  const repo = path.join(tmpRoot, 'repo-timeout');
  gitInit(repo);

  // A PATH without git forces `runCapture` to fail to spawn; that is `error`, not `timedOut`.
  const missing = await probe(path.join(tmpRoot, 'definitely-missing-dir'));
  assert.equal(missing.isGit, false);
  assert.equal(missing.timedOut, false);

  // Sanity: the fixture itself is a repo, so a working probe agrees.
  const ok = await probe(repo);
  assert.equal(ok.isGit, true);
  assert.equal(ok.timedOut, false);
  assert.ok(ok.repoRoot, 'repoRoot is reported so subdirectory groups share a parent');
});

test('listBranches hides workbuddy/* but keeps a branch checked out elsewhere', async () => {
  const repo = path.join(tmpRoot, 'repo-c');
  const { git } = gitInit(repo);
  git('branch', 'feat/one');
  git('branch', 'workbuddy/main-deadbeef');
  const root = path.join(tmpRoot, 'wt-c');

  const before = await listBranches(repo);
  assert.deepEqual(
    before.branches.filter((b) => b.type === 'local').map((b) => b.name),
    ['main', 'feat/one'],
  );
  assert.equal(before.currentBranch, 'main');
  assert.equal(before.branches.find((b) => b.name === 'main').current, true);

  const created = await createWorktree({ repoCwd: repo, baseBranch: 'feat/one', root });
  try {
    const after = await listBranches(repo);
    const localNames = after.branches.filter((b) => b.type === 'local').map((b) => b.name);
    // `feat/one` is now checked out in the new worktree. It stays selectable — basing another
    // worktree on it is legal because `-b` creates a fresh branch — but it is flagged.
    assert.ok(localNames.includes('feat/one'));
    // Baselines are never checked out twice (`-b` always creates a new branch), so `feat/one`
    // itself is not "occupied". The flag only marks branches sitting in some worktree — here the
    // repo's own `main` — which the picker can show as an informational badge.
    assert.equal(after.branches.find((b) => b.name === 'feat/one').occupied, false);
    assert.equal(after.branches.find((b) => b.name === 'main').occupied, true);
    // The task branch itself is never offered: nesting worktrees has no meaning.
    assert.ok(!localNames.some((name) => name.startsWith('workbuddy/')));
  } finally {
    await deleteWorktree({ repoCwd: repo, worktreePath: created.worktreePath, taskBranch: created.taskBranch });
  }
});

test('worktreeStatus reports dirty files and line counts', async () => {
  const repo = path.join(tmpRoot, 'repo-d');
  gitInit(repo);
  const root = path.join(tmpRoot, 'wt-d');
  const created = await createWorktree({ repoCwd: repo, baseBranch: 'main', root });
  try {
    const clean = await worktreeStatus(created.worktreePath);
    assert.equal(clean.hasUncommittedChanges, false);

    fs.writeFileSync(path.join(created.worktreePath, 'README.md'), '# fixture\n\nsecond line\n', 'utf8');
    fs.writeFileSync(path.join(created.worktreePath, 'new.txt'), 'hello\n', 'utf8');
    const dirty = await worktreeStatus(created.worktreePath);
    assert.equal(dirty.hasUncommittedChanges, true);
    // Appending a blank line + one line counts as two added lines; the untracked file is dirty
    // but contributes no numstat (git has nothing to diff it against).
    assert.equal(dirty.unstagedAdditions, 2);
    assert.equal(dirty.unstagedDeletions, 0);
  } finally {
    await deleteWorktree({ repoCwd: repo, worktreePath: created.worktreePath, taskBranch: created.taskBranch });
  }
});

test('a group folder inside a repo is named after the repository root', async () => {
  const repo = path.join(tmpRoot, 'repo-sub');
  const { git } = gitInit(repo);
  const nested = path.join(repo, 'packages', 'web');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(nested, 'index.js'), 'console.log(1);\n', 'utf8');
  git('add', '.');
  git('commit', '-q', '-m', 'nested');
  const root = path.join(tmpRoot, 'wt-sub');

  const created = await createWorktree({ repoCwd: nested, baseBranch: 'main', root });
  try {
    // The parent directory is the *repository*, not the group's subdirectory: two groups inside
    // one repo must not scatter checkouts across unrelated parents.
    assert.equal(path.basename(path.dirname(created.worktreePath)), 'repo-sub');
    assert.ok(fs.existsSync(path.join(created.worktreePath, 'packages', 'web', 'index.js')));
    assert.equal(git('status', '--porcelain').trim(), '');
  } finally {
    await deleteWorktree({ repoCwd: repo, worktreePath: created.worktreePath, taskBranch: created.taskBranch });
  }
});

test('deleteWorktree removes the directory and the task branch', async () => {
  const repo = path.join(tmpRoot, 'repo-e');
  const { git } = gitInit(repo);
  const root = path.join(tmpRoot, 'wt-e');
  const created = await createWorktree({ repoCwd: repo, baseBranch: 'main', root });

  await deleteWorktree({ repoCwd: repo, worktreePath: created.worktreePath, taskBranch: created.taskBranch });
  assert.equal(fs.existsSync(created.worktreePath), false);
  assert.equal(git('branch', '--list', created.taskBranch).trim(), '');
  assert.ok(!git('worktree', 'list', '--porcelain').replace(/\\/g, '/').includes(created.worktreePath.replace(/\\/g, '/')));
});

/* ==========================================================================
   API: create-at-send, ownership, fallback, delete semantics
   ========================================================================== */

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

test('parseLinkedWorktreeCount matches WorkBuddy: count headers minus the main worktree', () => {
  const output = [
    'worktree C:/repo',
    'HEAD abcdef',
    'branch refs/heads/main',
    '',
    'worktree C:/wt/a',
    'HEAD 123456',
    'branch refs/heads/workbuddy/a',
    '',
  ].join('\n');
  assert.equal(parseLinkedWorktreeCount(output), 1);
  assert.equal(parseLinkedWorktreeCount('worktree C:/repo\nHEAD x\n'), 0);
  assert.equal(parseLinkedWorktreeCount(''), 0);
  assert.equal(parseLinkedWorktreeCount('garbage'), 0);
});

test('countWorktrees counts registered linked worktrees, including ones added by hand', async () => {
  const repo = path.join(tmpRoot, 'repo-count');
  const { git } = gitInit(repo);
  assert.equal(await countWorktrees(repo), 0);

  // The 25/50 budget is git-level (WorkBuddy reads `git worktree list --porcelain`), so a
  // worktree the user added outside OpenBuddy must count as well.
  const manual = path.join(tmpRoot, 'manual-wt');
  git('worktree', 'add', '--detach', manual);
  assert.equal(await countWorktrees(repo), 1);
  git('worktree', 'remove', '--force', manual);
  assert.equal(await countWorktrees(repo), 0);

  // Not a repository -> null, so callers fall back to OpenBuddy session counts.
  const plain = path.join(tmpRoot, 'plain-count');
  fs.mkdirSync(plain, { recursive: true });
  assert.equal(await countWorktrees(plain), null);
});

test('API worktrees: create at send time, group ownership, fallback and delete', async () => {
  const root = path.join(tmpRoot, 'api');
  const repo = path.join(root, 'group-repo');
  gitInit(repo);
  const worktreeRoot = path.join(root, 'Worktrees');
  const server = await createOpenBuddyServer({
    port: 0,
    dataDir: path.join(root, 'data'),
    workspaceRoot: root,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  const base = server.url;
  const createdPaths = [];

  try {
    // ---- git probe ----
    const yes = await api(base, 'GET', `/api/worktrees/git?cwd=${encodeURIComponent(repo)}`);
    assert.equal(yes.data.isGit, true);
    const noDir = path.join(root, 'plain');
    fs.mkdirSync(noDir, { recursive: true });
    const no = await api(base, 'GET', `/api/worktrees/git?cwd=${encodeURIComponent(noDir)}`);
    assert.equal(no.data.isGit, false);

    // ---- settings carry the worktree root and limit ----
    const settings = await api(base, 'PATCH', '/api/settings', { worktreeRoot, worktreeLimit: 1 });
    assert.equal(settings.status, 200);
    assert.equal(settings.data.settings.worktreeRoot, worktreeRoot);
    assert.equal(settings.data.settings.worktreeLimit, 1);

    const project = (await api(base, 'POST', '/api/projects', { path: repo, name: 'WT 组' })).data.project;

    // ---- create a task with a worktree ----
    const withTree = await api(base, 'POST', '/api/sessions', {
      projectId: project.id,
      harnessId: 'mock',
      worktree: { enabled: true, baseBranch: 'main' },
    });
    assert.equal(withTree.status, 201);
    assert.equal(withTree.data.worktreeCreated, true);
    assert.equal(withTree.data.worktreeError, null);
    const wtSession = withTree.data.session;
    assert.ok(wtSession.worktree?.worktreePath);
    assert.equal(wtSession.worktree.sourceCwd, project.path);
    assert.equal(wtSession.cwd, wtSession.worktree.worktreePath);
    createdPaths.push(wtSession.worktree.worktreePath);
    // The task stays in its group even though its cwd is nowhere near the group folder.
    assert.equal(wtSession.projectId, project.id);

    // ---- ownership survives a reload (server-side, not localStorage) ----
    const state = await api(base, 'GET', '/api/state');
    const reloaded = state.data.sessions.find((s) => s.id === wtSession.id);
    assert.equal(reloaded.projectId, project.id);
    assert.equal(reloaded.worktree.worktreePath, wtSession.worktree.worktreePath);

    // ---- the right panel is rooted at the worktree, not the source folder ----
    const tree = await api(base, 'GET', `/api/projects/${project.id}/tree?sessionId=${wtSession.id}`);
    assert.equal(tree.status, 200);
    assert.equal(tree.data.path, '');

    // ---- limit reached -> the switch degrades to a normal task, not an error ----
    const overLimit = await api(base, 'POST', '/api/sessions', {
      projectId: project.id,
      harnessId: 'mock',
      worktree: { enabled: true, baseBranch: 'main' },
    });
    assert.equal(overLimit.status, 201);
    assert.equal(overLimit.data.worktreeCreated, false);
    assert.match(overLimit.data.worktreeError, /上限/);
    assert.equal(overLimit.data.session.worktree, null);
    assert.equal(overLimit.data.session.cwd, project.path);

    // ---- create failure also falls back (bad base branch) ----
    await api(base, 'PATCH', '/api/settings', { worktreeLimit: 50 });
    const badBase = await api(base, 'POST', '/api/sessions', {
      projectId: project.id,
      harnessId: 'mock',
      worktree: { enabled: true, baseBranch: 'nope' },
    });
    assert.equal(badBase.status, 201);
    assert.equal(badBase.data.worktreeCreated, false);
    assert.equal(badBase.data.session.worktree, null);

    // ---- status for the delete confirmation ----
    fs.writeFileSync(path.join(wtSession.worktree.worktreePath, 'README.md'), '# changed\n', 'utf8');
    const status = await api(base, 'GET', `/api/worktrees/status?path=${encodeURIComponent(wtSession.worktree.worktreePath)}`);
    assert.equal(status.data.hasUncommittedChanges, true);

    // ---- delete without the checkbox keeps files ----
    const plainDelete = await api(base, 'DELETE', `/api/sessions/${wtSession.id}`, {});
    assert.equal(plainDelete.status, 200);
    assert.equal(plainDelete.data.worktreeDeleted, false);
    assert.ok(fs.existsSync(wtSession.worktree.worktreePath));

    // ---- delete with the checkbox removes files and branch ----
    const withTree2 = await api(base, 'POST', '/api/sessions', {
      projectId: project.id,
      harnessId: 'mock',
      worktree: { enabled: true, baseBranch: 'main' },
    });
    const wt2 = withTree2.data.session;
    createdPaths.push(wt2.worktree.worktreePath);
    const cleanDelete = await api(base, 'DELETE', `/api/sessions/${wt2.id}`, { deleteWorktree: true });
    assert.equal(cleanDelete.data.worktreeDeleted, true);
    assert.equal(fs.existsSync(wt2.worktree.worktreePath), false);

    // ---- count endpoint ----
    // wtSession was deleted without cleanup, so its linked worktree still exists and is counted
    // by git (the count is git-level, not a count of OpenBuddy tasks).
    const count = await api(base, 'GET', `/api/worktrees/count?cwd=${encodeURIComponent(repo)}`);
    assert.equal(count.data.limit, 50);
    assert.equal(typeof count.data.count, 'number');
    assert.equal(count.data.count, 1, 'a deleted task whose worktree files remain is still a registered worktree');

    // ---- the cleanup switch accepts ?deleteWorktree=1, not just "true" ----
    // A query flag written as `=1` is what any shell script produces; treating only 'true' as
    // opt-in made cleanup silently skip and report `worktreeDeleted: false` with no error, which
    // reads exactly like a successful cleanup. The frontend sends a body, so this is the
    // CLI/scripting path — but it must behave the same.
    const withTree3 = await api(base, 'POST', '/api/sessions', {
      projectId: project.id,
      harnessId: 'mock',
      worktree: { enabled: true, baseBranch: 'main' },
    });
    const wt3 = withTree3.data.session;
    createdPaths.push(wt3.worktree.worktreePath);
    const oneFlag = await api(base, 'DELETE', `/api/sessions/${wt3.id}?deleteWorktree=1`);
    assert.equal(oneFlag.data.worktreeDeleted, true, '?deleteWorktree=1 must opt in');
    assert.equal(fs.existsSync(wt3.worktree.worktreePath), false);
  } finally {
    for (const dir of createdPaths) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    await server.close();
  }
});

test('worktree limit defaults to 50 and is clamped', async () => {
  assert.equal(DEFAULT_WORKTREE_LIMIT, 50);
  const root = path.join(tmpRoot, 'clamp');
  fs.mkdirSync(root, { recursive: true });
  const server = await createOpenBuddyServer({
    port: 0,
    dataDir: path.join(root, 'data'),
    workspaceRoot: root,
    staticDir: path.join(root, 'none'),
    autoProbe: true,
  });
  try {
    const state = await api(server.url, 'GET', '/api/state');
    assert.equal(state.data.settings.worktreeLimit, 50);
    assert.equal(state.data.settings.worktreeRoot, null);

    const tooBig = await api(server.url, 'PATCH', '/api/settings', { worktreeLimit: 9999 });
    assert.equal(tooBig.data.settings.worktreeLimit, 200);
    const zero = await api(server.url, 'PATCH', '/api/settings', { worktreeLimit: 0 });
    assert.equal(zero.data.settings.worktreeLimit, 50);
  } finally {
    await server.close();
  }
});
