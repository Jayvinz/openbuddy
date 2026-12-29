import path from 'node:path';

/**
 * Schema constants and pure normalizers for the v2 store.
 *
 * Everything in this module is side-effect free so the migration can be unit tested
 * without touching the filesystem. `store.js` owns all I/O.
 *
 * Values mirror the researched WorkBuddy behaviour (docs/PROJECT_GROUP_ALIGNMENT.md):
 * - group name width limit 32 "width units" (ASCII = 1, CJK = 2)
 * - at most 16 folders per group, exactly one primary
 * - sidebar sections: pinned -> recent -> groups
 */
export const SCHEMA_VERSION = 2;

export const MAX_FOLDERS = 16;
export const MAX_GROUP_NAME_WIDTH = 32;

/** Characters that may not appear in a group name (directory-name safety rules). */
export const ILLEGAL_NAME_CHARS = /[\\/:*?"<>|]/;

/** Windows reserved device names. Only enforced by the strict (directory-naming) path. */
export const RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

export const SECTION_KEYS = ['pinned', 'recent', 'groups'];

/** Hard ceiling for task worktrees (docs §6.5). Reaching it disables the switch. */
export const DEFAULT_WORKTREE_LIMIT = 50;
export const MIN_WORKTREE_LIMIT = 1;
export const MAX_WORKTREE_LIMIT = 200;

/**
 * Live-task ceiling (docs §3.15).
 *
 * WorkBuddy 5.14.1 ships the *dialog* (`conversation.maxSessions.dialog.*`, one 「知道了」 button)
 * but no visible trigger and no ceiling constant anywhere in the bundle — `openMaxSessionsDialog`
 * is defined, passed down through `useConversationSessionActionsValue`, and never called. The
 * value is almost certainly server-side or feature-flagged off; either way it is **not**
 * recoverable from this build, so the number below is OpenBuddy's own choice, not a copy.
 *
 * 500 is deliberately far above any realistic hand-made sidebar: the guard exists to stop a
 * runaway script from ballooning `openbuddy.json`, not to make ordinary use feel constrained.
 * Archived tasks are excluded from the count (see the create route).
 *
 * `OPENBUDDY_MAX_SESSIONS` overrides it so the ceiling can be exercised end to end without
 * planting hundreds of rows; only a positive integer is honoured, anything else keeps the default.
 */
export const MAX_SESSIONS = (() => {
  const raw = Number.parseInt(process.env.OPENBUDDY_MAX_SESSIONS ?? '', 10);
  return Number.isInteger(raw) && raw > 0 ? raw : 500;
})();

/**
 * Cap on remembered "failure already looked at" ids (docs §3.12.7).
 *
 * WorkBuddy's `ME = 500` in `useFailedSeenIds`, and `normalizeIds` keeps the **tail** when
 * trimming, i.e. the most recent acknowledgements. The cap matters because the set is never
 * emptied on its own — without it the sidebar state would grow with every failure ever seen.
 */
export const MAX_FAILED_SEEN_IDS = 500;

/**
 * Session lifecycle status (docs §3.10). This is the data source for the status filter, so the
 * values must stay aligned with the filter's buckets in `web/src/sidebar-filter.ts`.
 *
 * `planning` is its own value *and* belongs to the "working" family, mirroring WorkBuddy's
 * `statusFilterBuckets` (which returns {status} ∪ workingFamily).
 */
export const SESSION_STATUSES = ['pending', 'working', 'planning', 'completed', 'failed'];

/** Statuses that also count as "in progress" for filtering. */
export const WORKING_FAMILY = ['working', 'planning', 'running', 'connecting'];

export function normalizeSessionStatus(raw) {
  const value = String(raw ?? '').trim().toLowerCase();
  // A kernel that died or errored reads as "failed" to the user; it should not be its own bucket.
  if (value === 'terminated' || value === 'error' || value === 'stopped') return 'failed';
  if (value === 'running' || value === 'connecting') return 'working';
  return SESSION_STATUSES.includes(value) ? value : 'pending';
}

/**
 * "Not settled yet", so a batch action must leave the task alone (docs §3.11).
 *
 * WorkBuddy also counts `pending` here, but its `pending` means "queued to run". In OpenBuddy
 * `pending` is the status a task is born with and keeps until its first turn, so copying that
 * rule literally would make brand-new tasks permanently un-batchable — they can be neither
 * archived nor deleted. `pending` is therefore settled here, and a live run is detected through
 * `runs.isRunning()` instead.
 *
 * Mirrors `IN_FLIGHT` in `web/src/sidebar-batch.ts`; both sides must agree or the server rejects
 * rows the UI let the user pick.
 */
export const IN_FLIGHT_STATUSES = ['working', 'planning'];

export function isInFlightStatus(raw) {
  return IN_FLIGHT_STATUSES.includes(normalizeSessionStatus(raw));
}

export const DEFAULT_SIDEBAR = () => ({
  groupSortMode: 'updatedAt',
  hideOtherSectionsInRecent: true,
  sectionOrder: [...SECTION_KEYS],
  /** Failure ids the user has already looked at; suppresses the failed flag (§3.12.7). */
  failedSeenIds: [],
});

export const EMPTY_STATE = () => ({
  version: SCHEMA_VERSION,
  settings: { defaultHarnessId: 'omp', sidebar: DEFAULT_SIDEBAR(), worktreeRoot: null, worktreeLimit: DEFAULT_WORKTREE_LIMIT },
  projects: [],
  sessions: [],
});

/**
 * Normalize worktree settings.
 *
 * `worktreeRoot` is `null` when the user has not overridden the default (`~/WorkBuddy/Worktrees`),
 * so the default keeps following the home directory instead of being frozen at first launch.
 */
export function normalizeWorktreeSettings(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const root = typeof input.worktreeRoot === 'string' ? input.worktreeRoot.trim() : '';
  const limit = Number(input.worktreeLimit);
  return {
    worktreeRoot: root || null,
    worktreeLimit:
      Number.isFinite(limit) && limit >= MIN_WORKTREE_LIMIT
        ? Math.min(MAX_WORKTREE_LIMIT, Math.round(limit))
        : DEFAULT_WORKTREE_LIMIT,
  };
}

/** Compare key for folder paths: case-insensitive on Windows, tolerant of separators. */
export function folderKey(rawPath) {
  const resolved = path.resolve(String(rawPath ?? ''));
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

/**
 * Name width in "width units": ASCII counts 1, everything else counts 2.
 * Matches WorkBuddy's 32-unit limit (32 ASCII chars, or 16 CJK chars).
 */
export function nameWidth(value) {
  let width = 0;
  for (const ch of Array.from(String(value ?? ''))) {
    width += ch.codePointAt(0) <= 0x7f ? 1 : 2;
  }
  return width;
}

/** Cut a name down to `max` width units without splitting surrogate pairs. */
export function truncateByNameWidth(value, max = MAX_GROUP_NAME_WIDTH) {
  let width = 0;
  const out = [];
  for (const ch of Array.from(String(value ?? ''))) {
    const w = ch.codePointAt(0) <= 0x7f ? 1 : 2;
    if (width + w > max) break;
    width += w;
    out.push(ch);
  }
  return out.join('');
}

/**
 * Validate a group name.
 *
 * `strict` additionally rejects Windows reserved device names. OpenBuddy group names are
 * pure display names (they never become real directories), so the strict rule is opt-in;
 * enabling it by default would let the editor accept a name that quick-rename then rejects.
 *
 * @returns {{ ok: boolean, name: string, reason: string|null, message: string|null }}
 */
export function validateGroupName(raw, { siblings = [], excludeId = null, strict = false } = {}) {
  const source = String(raw ?? '');
  const name = source.trim();

  if (!name) return fail('empty', '分组名称不能为空');
  if (ILLEGAL_NAME_CHARS.test(name)) {
    return fail('illegal', '名称不能包含 \\ / : * ? " < > |');
  }
  if (nameWidth(name) > MAX_GROUP_NAME_WIDTH) {
    return fail('too_long', '分组名称超出字数上限');
  }
  if (strict && RESERVED_NAMES.test(name)) {
    return fail('reserved', '该名称为系统保留名，请换一个');
  }

  const duplicate = (siblings || []).some(
    (item) => item && item.id !== excludeId && String(item.name ?? '').trim() === name,
  );
  if (duplicate) return fail('duplicate', '已存在同名分组，请换一个');

  return { ok: true, name, reason: null, message: null };

  function fail(reason, message) {
    return { ok: false, name, reason, message };
  }
}

/**
 * Normalize a folders list: dedupe, clamp to MAX_FOLDERS, and guarantee exactly one primary.
 * Returns `[]` when there is no usable path, letting callers decide whether that is an error.
 */
export function normalizeFolders(rawFolders, { legacyPath = null } = {}) {
  const input = Array.isArray(rawFolders) ? rawFolders : [];
  const seen = new Set();
  const folders = [];

  for (const entry of input) {
    if (folders.length >= MAX_FOLDERS) break;
    const entryPath = typeof entry === 'string' ? entry : entry?.path;
    const trimmed = String(entryPath ?? '').trim();
    if (!trimmed) continue;
    const key = folderKey(trimmed);
    if (seen.has(key)) continue;
    seen.add(key);
    folders.push({
      path: trimmed,
      primary: Boolean(typeof entry === 'object' && entry ? entry.primary : false),
      displayName: typeof entry === 'object' && entry?.displayName ? String(entry.displayName) : null,
    });
  }

  // Legacy records carry only `path`; treat it as the single folder.
  if (folders.length === 0 && legacyPath) {
    const trimmed = String(legacyPath).trim();
    if (trimmed) folders.push({ path: trimmed, primary: true, displayName: null });
  }

  if (folders.length > 0) {
    const primaryIndex = folders.findIndex((f) => f.primary);
    const keep = primaryIndex >= 0 ? primaryIndex : 0;
    folders.forEach((folder, index) => {
      folder.primary = index === keep;
    });
  }

  return folders;
}

/** The primary folder path, falling back to the legacy `path` field. */
export function primaryFolderPath(project) {
  if (!project) return null;
  const folders = Array.isArray(project.folders) ? project.folders : [];
  const primary = folders.find((f) => f?.primary) || folders[0];
  return primary?.path || project.path || null;
}

/**
 * Normalize a session's worktree record (docs §7.4).
 *
 * It is stored on the session — not in a localStorage side map like WorkBuddy — because clearing
 * browser storage must never make a worktree task fall out of its group.
 *
 * @returns {{ sourceCwd: string, worktreePath: string, taskBranch: string, baseBranch: string }|null}
 */
export function normalizeWorktreeInfo(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const sourceCwd = String(raw.sourceCwd ?? '').trim();
  const worktreePath = String(raw.worktreePath ?? '').trim();
  const taskBranch = String(raw.taskBranch ?? '').trim();
  // All three are load-bearing: without sourceCwd the task loses its group anchor, without
  // worktreePath the kernel has nowhere to run.
  if (!sourceCwd || !worktreePath || !taskBranch) return null;
  return {
    sourceCwd,
    worktreePath,
    taskBranch,
    baseBranch: String(raw.baseBranch ?? '').trim(),
  };
}

export function normalizeSidebar(raw) {
  const defaults = DEFAULT_SIDEBAR();
  const input = raw && typeof raw === 'object' ? raw : {};
  const order = Array.isArray(input.sectionOrder)
    ? input.sectionOrder.filter((key) => SECTION_KEYS.includes(key))
    : [];
  // Keep only known keys, drop duplicates, then append anything missing so no section is lost.
  const deduped = [];
  for (const key of order) if (!deduped.includes(key)) deduped.push(key);
  for (const key of SECTION_KEYS) if (!deduped.includes(key)) deduped.push(key);

  /**
   * `pinned` is not reorderable (docs §3.14), and the sidebar renders this array as-is, so the
   * invariant has to be enforced *here* — the client normalizes its own writes, but a hand-edited
   * state file or a stale client must not be able to drop the pinned section into the middle.
   */
  const pinnedFirst = ['pinned', ...deduped.filter((key) => key !== 'pinned')];

  return {
    groupSortMode: input.groupSortMode === 'manual' ? 'manual' : defaults.groupSortMode,
    hideOtherSectionsInRecent:
      typeof input.hideOtherSectionsInRecent === 'boolean'
        ? input.hideOtherSectionsInRecent
        : defaults.hideOtherSectionsInRecent,
    sectionOrder: pinnedFirst,
    /**
     * Kept as-is apart from shape checks. Capping happens in `store.setFailedSeenIds`, on write:
     * trimming on every read would silently drop entries from a set the user never edited.
     */
    failedSeenIds: Array.isArray(input.failedSeenIds)
      ? input.failedSeenIds.filter((id) => typeof id === 'string' && id)
      : [],
  };
}

/**
 * Pure v1 -> v2 migration.
 *
 * Guarantees (see docs §2.3):
 * 1. `sortOrder` reproduces the *current* visual order (newest `createdAt` first), so nothing
 *    appears to jump after upgrading.
 * 2. Every session keeps its `projectId`; nothing silently falls into the "recent" bucket.
 * 3. `cwd` is backfilled from the owning project so sessions can run without a group later.
 * 4. Idempotent: running it on an already-v2 state produces the same shape.
 *
 * @returns {{ state: object, migrated: boolean, reason: string|null }}
 */
export function migrateStateToV2(parsed) {
  const source = parsed && typeof parsed === 'object' ? parsed : {};
  const migrated = source.version !== SCHEMA_VERSION;

  const projectsRaw = Array.isArray(source.projects) ? source.projects : [];
  const sessionsRaw = Array.isArray(source.sessions) ? source.sessions : [];

  // Reproduce the pre-upgrade visual order: createdAt DESC, ties broken by original position
  // (the UI used a stable sort, so equal timestamps kept insertion order).
  const ordered = projectsRaw
    .map((project, index) => ({ project, index }))
    .sort((a, b) => {
      const byTime = String(b.project?.createdAt ?? '').localeCompare(String(a.project?.createdAt ?? ''));
      return byTime !== 0 ? byTime : a.index - b.index;
    });

  const sortOrderById = new Map();
  ordered.forEach(({ project }, index) => {
    if (project?.id) sortOrderById.set(project.id, index);
  });

  const projects = projectsRaw
    .filter((project) => project && typeof project === 'object' && project.id)
    .map((project) => {
      const folders = normalizeFolders(project.folders, { legacyPath: project.path });
      const primary = primaryFolderPath({ ...project, folders });
      return {
        ...project,
        name: String(project.name ?? '').trim() || (primary ? path.basename(primary) : '未命名分组'),
        path: primary ?? project.path ?? '',
        folders,
        pinned: Boolean(project.pinned),
        pinOrder: Number.isFinite(project.pinOrder) ? project.pinOrder : null,
        // An explicit sortOrder (v2 → v2) always wins; only v1 records need the visual order
        // reconstructed from `createdAt`, otherwise a manual ordering would be flattened.
        sortOrder: Number.isFinite(project.sortOrder) ? Number(project.sortOrder) : sortOrderById.get(project.id) ?? 0,
        sourceKind: project.sourceKind === 'seed' ? 'seed' : 'user',
        lastActivityAt: project.lastActivityAt ?? project.updatedAt ?? project.createdAt ?? null,
        createdAt: project.createdAt ?? new Date(0).toISOString(),
        updatedAt: project.updatedAt ?? project.createdAt ?? new Date(0).toISOString(),
      };
    });

  const projectById = new Map(projects.map((project) => [project.id, project]));

  const sessions = sessionsRaw
    .filter((session) => session && typeof session === 'object' && session.id)
    .filter((session) => !session.temporary)
    .map((session) => {
      const owner = session.projectId ? projectById.get(session.projectId) : null;
      // A dangling projectId would hide the session from every section; clear it so the task
      // surfaces in "recent" instead of disappearing.
      const projectId = owner ? session.projectId : null;
      const fallbackCwd = owner ? primaryFolderPath(owner) : null;
      const worktree = normalizeWorktreeInfo(session.worktree);
      // The `...session` spread carries a stale `needsContext` along from a data file written by
      // an older build; the field is gone from the model, so drop it explicitly instead of letting
      // an unknown key ride through every read.
      const { needsContext: _legacyNeedsContext, ...rest } = session;
      return {
        model: null,
        handle: null,
        messages: [],
        ...rest,
        projectId,
        status: normalizeSessionStatus(session.status),
        // A worktree task always runs in its own checkout, even if `cwd` was edited by hand.
        cwd: worktree?.worktreePath || session.cwd || fallbackCwd || null,
        worktree,
        pinned: Boolean(session.pinned),
        pinOrder: Number.isFinite(session.pinOrder) ? session.pinOrder : null,
        archivedAt: session.archivedAt ?? null,
        createdAt: session.createdAt ?? new Date(0).toISOString(),
        updatedAt: session.updatedAt ?? session.createdAt ?? new Date(0).toISOString(),
      };
    });

  // Backfill project activity from the newest surviving session so `updatedAt` sorting has a
  // meaningful value on first paint.
  for (const session of sessions) {
    if (!session.projectId) continue;
    const project = projectById.get(session.projectId);
    if (!project) continue;
    if (!project.lastActivityAt || String(session.updatedAt) > String(project.lastActivityAt)) {
      project.lastActivityAt = session.updatedAt;
    }
  }

  const settingsRaw = source.settings && typeof source.settings === 'object' ? source.settings : {};

  return {
    state: {
      version: SCHEMA_VERSION,
      settings: {
        defaultHarnessId: String(settingsRaw.defaultHarnessId || 'omp'),
        sidebar: normalizeSidebar(settingsRaw.sidebar),
        ...normalizeWorktreeSettings(settingsRaw),
      },
      projects,
      sessions,
    },
    migrated,
    reason: migrated ? `schema v${source.version ?? 1} -> v${SCHEMA_VERSION}` : null,
  };
}
