import type { Session } from './types.ts';

/**
 * Task filter: status + date (docs §3.10).
 *
 * Ported from WorkBuddy's `getFilterState` / `statusFilterBuckets` / `matchesConversationFilters`
 * (`renderer/assets/src-GJTD7FZ0.js`). Two rules are easy to get wrong and are covered by tests:
 *
 * 1. "进行中" is a **family**: `working` / `planning` / `running` / `connecting` all match it.
 *    Selecting it must also catch a task that is literally `running`.
 * 2. `planning` matches both 「进行中」 and 「规划中」, because the bucket set is
 *    `{status} ∪ workingFamily` — planning sits in both by design.
 *
 * Everything here is pure so the rules can be unit tested without a browser.
 */

export type StatusFilter = 'working' | 'completed' | 'failed' | 'pending' | 'planning';
export type DateFilter = 'Today' | 'Last 7 days' | 'Last 30 days';

export interface TaskFilterState {
  /** At most one; the UI is single-select even though WorkBuddy stores an array. */
  status: StatusFilter | null;
  date: DateFilter | null;
}

export const EMPTY_FILTER: TaskFilterState = { status: null, date: null };

export const DAY_MS = 86400000;

/** WorkBuddy's `Wa` array: statuses that count as "in progress". */
export const WORKING_FAMILY: readonly string[] = ['working', 'planning', 'running', 'connecting'];

export const STATUS_OPTIONS: { value: StatusFilter | null; label: string }[] = [
  { value: null, label: '全部状态' },
  { value: 'working', label: '进行中' },
  { value: 'completed', label: '已完成' },
  { value: 'failed', label: '失败' },
  { value: 'pending', label: '待处理' },
  { value: 'planning', label: '规划中' },
];

export const DATE_OPTIONS: { value: DateFilter | null; label: string }[] = [
  { value: null, label: '全部时间' },
  { value: 'Today', label: '今天' },
  { value: 'Last 7 days', label: '最近 7 天' },
  { value: 'Last 30 days', label: '最近 30 天' },
];

/** `terminated` / `error` read as "failed"; `running` / `connecting` collapse into `working`. */
export function normalizeStatus(raw: string | null | undefined): string {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'terminated' || value === 'error' || value === 'stopped') return 'failed';
  if (value === 'running' || value === 'connecting') return 'working';
  return value || 'pending';
}

/** The set of filter values a task's own status can answer yes to. */
export function statusBuckets(raw: string | null | undefined): Set<string> {
  const status = normalizeStatus(raw);
  const buckets = new Set<string>([status]);
  if (WORKING_FAMILY.includes(status)) buckets.add('working');
  return buckets;
}

/**
 * Lower bound (ms) for a date filter. `null` = no bound.
 *
 * 「今天」 is local midnight; the rolling windows are `now - N days`, not `midnight - N days`,
 * matching WorkBuddy (`Date.now() - 7 * 864e5`).
 */
export function dateStartFor(date: DateFilter | null, now: number = Date.now()): number | null {
  if (!date) return null;
  if (date === 'Today') {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return start.getTime();
  }
  if (date === 'Last 7 days') return now - 7 * DAY_MS;
  if (date === 'Last 30 days') return now - 30 * DAY_MS;
  return null;
}

/**
 * The timestamp the date filter compares against.
 *
 * A task has no separate `lastActivityAt` (only groups do), so this is its `updatedAt` — which is
 * exactly what the sidebar sorts tasks by. Using `createdAt` would disagree with the visible
 * ordering: a task created last week but used today must count as "today".
 */
export function activityTime(session: { updatedAt?: string | null; createdAt?: string | null } | null): number {
  if (!session) return 0;
  const raw = session.updatedAt || session.createdAt;
  if (!raw) return 0;
  const value = new Date(raw).getTime();
  return Number.isFinite(value) ? value : 0;
}

export function hasFilter(filter: TaskFilterState): boolean {
  return Boolean(filter.status || filter.date);
}

/** Does one task survive the filter? A task without any activity time is excluded by a date bound. */
export function matchesFilter(
  session: Session,
  filter: TaskFilterState,
  now: number = Date.now(),
): boolean {
  if (filter.status) {
    const buckets = statusBuckets(session.status);
    if (!buckets.has(filter.status)) return false;
  }
  const start = dateStartFor(filter.date, now);
  if (start !== null && activityTime(session) < start) return false;
  return true;
}

export function filterTasks(sessions: Session[], filter: TaskFilterState, now: number = Date.now()): Session[] {
  if (!hasFilter(filter)) return sessions;
  return sessions.filter((session) => matchesFilter(session, filter, now));
}

/* ---------- menu interactions (single-select, with a "click again to clear" escape) ---------- */

/** Picking the active value again clears it; picking a different one replaces it. */
export function toggleStatus(filter: TaskFilterState, value: StatusFilter | null): TaskFilterState {
  if (value === null) return { ...filter, status: null };
  return { ...filter, status: filter.status === value ? null : value };
}

export function toggleDate(filter: TaskFilterState, value: DateFilter | null): TaskFilterState {
  if (value === null) return { ...filter, date: null };
  return { ...filter, date: filter.date === value ? null : value };
}

/** Short label for the trigger's tooltip: `进行中 · 最近 7 天`. */
export function describeFilter(filter: TaskFilterState): string {
  const parts: string[] = [];
  const status = STATUS_OPTIONS.find((option) => option.value === filter.status)?.label;
  const date = DATE_OPTIONS.find((option) => option.value === filter.date)?.label;
  if (filter.status && status) parts.push(status);
  if (filter.date && date) parts.push(date);
  return parts.join(' · ');
}
