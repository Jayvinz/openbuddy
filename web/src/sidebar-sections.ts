import type { Project, Session, SidebarSettings } from './types';

/**
 * Pure selectors for the three sidebar sections (pinned / recent / groups).
 *
 * Kept free of React and of the store so the rules in docs/PROJECT_GROUP_ALIGNMENT.md §3.6–3.7
 * can be unit tested directly. Two of them are easy to get wrong:
 *
 * 1. `updatedAt` group sorting compares **`lastActivityAt`**, not `updatedAt`. Renaming a group
 *    refreshes `updatedAt` but must not make it jump to the top.
 * 2. "Recent" is an inbox for *ungrouped* tasks, not "all tasks". With
 *    `hideOtherSectionsInRecent` on (the default) grouped and pinned tasks are hidden from it.
 */

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function timeValue(iso?: string | null): number {
  if (!iso) return 0;
  const value = new Date(iso).getTime();
  return Number.isNaN(value) ? 0 : value;
}

/** Newest activity first; ties broken by id so the order is stable across renders. */
function compareActivityDesc(a: { lastActivityAt?: string | null; updatedAt?: string | null }, b: typeof a): number {
  const diff = timeValue(b.lastActivityAt ?? b.updatedAt) - timeValue(a.lastActivityAt ?? a.updatedAt);
  return diff !== 0 ? diff : byId(a as { id: string }, b as { id: string });
}

export function sortGroups(projects: Project[], mode: SidebarSettings['groupSortMode']): Project[] {
  const list = [...projects];
  if (mode === 'manual') {
    return list.sort((a, b) => {
      const aHas = a.sortOrder !== null && a.sortOrder !== undefined;
      const bHas = b.sortOrder !== null && b.sortOrder !== undefined;
      // A null sortOrder always trails explicit ones.
      if (aHas !== bHas) return aHas ? -1 : 1;
      if (aHas && bHas && a.sortOrder !== b.sortOrder) return Number(a.sortOrder) - Number(b.sortOrder);
      return compareActivityDesc(a, b);
    });
  }
  return list.sort(compareActivityDesc);
}

export function sortTasks(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => {
    const diff = timeValue(b.updatedAt) - timeValue(a.updatedAt);
    return diff !== 0 ? diff : byId(a, b);
  });
}

/** A task can appear in a section only if it is neither temporary nor archived. */
export function isVisibleTask(session: Session): boolean {
  return !session.temporary && !session.archivedAt;
}

export interface PinnedEntry {
  kind: 'task' | 'group';
  key: string;
  /** Grouping order; entries without a pinOrder sort last, then by id. */
  sortKey: number;
  id: string;
}

/**
 * The pinned section mixes tasks and groups in one list, ordered purely by `pinOrder`
 * (docs §3.6: "顺序完全由 pinOrder 决定，与类型无关").
 */
export function listPinned(projects: Project[], sessions: Session[]): PinnedEntry[] {
  const entries: PinnedEntry[] = [];

  for (const project of projects) {
    if (!project.pinned) continue;
    entries.push({
      kind: 'group',
      key: `group:${project.id}`,
      id: project.id,
      sortKey: project.pinOrder ?? Number.MAX_SAFE_INTEGER,
    });
  }
  for (const session of sessions) {
    if (!session.pinned || !isVisibleTask(session)) continue;
    entries.push({
      kind: 'task',
      key: `task:${session.id}`,
      id: session.id,
      sortKey: session.pinOrder ?? Number.MAX_SAFE_INTEGER,
    });
  }

  return entries.sort((a, b) => (a.sortKey !== b.sortKey ? a.sortKey - b.sortKey : byId(a, b)));
}

/**
 * "Recent" = the ungrouped inbox.
 *
 * - `projectId === null && !pinned && !archived` when `hideOtherSectionsInRecent` is on (default)
 * - otherwise every visible task, so grouped/pinned tasks intentionally appear twice
 */
export function listRecent(sessions: Session[], settings: SidebarSettings): Session[] {
  const hideOthers = settings.hideOtherSectionsInRecent !== false;
  const pool = sessions.filter((session) => {
    if (!isVisibleTask(session)) return false;
    if (!hideOthers) return true;
    return session.projectId === null && !session.pinned;
  });
  return sortTasks(pool);
}

/** Tasks belonging to one group, newest first. */
export function tasksOfGroup(sessions: Session[], projectId: string): Session[] {
  return sortTasks(sessions.filter((session) => isVisibleTask(session) && session.projectId === projectId));
}

/** Count badge for a group row: every non-archived task, regardless of what is rendered. */
export function countGroupTasks(sessions: Session[], projectId: string): number {
  return sessions.filter((session) => isVisibleTask(session) && session.projectId === projectId).length;
}
