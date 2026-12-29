/**
 * Live-task ceiling copy and recognition (docs §3.15).
 *
 * WorkBuddy 5.14.1 ships `conversation.maxSessions.dialog.{title,content}` plus a one-button
 * dialog component, but **nothing triggers it**: `openMaxSessionsDialog` is created in
 * `ConversationSessionDomain`, threaded through `useConversationSessionActionsValue` into the
 * context value, and never called anywhere in the bundle (3 textual hits: definition, destructure,
 * pass-through). No ceiling constant exists either — the 6 `maxSessions` occurrences in
 * `main/server.js` are all SSE-proxy / realtime-session eviction, unrelated to tasks.
 *
 * So the *words* here are faithful and the *number* is OpenBuddy's own (`MAX_SESSIONS` in
 * `server/schema.js`). The client decides which UI to show by matching the server's message,
 * which is why this text must stay in exactly one place on each side.
 */

export const MAX_SESSIONS_TITLE = '会话数量已达上限';

/** Verbatim `conversation.maxSessions.dialog.content`. */
export const MAX_SESSIONS_CONTENT = '您已达到最大会话数量限制，请先归档或删除一些会话后再创建新会话。';

/** Verbatim `common.gotIt` — the dialog's only button. */
export const MAX_SESSIONS_CONFIRM = '知道了';

/**
 * Is this server error the ceiling refusal?
 *
 * Matching on the sentence rather than a status code is intentional: the API surfaces
 * `HttpError.message` only, and a 409 is already used by "harness unavailable" and by the
 * worktree ceiling. Comparing the full sentence (not a prefix) keeps those apart.
 */
export function isMaxSessionsError(message: string | null | undefined): boolean {
  return String(message ?? '').trim() === MAX_SESSIONS_CONTENT;
}
