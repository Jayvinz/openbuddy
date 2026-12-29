import type { Session, SessionStatus } from './types.ts';

/**
 * Status aggregate flags on group headers (docs §3.12).
 *
 * Ported line by line from WorkBuddy's `computeSectionTaskFlags` / `FlagAccumulator` /
 * `pickHighestFlag` / `resolveSectionStatusDisplay` / `SectionStatusFlagInner`.
 *
 * Three things there are counter-intuitive enough that guessing gets them wrong — all three were
 * read out of the bundle rather than inferred:
 *
 * 1. Priority is a fixed array `['pending', 'failed', 'unread', 'working']`, **not** "most severe
 *    wins". A group holding one failed and one pending task shows 「待确认」.
 * 2. Working tasks are collected in a **parallel bucket** (`addWorking`), so a group can report
 *    `flag: 'failed'` and `hasWorking: true` at the same time.
 * 3. `resolveSectionStatusDisplay(flags, unifiedBadgeEnabled, hasDot)` — the second argument is a
 *    *feature flag*, not the expanded state. The "don't draw while expanded" rule lives in the
 *    caller (`Hr`: `if (!collapsed) return`), which is why it is a separate function here.
 */

export type FlagKind = 'pending' | 'failed' | 'unread' | 'working';

/**
 * Exact order from WorkBuddy's `$Q`. Position decides which flag wins, so do not reorder.
 *
 * `pending` first is deliberate: an approval request blocks the user, while a failed run can be
 * re-read later.
 */
export const FLAG_PRIORITY: readonly FlagKind[] = ['pending', 'failed', 'unread', 'working'];

/** `OQ` in the bundle: statuses that count as "running". */
const WORKING_STATUSES: ReadonlySet<string> = new Set(['working', 'planning', 'running']);

/** `AQ`: the pending flag only fires for this status. */
const PENDING_STATUSES: ReadonlySet<string> = new Set(['pending']);

/** `AZe`: failed-family statuses. */
const FAILED_STATUSES: ReadonlySet<string> = new Set(['error', 'failed', 'terminated']);

export function isWorkingFlag(status?: string | null): boolean {
  return status ? WORKING_STATUSES.has(status.toLowerCase()) : false;
}

export function isPendingFlag(status?: string | null): boolean {
  return status ? PENDING_STATUSES.has(status.toLowerCase()) : false;
}

export function isFailedFlag(status?: string | null): boolean {
  return status ? FAILED_STATUSES.has(status.toLowerCase()) : false;
}

/** Tooltip copy, verbatim from `conversation.sectionFlag.tooltip.*`. */
export const FLAG_TOOLTIPS: Record<FlagKind, string> = {
  pending: '有任务待确认，点击打开',
  failed: '有任务失败，点击打开',
  unread: '有任务未读，点击打开',
  working: '有任务进行中，点击打开',
};

/** `taskStatus.pending.tag` — the pill text on a pending flag. */
export const PENDING_FLAG_LABEL = '待确认';

/**
 * Cap on remembered "failure already looked at" ids, mirroring WorkBuddy's `ME = 500` in
 * `useFailedSeenIds`. The server enforces the same number; keeping a copy here lets the client
 * trim optimistically instead of waiting for a round trip to discover the limit.
 */
export const MAX_FAILED_SEEN_IDS = 500;

/**
 * The same word, two different meanings — the sharpest semantic gap in this port.
 *
 * WorkBuddy's `pending` is **"the agent is blocked, waiting for your approval"**. That is why it
 * sits first in the priority array: nothing else in the sidebar matters while a run is stalled on
 * you.
 *
 * OpenBuddy's `pending` is **"created, never run"** — the initial value on every new session
 * (`store.js` writes it, and nothing but a run moves it off). Passing it through unchanged would
 * make every freshly created task light up its group with 「待确认」, which is both wrong and the
 * loudest possible false positive: a brand-new task is asking for nothing.
 *
 * OpenBuddy also has no approval flow at all (a search for 待确认 / awaiting / approval in
 * `web/src` and `server` comes back empty), so the `pending` flag simply cannot fire. Rather than
 * delete the branch — which would make the port look wrong to anyone reading WorkBuddy's code —
 * the status is mapped to "no flag" here, in one place, with the reason written down.
 */
export function adaptFlagStatus(status?: string | null): string | null {
  if (!status) return null;
  const value = status.toLowerCase();
  // Created-but-never-run is idle, not blocked. It raises nothing.
  if (value === 'pending') return null;
  return value;
}

export interface FlagTask {
  id: string;
  status?: SessionStatus | string | null;
  /** Read state. OpenBuddy has no unread concept yet; the field exists so the rule is complete. */
  unread?: boolean;
}

/**
 * Which flag (if any) a single task contributes.
 *
 * `seenFailedIds` suppresses the failed flag for tasks the user has already acknowledged
 * (WorkBuddy's `failedSeenIds`): a failure must not nag forever after being opened.
 */
