import type { Session, SessionStatus } from './types.ts';

/**
 * Batch selection + execution rules (docs §3.11), ported from WorkBuddy's
 * `getSelectableState` / `collectSelectableIds` / `selectAllState` / `runBatchOperation`.
 *
 * Everything here is pure except `runBatchOperation`, which is kept React-free so the
 * concurrency and abort semantics can be tested against real async work.
 */

/** WorkBuddy caps in-flight operations per action (`Dw = {delete: 3, archive: 5}`). */
export const BATCH_CONCURRENCY = { delete: 3, archive: 5 } as const;

export type BatchAction = 'delete' | 'archive';

/**
 * "Still running", so a batch action must wait for it.
 *
 * WorkBuddy also treats `pending` as running, but its `pending` means "queued". Here `pending` is
 * the status a task is born with and keeps until its first turn — copying that rule would make
 * every brand-new task permanently un-batchable. A genuinely live turn is caught by the
 * `activeRuns` map passed in as `isRunning`.
 */
const IN_FLIGHT: ReadonlySet<SessionStatus> = new Set<SessionStatus>(['working', 'planning']);

export const BATCH_DISABLED_RUNNING = '该任务正在运行中，请结束后再操作';
export const BATCH_EMPTY_ERROR = '没有可执行的任务，请重新选择';

export interface SelectState {
  selectable: boolean;
  /** `null` when selectable, otherwise the tooltip copy. */
  reason: string | null;
}

function statusOf(session: Pick<Session, 'status'>): string {
  return String(session.status ?? '').toLowerCase();
}

/**
 * A row can be picked for a batch action only when it has settled.
 *
 * `isRunning` is passed separately from `activeRuns` because the persisted status can lag a turn
 * that is starting or finishing right now; the live run map is the authoritative answer.
 */
export function selectableState(session: Pick<Session, 'status'>, isRunning = false): SelectState {
  if (isRunning || IN_FLIGHT.has(statusOf(session) as SessionStatus)) {
    return { selectable: false, reason: BATCH_DISABLED_RUNNING };
  }
  return { selectable: true, reason: null };
}

/** Every id in `sessions` that may take part in the action, in list order. */
export function collectSelectableIds(
  sessions: Pick<Session, 'id' | 'status'>[],
  isRunning: (id: string) => boolean = () => false,
): Set<string> {
  const ids = new Set<string>();
  for (const session of sessions) {
    if (selectableState(session, isRunning(session.id)).selectable) ids.add(session.id);
  }
  return ids;
}

