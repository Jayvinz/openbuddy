import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { runCapture } from './harnesses/common.js';
import { HttpError } from './util.js';

/**
 * Git worktree subsystem — the "独立的隔离工作区" that a task can opt into when it is created
 * from a group (docs/PROJECT_GROUP_ALIGNMENT.md §6).
 *
 * The naming rules below are copied verbatim from WorkBuddy so a directory created here is
 * indistinguishable from one it created:
 *
 *   slug        = baseBranch minus refs/heads|remotes/, lowercased, non-alnum -> "-"
 *   dirName     = "<slug>-<8 hex>"
 *   taskBranch  = "workbuddy/<dirName>"
 *   worktreePath= <root>/<repo dir name>/<dirName>
 *
 * Every git call is best-effort for *reads* (they return `{ok:false}` instead of throwing) and
 * strict for *writes* (creation rolls back and throws, because a half-created worktree is worse
 * than none).
 */

/** Default root; mirrors WorkBuddy's 「默认工作空间存储路径」 default. */
export const DEFAULT_WORKTREE_ROOT = path.join(os.homedir(), 'WorkBuddy', 'Worktrees');

/** Hard ceiling. Reaching it disables the switch instead of silently failing at send time. */
export const DEFAULT_WORKTREE_LIMIT = 50;

/** Branch namespace reserved for task worktrees; never offered as a base branch. */
export const TASK_BRANCH_PREFIX = 'workbuddy/';

const BRANCH_REF_PREFIX = /^refs\/(heads|remotes)\//;

function sha8() {
  return crypto.randomBytes(4).toString('hex');
}

/**
 * Slugify a base branch for use in a directory name.
 * `refs/heads/Feat/Group_1` -> `feat-group-1`; anything unusable -> `worktree`.
 */
export function slugifyBranch(baseBranch) {
  return (
    String(baseBranch ?? '')
      .replace(BRANCH_REF_PREFIX, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'worktree'
  );
}

/** `<slug>-<8 hex>`; the uid is sanitized so a caller can never inject path separators. */
export function buildDirName(baseBranch, uid = sha8()) {
  const safeUid = String(uid ?? '')
    .replace(/[^0-9a-f]/gi, '')
    .slice(0, 8)
    .toLowerCase();
  const tail = safeUid || sha8();
  return `${slugifyBranch(baseBranch)}-${tail}`;
}

export function taskBranchFor(dirName) {
  return `${TASK_BRANCH_PREFIX}${dirName}`;
}

export function isTaskBranch(ref) {
  const name = String(ref ?? '').replace(BRANCH_REF_PREFIX, '');
  return name.startsWith(TASK_BRANCH_PREFIX);
}

/** Repository directory under the worktree root; Windows-illegal characters become `_`. */
export function sanitizeRepoDirName(repoCwd) {
  const base = path.basename(String(repoCwd ?? '').replace(/[\\/]+$/, ''));
  const cleaned = base.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  return cleaned || 'workspace';
}

/** Strip `refs/heads/` / `refs/remotes/` and collapse `origin/HEAD` style aliases. */
export function normalizeBranchRef(ref) {
  return String(ref ?? '').trim().replace(BRANCH_REF_PREFIX, '');
}

export function worktreePathFor({ repoCwd, baseBranch, root = DEFAULT_WORKTREE_ROOT, uid }) {
  return path.join(root, sanitizeRepoDirName(repoCwd), buildDirName(baseBranch, uid));
}

/**
 * Environment knob for slow machines (docs §6.9).
 *
 * Every timeout below was chosen for an interactive desktop. Under heavy load — a full `node
 * --test` run on 16 cores, a cold cache, a network drive — even `rev-parse` can exceed 6s, and a
 * timed-out probe is indistinguishable from "not a repo" to the user. Scaling rather than raising
 * the defaults keeps the interactive path responsive while letting CI and slow disks wait.
 */
const GIT_TIMEOUT_SCALE = (() => {
  const raw = Number.parseFloat(process.env.OPENBUDDY_GIT_TIMEOUT_SCALE ?? '');
  return Number.isFinite(raw) && raw > 0 ? raw : 1;
})();

function git(repoCwd, args, { timeoutMs = 20000 } = {}) {
  return runCapture('git', ['-C', repoCwd, ...args], { timeoutMs: Math.round(timeoutMs * GIT_TIMEOUT_SCALE) });
}

function firstLine(text) {
  return String(text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)[0] || '';
}

/** True when `cwd` is inside a git work tree. Never throws. */
export async function isGitRepo(cwd) {
  if (!cwd) return { isGit: false, repoRoot: null, error: null };
  const res = await git(cwd, ['rev-parse', '--is-inside-work-tree'], { timeoutMs: 6000 });
  if (!res.ok) {
    /**
     * A timeout is **not** evidence of "not a repository" — it means git did not answer in time
     * (busy machine, cold cache, network drive). Reporting `isGit: false` here made a real repo
     * look uninitialised, which surfaced as 「初始化 Git 仓库以启用 Worktree」 on a repo that
     * plainly was one. Distinguishing the two lets the caller say "try again" instead of
     * "initialise git", which is the advice a timeout actually warrants.
     */
    return {
      isGit: false,
      repoRoot: null,
      timedOut: Boolean(res.timedOut),
      error: res.timedOut ? 'git 响应超时' : res.error ? '未找到 git 命令' : firstLine(res.stderr) || null,
    };
  }
  if (res.stdout.trim() !== 'true') return { isGit: false, repoRoot: null, timedOut: false, error: null };
  const top = await git(cwd, ['rev-parse', '--show-toplevel'], { timeoutMs: 6000 });
  return { isGit: true, repoRoot: top.ok ? top.stdout.trim() || null : null, timedOut: false, error: null };
}

/** Branches currently checked out by *any* worktree of this repo (`refs/heads/...`). */
export async function occupiedBranches(repoCwd) {
  const res = await git(repoCwd, ['worktree', 'list', '--porcelain'], { timeoutMs: 8000 });
  if (!res.ok) return new Set();
  const occupied = new Set();
  for (const line of res.stdout.split(/\r?\n/)) {
    if (line.startsWith('branch ')) occupied.add(line.slice(7).trim());
  }
  return occupied;
}

/**
 * Parse the number of *registered linked* worktrees from `git worktree list --porcelain`.
 *
 * Copied from WorkBuddy's `parseRegisteredLinkedWorktreeCount`: count `worktree ` headers and
 * subtract one for the main working tree. Every linked worktree counts — including ones the user
 * added by hand — because the 25/50 budget is a git-level budget, not a count of OpenBuddy
 * sessions. Clamped at 0 for a malformed output.
 */
export function parseLinkedWorktreeCount(stdout) {
  let total = 0;
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) total += 1;
  }
  return Math.max(0, total - 1);
}

