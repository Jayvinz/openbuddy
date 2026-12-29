/** Group-name rules, mirrored from server/schema.js so the editor can reject early. */

export const MAX_GROUP_NAME_WIDTH = 32;
export const MAX_FOLDERS = 16;
const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/;

/** Width units: ASCII counts 1, everything else counts 2 (32 ASCII or 16 CJK). */
export function nameWidth(value: string): number {
  let width = 0;
  for (const ch of Array.from(String(value ?? ''))) {
    width += ch.codePointAt(0)! <= 0x7f ? 1 : 2;
  }
  return width;
}

export function truncateByNameWidth(value: string, max = MAX_GROUP_NAME_WIDTH): string {
  let width = 0;
  const out: string[] = [];
  for (const ch of Array.from(String(value ?? ''))) {
    const w = ch.codePointAt(0)! <= 0x7f ? 1 : 2;
    if (width + w > max) break;
    width += w;
    out.push(ch);
  }
  return out.join('');
}

export interface NameCheck {
  valid: boolean;
  message: string | null;
}

/**
 * Same union rule as the server (decision D): width <= 32 and no illegal characters.
 * Duplicate detection is case-sensitive, matching WorkBuddy.
 */
export function checkGroupName(raw: string, siblings: { id: string; name: string }[], excludeId: string | null): NameCheck {
  const name = String(raw ?? '').trim();
  if (!name) return { valid: false, message: '分组名称不能为空' };
  if (ILLEGAL_NAME_CHARS.test(name)) return { valid: false, message: '名称不能包含 \\ / : * ? " < > |' };
  if (nameWidth(name) > MAX_GROUP_NAME_WIDTH) {
    return { valid: false, message: `分组名称超出字数上限（最多 ${MAX_GROUP_NAME_WIDTH} 个半角字符或 16 个汉字）` };
  }
  const duplicate = siblings.some((item) => item.id !== excludeId && item.name.trim() === name);
  if (duplicate) return { valid: false, message: '已存在同名分组，请换一个' };
  return { valid: true, message: null };
}

/**
 * Copy for the 「移除分组」 dialog (docs §4.6).
 *
 * Two variants, matching WorkBuddy's two generations of sidebar:
 * - keep the tasks  -> `delete.space.dialog.content(WithTasks)`
 * - delete them too -> `delete.workspace.dialog.contentWithTasks`
 *
 * One deliberate wording change: WorkBuddy says 「全部任务」, but that section does not exist in
 * OpenBuddy — the ungrouped inbox is called 「最近」, and pointing users at a section they cannot
 * find is worse than a one-word deviation.
 */
export function projectRemovalCopy(project: { name: string }, taskCount: number, deleteConversations: boolean): string {
  if (taskCount === 0) return '确认后将从列表中移除该分组，请确认是否移除？';
  if (deleteConversations) return `该分组下有 ${taskCount} 个任务，移除分组后这些任务将被同时删除，确认移除？`;
  return `该分组下有 ${taskCount} 个任务。移除分组后这些任务将保留，可在「最近」中继续查看。`;
}

/** Basename that works for both separators, used to label a folder row. */
export function folderLabel(folderPath: string): string {
  const parts = String(folderPath ?? '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] || folderPath;
}
