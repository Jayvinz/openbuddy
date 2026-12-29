import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TASK_BRANCH_PREFIX,
  WORKTREE_CLEANUP_FAILED_TOAST,
  WORKTREE_CLEANUP_HINT,
  WORKTREE_DISABLED_LIMIT,
  WORKTREE_DISABLED_NOT_GIT,
  WORKTREE_FALLBACK_TOAST,
  WORKTREE_SWITCH_HINT,
  deleteDialogCopy,
  displayBranchName,
  filterBranches,
  groupBranches,
  isTaskBranch,
  isWorktreeTask,
  shouldWarnWorktreeCount,
  worktreeBlockReason,
  worktreeChipLabel,
  worktreeCountWarning,
  worktreeDirtyDetail,
  worktreeDirtyWarning,
} from '../web/src/worktree-rules.ts';

const branch = (name, type = 'local', extra = {}) => ({
  type,
  name,
  ref: type === 'local' ? `refs/heads/${name}` : `refs/remotes/${name}`,
  current: false,
  occupied: false,
  ...extra,
});

const task = (overrides = {}) => ({
  id: 'ses_1',
  projectId: 'prj_1',
  title: '任务',
  harnessId: 'mock',
  model: null,
  needsContext: false,
  cwd: 'D:/repo',
  worktree: null,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  messages: [],
  ...overrides,
});

const worktreeInfo = {
  sourceCwd: 'D:/repo',
  worktreePath: 'C:/Users/x/WorkBuddy/Worktrees/repo/main-05fbc2c2',
  taskBranch: 'workbuddy/main-05fbc2c2',
  baseBranch: 'main',
};

/* ---------- branch list ---------- */

test('workbuddy/* branches are never offered as a base branch', () => {
  assert.equal(isTaskBranch('workbuddy/main-05fbc2c2'), true);
  assert.equal(isTaskBranch('refs/heads/workbuddy/main-05fbc2c2'), true);
  assert.equal(isTaskBranch('workbuddyx/main'), false);
  assert.equal(TASK_BRANCH_PREFIX, 'workbuddy/');

  const list = filterBranches([branch('main'), branch('workbuddy/main-deadbeef'), branch('feat/x')]);
  assert.deepEqual(list.map((b) => b.name), ['main', 'feat/x']);
});

test('origin/HEAD is not a selectable branch', () => {
  const list = filterBranches([branch('origin/HEAD', 'remote'), branch('origin/main', 'remote')]);
  assert.deepEqual(list.map((b) => b.name), ['origin/main']);
});

test('branch search filters both groups case-insensitively', () => {
  const all = [branch('main'), branch('feat/Group-Alignment'), branch('origin/dev', 'remote')];
  assert.deepEqual(filterBranches(all, 'GROUP').map((b) => b.name), ['feat/Group-Alignment']);
  assert.deepEqual(filterBranches(all, 'dev').map((b) => b.name), ['origin/dev']);
  assert.deepEqual(filterBranches(all, '  ').map((b) => b.name), ['main', 'feat/Group-Alignment', 'origin/dev']);
  assert.deepEqual(filterBranches(all, 'zzz'), []);
});

test('groupBranches splits local and remote without reordering', () => {
  const { local, remote } = groupBranches([
    branch('main'),
    branch('origin/main', 'remote'),
    branch('feat/a'),
    branch('origin/dev', 'remote'),
  ]);
  assert.deepEqual(local.map((b) => b.name), ['main', 'feat/a']);
  assert.deepEqual(remote.map((b) => b.name), ['origin/main', 'origin/dev']);
});

test('displayBranchName strips refs prefixes for display and submission', () => {
  assert.equal(displayBranchName('refs/heads/main'), 'main');
  assert.equal(displayBranchName('refs/remotes/origin/main'), 'origin/main');
  assert.equal(displayBranchName('main'), 'main');
});

/* ---------- switch availability ---------- */

test('a non-git folder blocks the switch even when the limit is also reached', () => {
  assert.equal(worktreeBlockReason({ isGit: false, count: 0, limit: 50 }), WORKTREE_DISABLED_NOT_GIT);
  // The permanent condition wins: fixing git is the actionable step.
  assert.equal(worktreeBlockReason({ isGit: false, count: 99, limit: 50 }), WORKTREE_DISABLED_NOT_GIT);
});

test('reaching the hard limit blocks the switch', () => {
  assert.equal(worktreeBlockReason({ isGit: true, count: 49, limit: 50 }), null);
  assert.equal(worktreeBlockReason({ isGit: true, count: 50, limit: 50 }), WORKTREE_DISABLED_LIMIT);
});

test('chip label follows the selected base branch', () => {
  assert.equal(worktreeChipLabel('main', true), 'main');
  assert.equal(worktreeChipLabel('refs/heads/feat/x', true), 'feat/x');
  assert.equal(worktreeChipLabel(null, true), '跟随当前分支');
  assert.equal(worktreeChipLabel('main', false), 'Worktree');
});

