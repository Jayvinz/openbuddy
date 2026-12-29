import type { BranchEntry, Session, WorktreeStatus } from './types.ts';

/**
 * Pure rules for the Worktree feature (docs/PROJECT_GROUP_ALIGNMENT.md §6).
 *
 * Kept out of React so the parts that are easy to get wrong — the switch's disabled reason, the
 * branch filter, and the three delete-confirmation copies — can be tested directly.
 */

/** Branch namespace reserved for task worktrees; never a valid base branch. */
export const TASK_BRANCH_PREFIX = 'workbuddy/';

/** WorkBuddy's copy, verbatim. */
export const WORKTREE_SWITCH_HINT =
  '启用后，OpenBuddy 会基于所选分支为任务创建独立工作区，避免直接修改原工作目录中的文件。';

export const WORKTREE_DISABLED_NOT_GIT = '初始化 Git 仓库以启用 Worktree';
export const WORKTREE_DISABLED_LIMIT = '已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。';
export const WORKTREE_CREATING_TITLE = '正在创建独立工作区';
export const WORKTREE_CREATING_HINT = '代码和环境一起搬，大项目稍等一下...';
export const WORKTREE_FALLBACK_TOAST = 'Worktree 创建失败，已回退为普通任务。';
export const WORKTREE_CLEANUP_FAILED_TOAST = '任务已删除，Worktree 分支和文件删除失败';

/**
 * Soft-reminder threshold (WorkBuddy's `kRe` / `WORKTREE_CLEANUP_HINT`): turning the Worktree
 * switch on at this many linked worktrees shows a one-off warning toast (docs §6.5).
 */
export const WORKTREE_CLEANUP_HINT = 25;

/**
 * Copy for the soft reminder, verbatim from WorkBuddy's `worktree.countWarning`.
 *
 * `cleanupLimit` is the **hard** limit (50), not the 25 threshold — WorkBuddy interpolates
 * `cleanupLimit: OB` with `OB = 50`, so the warning reads `（26/50）` rather than `（26/25）`.
 */
export function worktreeCountWarning(count: number, cleanupLimit: number): string {
  return `Worktree 任务工作区即将达到上限（${count}/${cleanupLimit}），可清理闲置任务，释放空间后再新建。`;
}

export interface WorktreeCountWarningInput {
  isGit: boolean;
  /** Registered linked worktrees for the repository; `null`/`undefined` while unknown. */
  count: number | null | undefined;
  enabled: boolean;
  baseBranch: string | null;
  currentBranch: string | null;
  limit: number;
  /** True when this repository has already shown the reminder since the draft opened. */
  alreadyWarned: boolean;
}

/**
 * Whether the "approaching the limit" reminder should fire now.
 *
 * Mirrors WorkBuddy's Worktree chip effect:
 *  - only in a git repository with a known numeric count;
 *  - only while the Worktree switch is on **and** a base branch is resolved (an empty repo
 *    without any branch gets no reminder);
 *  - only from the soft threshold (25) up to — but excluding — the hard limit (50): at the hard
 *    limit the switch is disabled, and WorkBuddy opens its cleanup dialog instead of the toast;
 *  - once per repository until the draft switches repositories.
 */
export function shouldWarnWorktreeCount(input: WorktreeCountWarningInput): boolean {
  if (!input.isGit || typeof input.count !== 'number' || !Number.isFinite(input.count)) return false;
  if (!input.enabled) return false;
  if (!input.baseBranch && !input.currentBranch) return false;
  if (input.count < WORKTREE_CLEANUP_HINT) return false;
  if (Number.isFinite(input.limit) && input.count >= input.limit) return false;
  return !input.alreadyWarned;
}