export function resolveTaskFlag(
  task: Pick<FlagTask, 'status' | 'unread'>,
  seenFailedIds: ReadonlySet<string> = new Set(),
  taskId = '',
): FlagKind | null {
  const status = adaptFlagStatus(task.status);
  if (isFailedFlag(status) && !seenFailedIds.has(taskId)) return 'failed';
  // `pending` is checked before `unread`, and the priority array agrees.
  if (isPendingFlag(status)) return 'pending';
  if (task.unread === true) return 'unread';
  if (isWorkingFlag(status)) return 'working';
  return null;
}

/** Lowest index wins; an unknown kind sorts last. */
export function pickHighestFlag(flags: (FlagKind | null | undefined)[]): FlagKind | undefined {
  let best: FlagKind | undefined;
  let bestIndex = Number.POSITIVE_INFINITY;
  for (const flag of flags) {
    if (!flag) continue;
    const index = FLAG_PRIORITY.indexOf(flag);
    const rank = index === -1 ? Number.MAX_SAFE_INTEGER : index;
    if (rank < bestIndex) {
      best = flag;
      bestIndex = rank;
      if (rank === 0) break;
    }
  }
  return best;
}

export interface SectionFlag {
  /** The dominant flag; `working` when nothing else fires. */
  flag: FlagKind;
  /** Task ids contributing to `flag`. */
  orderedIds: string[];
  /** Whether at least one task is running, tracked separately from `flag`. */
  hasWorking: boolean;
  workingIds: string[];
}

/**
 * Fold a group's tasks into one aggregate (`FlagAccumulator.toSectionFlags`). Returns `null` when
 * the group has nothing to report, so the caller can skip rendering instead of drawing an empty
 * badge.
 */
export function computeSectionFlag(
  tasks: FlagTask[],
  seenFailedIds: ReadonlySet<string> = new Set(),
): SectionFlag | null {
  /** flag -> contributing ids, preserving list order. */
  const buckets = new Map<FlagKind, string[]>();
  const workingIds: string[] = [];

  for (const task of tasks) {
    const flag = resolveTaskFlag(task, seenFailedIds, task.id);
    if (flag) {
      const list = buckets.get(flag) ?? [];
      list.push(task.id);
      buckets.set(flag, list);
    }
    // A running task lands in the parallel bucket *in addition* to its own flag bucket.
    if (isWorkingFlag(adaptFlagStatus(task.status))) workingIds.push(task.id);
  }

  const dominant = pickHighestFlag([...buckets.keys()]);
  const hasWorking = workingIds.length > 0;
  if (!dominant && !hasWorking) return null;

  return {
    flag: dominant ?? 'working',
    orderedIds: dominant ? (buckets.get(dominant) ?? []) : [],
    hasWorking,
    workingIds,
  };
}

export interface SectionFlagDisplay {
  flag: FlagKind;
  orderedIds: string[];
}

/**
 * Decide which flag is drawn on a section header.
 *
 * `resolveSectionStatusDisplay(flags, unifiedBadgeEnabled, hasDot)` answers "which flag", and the
 * caller's guard answers "at all". Both are reproduced here:
 *
 * - **Expanded → nothing.** Flags are a collapsed-state summary; an expanded group's rows already
 *   say everything the badge would. This is WorkBuddy's `Hr` early return `if (!collapsed)`.
 * - **`unifiedBadgeEnabled` off (the default).** The dominant flag is drawn as-is. `hasDot` is
 *   unused on this path — there is nothing to suppress, because `working` is a real flag here.
 * - **`unifiedBadgeEnabled` on.** A separate badge/dot system owns failed/pending/unread, so a
 *   group without running tasks draws nothing, and a running task only gets the spinner when no
 *   dot is already claiming the header. OpenBuddy has no badge system, so it stays on the default
 *   path; the branch is kept so the port stays faithful and testable.
 */
export function resolveSectionFlagDisplay(
  aggregate: SectionFlag | null,
  collapsed: boolean,
  hasDot: boolean,
  unifiedBadgeEnabled = false,
): SectionFlagDisplay | null {
  if (!collapsed) return null;
  if (!aggregate) return null;

  if (unifiedBadgeEnabled) {
    if (!aggregate.hasWorking) return null;
    if (hasDot) return null;
    return { flag: 'working', orderedIds: aggregate.workingIds };
  }

  if (aggregate.flag === 'working') {
    return { flag: 'working', orderedIds: aggregate.workingIds };
  }
  return { flag: aggregate.flag, orderedIds: aggregate.orderedIds };
}

/** Convenience: aggregate + display decision in one call, for the sidebar. */
export function groupFlagDisplay(
  tasks: FlagTask[],
  collapsed: boolean,
  hasDot = false,
  seenFailedIds?: ReadonlySet<string>,
): SectionFlagDisplay | null {
  return resolveSectionFlagDisplay(computeSectionFlag(tasks, seenFailedIds), collapsed, hasDot);
}

/** Tasks that raised a given flag, so the header click can reveal them. */
export function idsForFlag(aggregate: SectionFlag | null, flag: FlagKind): string[] {
  if (!aggregate) return [];
  if (flag === 'working') return aggregate.workingIds;
  return aggregate.flag === flag ? aggregate.orderedIds : [];
}