/* ---------- delete confirmation ---------- */

test('a normal task keeps the short copy and offers no cleanup checkbox', () => {
  const copy = deleteDialogCopy(task());
  assert.equal(copy.title, '删除任务？');
  assert.equal(copy.description, '删除后，该任务及其全部消息记录将被移除。');
  assert.equal(copy.confirmLabel, '确认删除');
  assert.equal(copy.cleanupLabel, null);
});

test('a worktree task uses the long copy with an unchecked cleanup checkbox', () => {
  const copy = deleteDialogCopy(task({ worktree: worktreeInfo }));
  assert.equal(copy.title, '确认删除任务？');
  assert.equal(copy.description, '确认删除后，该任务将从列表中彻底移除，并清理关联的任务详情与执行记录。');
  assert.equal(copy.confirmLabel, '确认');
  assert.equal(copy.cleanupLabel, '同时删除 Worktree 分支和文件');
  // Defaulting this to true would delete user code on a mis-click.
  assert.equal(copy.cleanupDefault, false);
});

test('isWorktreeTask needs a worktree path, not just a stale record', () => {
  assert.equal(isWorktreeTask(task()), false);
  assert.equal(isWorktreeTask(null), false);
  assert.equal(isWorktreeTask(task({ worktree: worktreeInfo })), true);
  assert.equal(isWorktreeTask(task({ worktree: { ...worktreeInfo, worktreePath: '' } })), false);
});

test('the dirty warning only appears with uncommitted changes', () => {
  const clean = {
    isRepo: true,
    hasUncommittedChanges: false,
    stagedAdditions: 0,
    stagedDeletions: 0,
    unstagedAdditions: 0,
    unstagedDeletions: 0,
  };
  assert.equal(worktreeDirtyWarning(clean), null);
  assert.equal(worktreeDirtyDetail(clean), null);
  assert.equal(worktreeDirtyWarning(null), null);

  const dirty = { ...clean, hasUncommittedChanges: true, stagedAdditions: 3, stagedDeletions: 1, unstagedAdditions: 12, unstagedDeletions: 4 };
  assert.equal(worktreeDirtyWarning(dirty), '删除 Worktree 会丢失未提交改动');
  assert.equal(
    worktreeDirtyDetail(dirty),
    'Uncommitted +3 -1，Unstaged +12 -4，可取消删除后回到对话中处理。',
  );
});

test('toast and hint copy matches WorkBuddy', () => {
  assert.equal(WORKTREE_FALLBACK_TOAST, 'Worktree 创建失败，已回退为普通任务。');
  assert.equal(WORKTREE_CLEANUP_FAILED_TOAST, '任务已删除，Worktree 分支和文件删除失败');
  assert.equal(
    WORKTREE_SWITCH_HINT,
    '启用后，OpenBuddy 会基于所选分支为任务创建独立工作区，避免直接修改原工作目录中的文件。',
  );
});

/* ---------- count soft reminder (docs §6.5) ---------- */

test('count warning copy matches WorkBuddy and shows the hard limit as denominator', () => {
  assert.equal(WORKTREE_CLEANUP_HINT, 25);
  assert.equal(
    worktreeCountWarning(26, 50),
    'Worktree 任务工作区即将达到上限（26/50），可清理闲置任务，释放空间后再新建。',
  );
});

test('soft reminder fires only in a git repo, with the switch on and a branch, at >= 25 and < 50', () => {
  const base = {
    isGit: true,
    count: 25,
    enabled: true,
    baseBranch: null,
    currentBranch: 'main',
    limit: 50,
    alreadyWarned: false,
  };
  assert.equal(shouldWarnWorktreeCount(base), true);
  // Follow-the-current-branch (baseBranch null) still has a resolved branch.
  assert.equal(shouldWarnWorktreeCount({ ...base, count: 49 }), true);
  // Selecting an explicit base branch counts as a resolved branch too.
  assert.equal(shouldWarnWorktreeCount({ ...base, baseBranch: 'dev', currentBranch: null }), true);

  assert.equal(shouldWarnWorktreeCount({ ...base, count: 24 }), false, 'below the 25 threshold');
  assert.equal(shouldWarnWorktreeCount({ ...base, count: 50 }), false, 'hard limit takes over at 50');
  assert.equal(
    shouldWarnWorktreeCount({ ...base, baseBranch: null, currentBranch: null }),
    false,
    'no branch resolved (empty repo)',
  );
  assert.equal(shouldWarnWorktreeCount({ ...base, enabled: false }), false, 'switch is off');
  assert.equal(shouldWarnWorktreeCount({ ...base, isGit: false }), false, 'not a git repo');
  assert.equal(shouldWarnWorktreeCount({ ...base, count: null }), false, 'count unknown');
  assert.equal(shouldWarnWorktreeCount({ ...base, count: Number.NaN }), false, 'count NaN');
  assert.equal(shouldWarnWorktreeCount({ ...base, alreadyWarned: true }), false, 'already warned this repo');
});
