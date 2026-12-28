/**
 * Section-order rules for the sidebar (docs/PROJECT_GROUP_ALIGNMENT.md §3.14).
 *
 * WorkBuddy renders three section headers — `pinned`, `tasks`, `space` — but only **two** are
 * reorderable. The source says it twice:
 *
 * ```
 * function isSidebarSectionId(e){ return e === 'tasks' || e === 'space' }
 * function isFlatSectionReorderable(i){ return i.type === 'section-header' && isMainSectionId(i.section) }
 * ```
 *
 * `pinned` is a header but never appears in `sectionOrder`, so it stays on top *by construction*
 * rather than by a rule someone has to remember to enforce.
 *
 * OpenBuddy's sections are `pinned` / `recent` / `groups` (`tasks` → `recent`, `space` → `groups`).
 * Copying the source's key array verbatim would be wrong — those ids do not exist here — but
 * copying the *rule* gives identical behaviour.
 *
 * Deliberate deviation worth knowing: WorkBuddy keeps the order on the **server**
 * (`preferences.set('tasklist', 'sectionOrder', …)`) while collapsed flags live in localStorage,
 * so the order follows the account and the expansion follows the device. We keep the same split.
 */

import type { SectionKey } from './types';

/** Sections that can trade places. `pinned` is deliberately absent — see above. */
export const REORDERABLE_SECTIONS = ['recent', 'groups'] as const;

/** The fixed header followed by the default order: `['tasks','space']` with our names. */
export const DEFAULT_SECTION_ORDER: readonly SectionKey[] = ['pinned', 'recent', 'groups'];

export function isReorderableSection(key: unknown): key is SectionKey {
  return (REORDERABLE_SECTIONS as readonly unknown[]).includes(key);
}

/**
 * Normalize a stored order into a complete, duplicate-free permutation with `pinned` first.
 *
 * Mirrors `normalizeMainSectionOrder`: keep known keys, drop duplicates, append anything
 * missing. Unknown junk (`'bogus'`) is discarded rather than merged, so a corrupted preference
 * can never make a whole section vanish.
 */
export function normalizeSectionOrder(raw: unknown): SectionKey[] {
  const order: SectionKey[] = [];
  if (Array.isArray(raw)) {
    for (const key of raw) {
      if (!isReorderableSection(key)) continue;
      if (order.includes(key)) continue;
      order.push(key);
    }
  }
  for (const key of REORDERABLE_SECTIONS) if (!order.includes(key)) order.push(key);
  // `pinned` is re-attached here instead of being persisted, so no stored value can move it.
  return ['pinned', ...order];
}

export function isSameSectionOrder(a: readonly SectionKey[], b: readonly SectionKey[]): boolean {
  return a.length === b.length && a.every((key, index) => key === b[index]);
}

/**
 * Reorder `dragged` so it sits immediately before `target` (`null` = append at the end).
 *
 * Extracting first and splicing second is deliberate: a single pass would shift the target index
 * when moving forward, which is the usual source of an off-by-one in reorder code.
 *
 * Moving `pinned`, or moving onto `pinned`, is a no-op — it returns the normalized order
 * unchanged rather than trying to satisfy an impossible request.
 */
export function moveSection(
  order: readonly SectionKey[],
  dragged: SectionKey,
  target: SectionKey | null,
): SectionKey[] {
  const current = normalizeSectionOrder(order);
  if (!isReorderableSection(dragged)) return current;
  if (target !== null && !isReorderableSection(target)) return current;
  if (dragged === target) return current;

  const without = current.filter((key) => key !== dragged);
  const index = target === null ? without.length : without.indexOf(target);
  without.splice(index < 0 ? without.length : index, 0, dragged);
  return normalizeSectionOrder(without);
}

/**
 * Where a drop lands: before or after the target header.
 *
 * Split at the midpoint. The source uses a more elaborate corrected-offset band because its list
 * still contains the dragged row while measuring; here the header is lifted out of the list
 * before the comparison, so a plain midpoint gives the same result with far less to get wrong.
 */
export function dropPosition(pointerY: number, rect: { top: number; bottom: number }): 'before' | 'after' {
  return pointerY < (rect.top + rect.bottom) / 2 ? 'before' : 'after';
}

/**
 * The new order after dropping `dragged` on `hovered`'s top or bottom half.
 *
 * Returns the current order unchanged for any move the source forbids (dragging `pinned`,
 * dropping onto `pinned`, dropping on itself), so the caller can save unconditionally without
 * having to pre-validate.
 */
export function reorderOnDrop(
  order: readonly SectionKey[],
  dragged: SectionKey,
  hovered: SectionKey,
  position: 'before' | 'after',
): SectionKey[] {
  const current = normalizeSectionOrder(order);
  if (!isReorderableSection(dragged) || !isReorderableSection(hovered)) return current;
  if (dragged === hovered) return current;

  const rest = current.filter((key) => key !== dragged);
  const index = rest.indexOf(hovered);
  if (index < 0) return current;
  rest.splice(position === 'before' ? index : index + 1, 0, dragged);
  return normalizeSectionOrder(rest);
}