export function toggleSelection(selected: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(selected);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Drop ids that are no longer actionable (the task started running, or was deleted elsewhere). */
export function filterEffectiveSelection(selected: ReadonlySet<string>, allowed: ReadonlySet<string>): Set<string> {
  const next = new Set<string>();
  for (const id of selected) if (allowed.has(id)) next.add(id);
  return next;
}

export function isAllSelectableSelected(selected: ReadonlySet<string>, selectable: ReadonlySet<string>): boolean {
  if (selectable.size === 0) return false;
  for (const id of selectable) if (!selected.has(id)) return false;
  return true;
}

export interface SelectAllState {
  allSelected: boolean;
  indeterminate: boolean;
}

/**
 * Header checkbox for the whole list.
 *
 * `allSelected` deliberately requires every row to be selectable, not just every *selectable*
 * row: with a running task in the list the box stays indeterminate no matter what, which is how
 * WorkBuddy reads "I picked everything I'm allowed to". Clicking it then clears the selection
 * (`toggleSelectAll`), so the interaction is still the expected two-state toggle.
 */
export function selectAllState(
  sessions: Pick<Session, 'id' | 'status'>[],
  selected: ReadonlySet<string>,
  isRunning: (id: string) => boolean = () => false,
): SelectAllState {
  const selectable = collectSelectableIds(sessions, isRunning);
  if (selectable.size === 0) return { allSelected: false, indeterminate: false };
  const allSelected = isAllSelectableSelected(selected, selectable) && selectable.size === sessions.length;
  const hit = sessions.reduce((count, session) => (selected.has(session.id) ? count + 1 : count), 0);
  return { allSelected, indeterminate: !allSelected && hit > 0 };
}

/** Same question for one group's header checkbox; a group with nothing selectable hides it. */
export function groupSelectState(
  groupSessions: Pick<Session, 'id' | 'status'>[],
  selected: ReadonlySet<string>,
  isRunning: (id: string) => boolean = () => false,
): SelectAllState & { selectable: boolean } {
  const selectable = collectSelectableIds(groupSessions, isRunning);
  if (selectable.size === 0) return { selectable: false, allSelected: false, indeterminate: false };
  const allSelected = isAllSelectableSelected(selected, selectable) && selectable.size === groupSessions.length;
  const hit = groupSessions.reduce((count, session) => (selected.has(session.id) ? count + 1 : count), 0);
  return { selectable: true, allSelected, indeterminate: !allSelected && hit > 0 };
}

/** Select every actionable row, or clear everything when they already are. */
export function toggleSelectAll(
  sessions: Pick<Session, 'id' | 'status'>[],
  selected: ReadonlySet<string>,
  isRunning: (id: string) => boolean = () => false,
): Set<string> {
  const selectable = collectSelectableIds(sessions, isRunning);
  if (selectable.size === 0) return new Set(selected);
  return isAllSelectableSelected(selected, selectable) ? new Set<string>() : selectable;
}

/** Add or remove every actionable row of one group, leaving other groups' picks untouched. */
export function toggleGroupSelectAll(
  groupSessions: Pick<Session, 'id' | 'status'>[],
  selected: ReadonlySet<string>,
  isRunning: (id: string) => boolean = () => false,
): Set<string> {
  const selectable = collectSelectableIds(groupSessions, isRunning);
  if (selectable.size === 0) return new Set(selected);
  const next = new Set(selected);
  if (isAllSelectableSelected(selected, selectable)) for (const id of selectable) next.delete(id);
  else for (const id of selectable) next.add(id);
  return next;
}

/** Number of selected rows that this action can actually run on right now. */
export function selectedActionCount(
  sessions: Pick<Session, 'id' | 'status'>[],
  selected: ReadonlySet<string>,
  isRunning: (id: string) => boolean = () => false,
): number {
  const allowed = collectSelectableIds(sessions, isRunning);
  let count = 0;
  for (const id of selected) if (allowed.has(id)) count += 1;
  return count;
}

export interface BatchResult {
  action: BatchAction;
  totalCount: number;
  successIds: string[];
  failedIds: string[];
  cancelledIds: string[];
}

export type BatchTone = 'success' | 'warning' | 'error' | 'info';

/**
 * Concurrency-limited fan-out with cooperative cancellation.
 *
 * `results[i]` is `undefined` for work that never started, which is how a cancelled tail is
 * distinguished from a failure: an aborted item was never attempted, so it must not be reported
 * as "failed" to the user.
 */
export async function runWithConcurrencyLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<(R | undefined)[]> {
  const results = Array<R | undefined>(items.length).fill(undefined);
  const width = Math.max(1, Math.min(limit, items.length || 1));
  let cursor = 0;

  const runNext = async (): Promise<void> => {
    for (;;) {
      if (signal?.aborted) return;
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
    }
  };

  const lanes: Promise<void>[] = [];
  for (let i = 0; i < width; i += 1) lanes.push(runNext());
  await Promise.all(lanes);
  return results;
}

/**
 * Run one action over `sessions`. The worker reports its own success because "deleted" is not
 * something the caller can infer from an id.
 */
export async function runBatchOperation(
  options: {
    action: BatchAction;
    sessions: { id: string }[];
    worker: (session: { id: string }) => Promise<{ success: boolean }>;
    onProgress?: (completed: number, total: number) => void;
    signal?: AbortSignal;
    concurrency?: number;
  },
): Promise<BatchResult> {
  const { action, sessions, worker, onProgress, signal } = options;
  const total = sessions.length;
  if (total === 0) throw new Error(BATCH_EMPTY_ERROR);

  const limit = options.concurrency ?? BATCH_CONCURRENCY[action];
  let done = 0;
  const settled = await runWithConcurrencyLimit(
    sessions,
    limit,
    async (session) => {
      let outcome: { success: boolean };
      try {
        outcome = await worker(session);
      } catch {
        // A thrown error is one task's failure, never the whole batch's.
        outcome = { success: false };
      }
      done += 1;
      onProgress?.(done, total);
      return { id: session.id, ...outcome };
    },
    signal,
  );

  const result: BatchResult = {
    action,
    totalCount: total,
    successIds: [],
    failedIds: [],
    cancelledIds: [],
  };
  settled.forEach((entry, index) => {
    if (!entry) result.cancelledIds.push(sessions[index].id);
    else if (entry.success) result.successIds.push(entry.id);
    else result.failedIds.push(entry.id);
  });
  return result;
}

/**
 * Toast copy for a finished batch, mirroring WorkBuddy's `me` ordering: cancelled → all-failed →
 * partial → success. The archive success copy points at a place that actually exists here
 * instead of WorkBuddy's 设置 · 数据管理.
 */
export function summarizeBatch(result: BatchResult, aborted: boolean): { tone: BatchTone; message: string } {
  const success = result.successIds.length;
  const failed = result.failedIds.length;
  const cancelled = result.cancelledIds.length;
  const noun = result.action === 'delete' ? '删除' : '归档';

  if (aborted) {
    return {
      tone: 'info',
      message: `已中止批量${noun}，已${noun} ${success} 项，${failed} 项失败，剩余 ${cancelled} 项已跳过`,
    };
  }
  if (success === 0 && failed > 0) {
    return { tone: 'error', message: '操作失败，请稍后重试' };
  }
  if (failed > 0) {
    return { tone: 'warning', message: `已${noun} ${success} 项，${failed} 项失败` };
  }
  if (result.action === 'archive') {
    return { tone: 'success', message: `已归档 ${success} 项任务，可在「已归档的任务」中查看或恢复` };
  }
  return { tone: 'success', message: `已删除 ${success} 项任务` };
}
