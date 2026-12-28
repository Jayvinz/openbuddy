import type { Session } from './types.ts';

/**
 * Sidebar task hover card (docs §3.13).
 *
 * Ported from WorkBuddy's `TaskHoverCard` in `slot-CXyQzLy2.js`. Three things about it are easy to
 * get wrong, all confirmed by reading the component rather than guessing:
 *
 * 1. **「所属分组」 and 「工作目录」 share one row.** The source renders
 *    `(De||Ee) && <row>…{De||Ee}</row>` — `groupName` wins, `workspaceName` is the fallback. An
 *    earlier sketch of this doc had them as two separate rows, which is not what ships.
 * 2. `taskHoverCard.workspace` («所属分组：{name}») is a **dead key**: it exists in all 11 locale
 *    bundles and is referenced by no code. The group row shows the bare name, no prefix, so the
 *    prefix must not be invented.
 * 3. There is no branch row for OpenBuddy yet — the branch rows in WorkBuddy read from a git
 *    `getCurrentBranch` call per hover, which this app does not do.
 */

export interface HoverCardRow {
  /** Which icon slot the row uses; drives both the glyph and any trailing affordance. */
  kind: 'location' | 'group' | 'time';
  /** Text shown to the user. Empty rows are filtered out. */
  text: string;
}

export interface HoverCardModel {
  title: string;
  rows: HoverCardRow[];
}

/** Copy, verbatim from `taskHoverCard.*`. */
export const HOVER_CARD_COPY = {
  localTask: '本地电脑',
  updatedAt: '更新于 {time}',
} as const;

/**
 * The absolute clock string WorkBuddy passes to `updatedAt`.
 *
 * It formats an absolute time (`afe(timestamp)`), not a relative one — a hover card is read to
 * answer "when was this last touched", and「3 小时前」 cannot be acted on. Same-day times get
 * `HH:mm`; anything older gets a date so the card stays unambiguous.
 */
export function formatHoverTimestamp(value: string | number | null | undefined, now = Date.now()): string {
  if (value === null || value === undefined || value === '') return '';
  const ms = typeof value === 'number' ? value : new Date(value).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const date = new Date(ms);
  const today = new Date(now);
  const sameDay =
    date.getFullYear() === today.getFullYear() &&
    date.getMonth() === today.getMonth() &&
    date.getDate() === today.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
  }
  const sameYear = date.getFullYear() === today.getFullYear();
  return date.toLocaleDateString('zh-CN', {
    year: sameYear ? undefined : 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * The task's last-touched timestamp.
 *
 * `Session` has no `lastActivityAt` (only `Project` does), so this falls back through
 * `updatedAt` → `createdAt`. Order matters: a task resumed after being created days ago must show
 * the resume time, not the creation time.
 */
export function hoverTimestamp(session: Pick<Session, 'updatedAt' | 'createdAt'>): string {
  return session.updatedAt || session.createdAt || '';
}

/**
 * Build the card's rows.
 *
 * Order follows the component: location → group (or workspace fallback) → updated. `groupName` is
 * supplied by the caller because a task only knows its `projectId`; the sidebar is what can turn
 * that into a display name.
 */
export function buildHoverCard(
  session: Pick<Session, 'title' | 'updatedAt' | 'createdAt'>,
  options: { groupName?: string | null; workspaceName?: string | null; now?: number } = {},
): HoverCardModel {
  const rows: HoverCardRow[] = [];

  // Every task in this app runs locally, so the location row is always the local label; it exists
  // because WorkBuddy also has cloud tasks and the row is what carries that distinction.
  rows.push({ kind: 'location', text: HOVER_CARD_COPY.localTask });

  // One row, group first (`De || Ee`). Do not split this into two rows.
  const place = options.groupName || options.workspaceName || '';
  if (place) rows.push({ kind: 'group', text: place });

  const stamp = formatHoverTimestamp(hoverTimestamp(session), options.now);
  if (stamp) rows.push({ kind: 'time', text: HOVER_CARD_COPY.updatedAt.replace('{time}', stamp) });

  return { title: session.title, rows };
}

/** How long the pointer must rest before the card appears (WorkBuddy's tooltip default). */
export const HOVER_CARD_DELAY_MS = 400;
