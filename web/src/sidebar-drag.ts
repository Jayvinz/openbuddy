/**
 * Pure drag-and-drop model for the sidebar (docs/PROJECT_GROUP_ALIGNMENT.md §3.3–3.6).
 *
 * The renderer only reports *what is being dragged* and *where the pointer is*; this module
 * decides what that means in terms of server calls. Keeping it out of React is deliberate:
 * every rule below has a semantic edge case (group order is forbidden in `updatedAt` mode,
 * dropping a task on a group edge means "join", dropping a group on "recent" is meaningless),
 * and those are far easier to pin down with plain unit tests than through synthetic HTML5
 * drag events.
 */

export type DragKind = 'task' | 'group';

export interface DragPayload {
  kind: DragKind;
  id: string;
}

/** Where the pointer currently is. `before`/`after` refer to the 2px insertion line. */
export type DropTarget =
  | { type: 'group-body'; projectId: string }
  | { type: 'group-edge'; projectId: string; position: 'before' | 'after' }
  | { type: 'pinned-edge'; key: string; position: 'before' | 'after' }
  | { type: 'section'; section: 'pinned' | 'recent' };

export type DropAction =
  | { type: 'move-task'; sessionId: string; projectId: string | null }
  | { type: 'pin'; kind: DragKind; id: string; beforeKey: string | null }
  | { type: 'reorder-groups'; order: string[] }
  | { type: 'reorder-pinned'; order: string[] }
  /** Group ordering is unavailable: the sidebar is sorted by activity. Show the guide bubble. */
  | { type: 'blocked'; reason: 'sort-mode' }
  | { type: 'noop' };

export interface DropContext {
  /** Groups in the order currently rendered (already sorted for the active mode). */
  groupOrder: string[];
  /** Pinned entries in render order, as `kind:id` keys. */
  pinnedKeys: string[];
  groupSortMode: 'updatedAt' | 'manual';
  /** Current owner of the dragged task; `null` means it lives in "recent". */
  taskProjectId?: string | null;
  /** Whether the dragged item already sits in the pinned section. */
  isPinned?: boolean;
}

export function pinnedKey(kind: DragKind, id: string): string {
  return `${kind}:${id}`;
}

/** Move `id` next to `targetId` inside `order` without mutating the input. */
function reorderAround(order: string[], id: string, targetId: string, position: 'before' | 'after'): string[] {
  const without = order.filter((entry) => entry !== id);
  const index = without.indexOf(targetId);
  if (index < 0) return order;
  without.splice(position === 'before' ? index : index + 1, 0, id);
  return without;
}

/**
 * Translate a drag gesture into an intended mutation.
 *
 * Notable rules:
 * - A group can only be re-ordered in `manual` mode; in `updatedAt` mode the drag is refused
 *   and the UI explains how to switch (a silent no-op would read as a bug).
 * - Dropping a task on a group's *edge* still means "join that group": tasks are always
 *   ordered by activity, so there is no meaningful insertion point inside a group.
 * - Dropping a group on "recent" does nothing: groups are never ungrouped.
 * - Re-dropping an item where it already is returns `noop` so we do not fire a pointless
 *   write that would refresh `updatedAt` and shuffle the list.
 */
export function resolveDrop(payload: DragPayload, target: DropTarget, ctx: DropContext): DropAction {
  const { kind, id } = payload;

  if (target.type === 'section') {
    if (target.section === 'recent') {
      if (kind === 'group') return { type: 'noop' };
      if (ctx.taskProjectId === null) return { type: 'noop' };
      return { type: 'move-task', sessionId: id, projectId: null };
    }
    // Pinned section: pin whatever was dropped, appending to the end.
    if (ctx.isPinned) return { type: 'noop' };
    return { type: 'pin', kind, id, beforeKey: null };
  }

  if (target.type === 'pinned-edge') {
    const ownKey = pinnedKey(kind, id);
    if (target.key === ownKey) return { type: 'noop' };
    // Not pinned yet: pinning *before* an existing entry is exactly "insert at that position".
    if (!ctx.isPinned) return { type: 'pin', kind, id, beforeKey: target.key };
    const order = ctx.pinnedKeys.includes(ownKey) ? reorderAround(ctx.pinnedKeys, ownKey, target.key, target.position) : null;
    if (!order) return { type: 'noop' };
    return { type: 'reorder-pinned', order };
  }

  if (target.type === 'group-edge') {
    if (kind === 'task') {
      // No manual task ordering exists; treat the edge as "join this group".
      if (ctx.taskProjectId === target.projectId) return { type: 'noop' };
      return { type: 'move-task', sessionId: id, projectId: target.projectId };
    }
    if (target.projectId === id) return { type: 'noop' };
    if (ctx.groupSortMode !== 'manual') return { type: 'blocked', reason: 'sort-mode' };
    const order = reorderAround(ctx.groupOrder, id, target.projectId, target.position);
    if (order.join('\u0000') === ctx.groupOrder.join('\u0000')) return { type: 'noop' };
    return { type: 'reorder-groups', order };
  }

  // group-body
  if (kind === 'group') return { type: 'noop' };
  if (ctx.taskProjectId === target.projectId) return { type: 'noop' };
  return { type: 'move-task', sessionId: id, projectId: target.projectId };
}

/**
 * Which half of a row the pointer is over. Uses a third/half split so the middle of a tall
 * row does not flicker between the two indicators.
 */
export function edgePosition(rect: { top: number; height: number }, clientY: number): 'before' | 'after' {
  return clientY < rect.top + rect.height / 2 ? 'before' : 'after';
}
