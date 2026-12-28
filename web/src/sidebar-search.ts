import type { Project, Session } from './types.ts';
import { isVisibleTask, sortTasks } from './sidebar-sections.ts';

/**
 * Task search for the sidebar (docs/PROJECT_GROUP_ALIGNMENT.md §3.1, gap #15).
 *
 * WorkBuddy's sidebar search button does *not* filter the list in place — it opens a global
 * search dialog (`Ctrl+K`) that matches task titles and shows each hit with the group it belongs
 * to. We follow that shape: a dialog over a list filter, so a hit can be opened even when its
 * group is collapsed.
 *
 * Matching rules, all deliberate:
 *
 * 1. **Title only.** Message bodies are not searched. Task content lives in `messages[]`, which
 *    is per-session and often large; scanning it here would stall typing on every keystroke and
 *    would surface hits whose title gives no hint of why they matched.
 * 2. **Case-insensitive, whitespace-split, AND.** All words must appear somewhere in the title,
 *    in any order — this is what users expect from a search box and lets "迁移 备份" find
 *    "迁移脚本与备份策略".
 * 3. **Earlier match wins.** A hit at index 0 outranks one at index 20, then ties break on
 *    activity. Without this, searching "a" returns the most recent task instead of the one
 *    literally named "a".
 * 4. **Empty query shows recent tasks.** The dialog is never blank on open, which makes it also
 *    work as a quick switcher.
 */

export interface SearchHit {
  session: Session;
  /** Group name for display; `null` means the task sits in "recent" (ungrouped). */
  groupName: string | null;
  /** Character ranges of the *normalized* title that matched, for highlighting. */
  ranges: [number, number][];
}

export interface SearchResult {
  hits: SearchHit[];
  /** Total matches before the display cap. */
  total: number;
  /** True when `hits` was truncated to the cap. */
  truncated: boolean;
}

/** The dialog never renders more than this many rows; it is a palette, not a list view. */
export const SEARCH_LIMIT = 50;

/**
 * Lowercase and collapse whitespace so "Foo   Bar" and "foo bar" match the same way.
 * Highlight ranges are computed against this same normalized string, so the renderer must
 * normalize the title it displays identically.
 */
export function normalize(text: string): string {
  return String(text ?? '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Every occurrence of every term, merged into sorted non-overlapping ranges. */
export function matchRanges(haystack: string, terms: string[]): [number, number][] {
  if (terms.length === 0) return [];
  const spans: [number, number][] = [];
  for (const term of terms) {
    if (!term) continue;
    let from = 0;
    for (;;) {
      const index = haystack.indexOf(term, from);
      if (index < 0) break;
      spans.push([index, index + term.length]);
      // Step past this hit, but not past the shortest possible overlap, so repeated characters
      // ("aaa" in "aaaa") still produce adjacent hits instead of one giant span.
      from = index + 1;
    }
  }
  if (spans.length === 0) return [];
  spans.sort((a, b) => (a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]));

  const merged: [number, number][] = [spans[0]];
  for (const [start, end] of spans.slice(1)) {
    const last = merged[merged.length - 1];
    if (start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

function indexOfAll(haystack: string, terms: string[]): number {
  let best = Number.MAX_SAFE_INTEGER;
  for (const term of terms) {
    const at = haystack.indexOf(term);
    if (at >= 0 && at < best) best = at;
  }
  return best;
}

/**
 * Rank tasks against `query`.
 *
 * `projects` is only used to label each hit with its group name, never to filter: searching for a
 * group name is out of scope (WorkBuddy's dialog has a dedicated "project" result kind, which this
 * implementation deliberately omits — see docs §11).
 */
export function searchTasks(query: string, sessions: Session[], projects: Project[]): SearchResult {
  const groupNames = new Map(projects.map((project) => [project.id, project.name]));
  const visible = sessions.filter(isVisibleTask);

  const terms = normalize(query).split(' ').filter(Boolean);
  if (terms.length === 0) {
    const recent = sortTasks(visible).slice(0, SEARCH_LIMIT);
    return {
      hits: recent.map((session) => ({
        session,
        groupName: session.projectId ? groupNames.get(session.projectId) ?? null : null,
        ranges: [],
      })),
      total: visible.length,
      truncated: visible.length > recent.length,
    };
  }

  const matched: { hit: SearchHit; position: number; activity: number }[] = [];
  for (const session of visible) {
    const title = normalize(session.title);
    if (!terms.every((term) => title.includes(term))) continue;
    matched.push({
      hit: {
        session,
        groupName: session.projectId ? groupNames.get(session.projectId) ?? null : null,
        ranges: matchRanges(title, terms),
      },
      position: indexOfAll(title, terms),
      activity: new Date(session.updatedAt).getTime() || 0,
    });
  }

  // Earliest match first, then most recent. Pinned tasks are *not* boosted: a pin is an
  // organisational act, not a relevance signal, and boosting it would quietly reorder results.
  matched.sort((a, b) => (a.position !== b.position ? a.position - b.position : b.activity - a.activity));

  const hits = matched.slice(0, SEARCH_LIMIT).map((entry) => entry.hit);
  return { hits, total: matched.length, truncated: matched.length > hits.length };
}