export function isTaskBranch(ref: string): boolean {
  const name = String(ref ?? '').replace(/^refs\/(heads|remotes)\//, '');
  return name.startsWith(TASK_BRANCH_PREFIX);
}

/** Strip `refs/heads/` / `refs/remotes/` so a branch can be shown and submitted as-is. */
export function displayBranchName(ref: string): string {
  return String(ref ?? '').replace(/^refs\/(heads|remotes)\//, '');
}

/**
 * Filter the branch list for the picker: `workbuddy/*` is hidden (nesting task branches has no
 * meaning), `origin/HEAD` is dropped, and a query filters both groups case-insensitively.
 */
export function filterBranches(branches: BranchEntry[], query = ''): BranchEntry[] {
  const needle = query.trim().toLowerCase();
  return branches.filter((branch) => {
    if (isTaskBranch(branch.name) || branch.name.endsWith('/HEAD')) return false;
    if (!needle) return true;
    return branch.name.toLowerCase().includes(needle);
  });
}

/** Split a filtered list for the two titled groups; empty groups are omitted by the caller. */
export function groupBranches(branches: BranchEntry[]): { local: BranchEntry[]; remote: BranchEntry[] } {
  return {
    local: branches.filter((branch) => branch.type === 'local'),
    remote: branches.filter((branch) => branch.type === 'remote'),
  };
}

/**
 * Why the switch cannot be turned on, or `null` when it can.
 *
 * Order matters: a non-git folder is a permanent condition and must win over a temporary limit,
 * otherwise the hint would point at the wrong fix.
 */
export function worktreeBlockReason({
  isGit,
  count,
  limit,
}: {
  isGit: boolean;
  count: number;
  limit: number;
}): string | null {
  if (!isGit) return WORKTREE_DISABLED_NOT_GIT;
  if (Number.isFinite(limit) && count >= limit) return WORKTREE_DISABLED_LIMIT;
  return null;
}

/** The label shown on the composer chip: the base branch, or 「跟随当前分支」. */
export function worktreeChipLabel(baseBranch: string | null, enabled: boolean): string {
  if (!enabled) return 'Worktree';
  const name = displayBranchName(baseBranch || '');
  return name || '跟随当前分支';
}

export function isWorktreeTask(session: Session | null | undefined): boolean {
  return Boolean(session?.worktree?.worktreePath);
}

/* ==========================================================================
   Delete confirmation (docs §6.6) — the normal-task copy must never be reused
   for a worktree task, or the user thinks they are only removing a record.
   ========================================================================== */

export interface DeleteDialogCopy {
  title: string;
  description: string;
  confirmLabel: string;
  /** The extra checkbox row; `null` for normal tasks. */
  cleanupLabel: string | null;
  cleanupDefault: boolean;
}

export function deleteDialogCopy(session: Session): DeleteDialogCopy {
  if (!isWorktreeTask(session)) {
    return {
      title: '删除任务？',
      description: '删除后，该任务及其全部消息记录将被移除。',
      confirmLabel: '确认删除',
      cleanupLabel: null,
      cleanupDefault: false,
    };
  }
  return {
    title: '确认删除任务？',
    description: '确认删除后，该任务将从列表中彻底移除，并清理关联的任务详情与执行记录。',
    confirmLabel: '确认',
    cleanupLabel: '同时删除 Worktree 分支和文件',
    // Never pre-checked: the default must not destroy uncommitted code.
    cleanupDefault: false,
  };
}

/** Red warning shown when cleanup is checked and the worktree is dirty. */
export function worktreeDirtyWarning(status: WorktreeStatus | null): string | null {
  if (!status || !status.hasUncommittedChanges) return null;
  return '删除 Worktree 会丢失未提交改动';
}

export function worktreeDirtyDetail(status: WorktreeStatus | null): string | null {
  if (!status || !status.hasUncommittedChanges) return null;
  return `Uncommitted +${status.stagedAdditions} -${status.stagedDeletions}，Unstaged +${status.unstagedAdditions} -${status.unstagedDeletions}，可取消删除后回到对话中处理。`;
}

/**
 * Where the right panel should be rooted for this task: the worktree checkout when there is one,
 * otherwise the group's primary folder (resolved server-side).
 */
export function panelRootQuery(session: Session | null | undefined): string {
  return isWorktreeTask(session) ? `?sessionId=${encodeURIComponent(session!.id)}` : '';
}