/**
 * Number of linked worktrees registered for the repository containing `repoCwd`.
 * Returns `null` when git fails (not a repository, timeout): callers fall back to session counts.
 */
export async function countWorktrees(repoCwd) {
  const res = await git(repoCwd, ['worktree', 'list', '--porcelain'], { timeoutMs: 8000 });
  if (!res.ok) return null;
  return parseLinkedWorktreeCount(res.stdout);
}

/**
 * Local + remote branches, filtered for use as a worktree base.
 *
 * Only `workbuddy/*` is hidden: those are task branches, and basing a worktree on one would nest
 * checkouts indefinitely. A branch that is already checked out elsewhere (including the repo's own
 * `main`) stays selectable — `git worktree add -b <task> <path> <base>` creates a *new* branch from
 * that commit and never checks the base branch out again, so it is always allowed. Hiding those
 * would remove the most common choice from the picker entirely.
 */
export async function listBranches(repoCwd, { fetch = false } = {}) {
  const check = await isGitRepo(repoCwd);
  if (!check.isGit) {
    throw new HttpError(400, '初始化 Git 仓库以启用 Worktree');
  }
  if (fetch) {
    // Best effort: being offline must not make the picker look broken.
    await git(repoCwd, ['fetch', '--all', '--prune'], { timeoutMs: 60000 });
  }

  const [refsRes, headRes, occupied] = await Promise.all([
    git(repoCwd, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], { timeoutMs: 8000 }),
    git(repoCwd, ['rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 6000 }),
    occupiedBranches(repoCwd),
  ]);
  if (!refsRes.ok) throw new HttpError(400, `无法读取分支列表：${firstLine(refsRes.stderr) || 'git 执行失败'}`);

  const currentBranch = headRes.ok ? headRes.stdout.trim() || null : null;
  const branches = [];
  for (const raw of refsRes.stdout.split(/\r?\n/)) {
    const ref = raw.trim();
    if (!ref) continue;
    if (ref.startsWith('refs/heads/')) {
      const name = ref.slice('refs/heads/'.length);
      if (isTaskBranch(name)) continue;
      branches.push({
        type: 'local',
        name,
        ref,
        current: name === currentBranch,
        // Informational only: a task worktree already sits on this branch.
        occupied: occupied.has(ref),
      });
    } else if (ref.startsWith('refs/remotes/')) {
      const name = ref.slice('refs/remotes/'.length);
      // `origin/HEAD` is a symbolic alias, not a real base branch.
      if (name.endsWith('/HEAD')) continue;
      if (isTaskBranch(name.replace(/^[^/]+\//, ''))) continue;
      branches.push({ type: 'remote', name, ref, current: false, occupied: false });
    }
  }
  // Local first (current branch on top), then remote — matches the picker's grouping.
  branches.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'local' ? -1 : 1;
    if (a.current !== b.current) return a.current ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return { branches, currentBranch };
}

function assertAbsoluteRepo(repoCwd) {
  if (!repoCwd || typeof repoCwd !== 'string' || !path.isAbsolute(repoCwd)) {
    throw new HttpError(400, '[WorktreeTask] repoCwd must be an absolute path');
  }
  let stat;
  try {
    stat = fs.statSync(repoCwd);
  } catch {
    throw new HttpError(400, `工作目录不存在：${repoCwd}`);
  }
  if (!stat.isDirectory()) throw new HttpError(400, `工作目录不是文件夹：${repoCwd}`);
}

async function branchExists(repoCwd, branchName) {
  const res = await git(repoCwd, ['rev-parse', '--verify', '--quiet', `refs/heads/${branchName}`], { timeoutMs: 6000 });
  return res.ok;
}

/**
 * Create a task worktree.
 *
 * Contract (docs §7.3): `{ repoCwd, baseBranch }` -> `{ worktreePath, taskBranch, baseBranch }`.
 * On any failure nothing is left behind: the directory is force-removed, the task branch is
 * deleted and `worktree prune` runs before the error surfaces.
 */
export async function createWorktree({ repoCwd, baseBranch, root = DEFAULT_WORKTREE_ROOT } = {}) {
  assertAbsoluteRepo(repoCwd);

  const check = await isGitRepo(repoCwd);
  if (!check.isGit) {
    // A timeout is retryable; "not a git repo" is not. Conflating them told users to run git init
    // on a repository that already was one.
    throw new HttpError(
      400,
      check.timedOut
        ? 'Git 响应超时，请稍后重试（仓库可能正忙或位于网络盘）。'
        : '初始化 Git 仓库以启用 Worktree',
    );
  }

  // A group folder may be a subdirectory of a repository. Name the worktree directory after the
  // *repository*, not the subdirectory, so two groups pointing at different folders of one repo
  // share a parent instead of scattering checkouts (docs §6.2 「仓库目录名」).
  const repoRoot = check.repoRoot || repoCwd;

  const { currentBranch } = await listBranches(repoRoot);
  const requested = normalizeBranchRef(baseBranch) || currentBranch;
  if (!requested) throw new HttpError(400, '无法准备 Worktree，请重新选择分支，或关闭 Worktree 后重试。');
  if (isTaskBranch(requested)) {
    throw new HttpError(400, '无法准备 Worktree，请重新选择分支，或关闭 Worktree 后重试。');
  }

  // The chosen base must still be resolvable; a deleted branch would fail at `worktree add`.
  // A branch that is already checked out is fine: `-b <taskBranch>` creates a new branch, so the
  // base commit is never checked out twice. Only `workbuddy/*` bases are refused (see below).
  const verify = await git(repoRoot, ['rev-parse', '--verify', '--quiet', `${requested}^{commit}`], { timeoutMs: 6000 });
  if (!verify.ok) {
    throw new HttpError(400, '无法准备 Worktree，请重新选择分支，或关闭 Worktree 后重试。');
  }

  const repoDir = path.join(root, sanitizeRepoDirName(repoRoot));
  let dirName = '';
  let worktreePath = '';
  for (let attempt = 0; attempt < 5; attempt += 1) {
    dirName = buildDirName(requested);
    worktreePath = path.join(repoDir, dirName);
    if (!fs.existsSync(worktreePath) && !(await branchExists(repoRoot, taskBranchFor(dirName)))) break;
    dirName = '';
  }
  if (!dirName) throw new HttpError(409, '目标 Worktree 目录已存在，请重试。');

  const taskBranch = taskBranchFor(dirName);

  try {
    fs.mkdirSync(repoDir, { recursive: true });
  } catch (error) {
    throw new HttpError(400, `无法创建工作区目录：${error.message}`);
  }

  // `git worktree add` must run inside the repository; a subdirectory works, but the branch name
  // and the shared parent directory are both anchored on the repo root.
  const add = await git(repoRoot, ['worktree', 'add', '-b', taskBranch, worktreePath, requested], {
    timeoutMs: 300000,
  });
  if (!add.ok) {
    const detail = firstLine(add.stderr) || (add.timedOut ? '创建超时' : 'git worktree add 失败');
    await rollback({ repoCwd: repoRoot, worktreePath, taskBranch });
    throw new HttpError(400, `Worktree 创建失败：${detail}`);
  }

  let resolved = worktreePath;
  try {
    resolved = fs.realpathSync.native(worktreePath);
  } catch {
    /* keep the computed path */
  }
  return { worktreePath: resolved, taskBranch, baseBranch: requested };
}

async function rollback({ repoCwd, worktreePath, taskBranch }) {
  try {
    await git(repoCwd, ['worktree', 'remove', '--force', worktreePath], { timeoutMs: 60000 });
  } catch {
    /* the directory may not exist yet */
  }
  try {
    if (taskBranch) await git(repoCwd, ['branch', '-D', taskBranch], { timeoutMs: 20000 });
  } catch {
    /* branch may not have been created */
  }
  removeDirectory(worktreePath);
  try {
    await git(repoCwd, ['worktree', 'prune'], { timeoutMs: 20000 });
  } catch {
    /* ignore */
  }
}

function removeDirectory(target) {
  if (!target) return;
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    /* a locked file on Windows is reported through the API, not thrown here */
  }
}

/** `git status` + numstat for the delete-confirmation warning (docs §6.6). */
export async function worktreeStatus(worktreePath) {
  const base = {
    isRepo: false,
    hasUncommittedChanges: false,
    stagedAdditions: 0,
    stagedDeletions: 0,
    unstagedAdditions: 0,
    unstagedDeletions: 0,
  };
  if (!worktreePath) return base;
  try {
    if (!fs.statSync(worktreePath).isDirectory()) return base;
  } catch {
    return base;
  }
  const check = await isGitRepo(worktreePath);
  if (!check.isGit) return base;

  const [statusRes, stagedRes, unstagedRes] = await Promise.all([
    git(worktreePath, ['-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-uall'], { timeoutMs: 8000 }),
    git(worktreePath, ['-c', 'core.quotepath=false', 'diff', '--cached', '--numstat'], { timeoutMs: 8000 }),
    git(worktreePath, ['-c', 'core.quotepath=false', 'diff', '--numstat'], { timeoutMs: 8000 }),
  ]);
  const dirty = statusRes.ok ? statusRes.stdout.trim().length > 0 : false;
  const staged = sumNumstat(stagedRes.ok ? stagedRes.stdout : '');
  const unstaged = sumNumstat(unstagedRes.ok ? unstagedRes.stdout : '');
  return {
    isRepo: true,
    hasUncommittedChanges: dirty,
    stagedAdditions: staged.additions,
    stagedDeletions: staged.deletions,
    unstagedAdditions: unstaged.additions,
    unstagedDeletions: unstaged.deletions,
  };
}

function sumNumstat(stdout) {
  let additions = 0;
  let deletions = 0;
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [add, del] = line.split('\t');
    if (add === '-') continue; // binary file
    additions += Number(add) || 0;
    deletions += Number(del) || 0;
  }
  return { additions, deletions };
}

/**
 * Remove a task worktree and its branch.
 *
 * The session record is deleted *before* this runs (docs §6.6 step 3), so a failure here leaves
 * files behind on purpose — the caller reports it as a toast instead of resurrecting the task.
 */
export async function deleteWorktree({ repoCwd, worktreePath, taskBranch } = {}) {
  if (!repoCwd || !path.isAbsolute(String(repoCwd))) {
    throw new HttpError(400, '[WorktreeTask] repoCwd must be an absolute path');
  }
  const errors = [];

  if (worktreePath) {
    const remove = await git(repoCwd, ['worktree', 'remove', '--force', worktreePath], { timeoutMs: 120000 });
    if (!remove.ok && !/not a working tree|is not a working tree/i.test(remove.stderr || '')) {
      const detail = firstLine(remove.stderr);
      if (detail) errors.push(detail);
    }
    removeDirectory(worktreePath);
  }
  try {
    await git(repoCwd, ['worktree', 'prune'], { timeoutMs: 20000 });
  } catch {
    /* ignore */
  }
  if (taskBranch) {
    const del = await git(repoCwd, ['branch', '-D', taskBranch], { timeoutMs: 20000 });
    if (!del.ok && !/not found/i.test(del.stderr || '')) {
      const detail = firstLine(del.stderr);
      if (detail) errors.push(detail);
    }
  }

  if (errors.length > 0) {
    throw new HttpError(500, errors[0]);
  }
  return { ok: true, worktreePath: worktreePath || null, taskBranch: taskBranch || null };
}
