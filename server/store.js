import fs from 'node:fs';
import path from 'node:path';
import { HttpError, newId, nowIso } from './util.js';
import {
  EMPTY_STATE,
  MAX_FAILED_SEEN_IDS,
  MAX_FOLDERS,
  SCHEMA_VERSION,
  folderKey,
  migrateStateToV2,
  normalizeFolders,
  normalizeSidebar,
  normalizeSessionStatus,
  normalizeWorktreeInfo,
  normalizeWorktreeSettings,
  primaryFolderPath,
  validateGroupName,
} from './schema.js';

function asString(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

function backupStamp() {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

/**
 * Single-file JSON store. Small enough for a local-first MVP, zero native dependencies,
 * and easy to inspect or back up. Writes are atomic (tmp file + rename).
 *
 * Schema v2 adds group folders, pinning, manual ordering and ungrouped sessions
 * (`projectId: null`). See docs/PROJECT_GROUP_ALIGNMENT.md §2.
 */
export class Store {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'openbuddy.json');
    /** Set when a v1 file could not be migrated safely: state stays in memory, disk untouched. */
    this.readOnly = false;
    this.migration = { migrated: false, reason: null, backupPath: null };
    this.state = this.#load();
    this.persistTimer = null;
  }

  #load() {
    let raw;
    try {
      if (!fs.existsSync(this.file)) return EMPTY_STATE();
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (error) {
      console.warn(`[store] 无法读取数据文件：${error.message}`);
      this.readOnly = true;
      return EMPTY_STATE();
    }

    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (error) {
      // Never destroy a corrupt file silently: keep it aside and start clean.
      try {
        const backup = `${this.file}.corrupt-${Date.now()}`;
        fs.renameSync(this.file, backup);
        console.warn(`[store] 数据文件损坏，已备份到 ${backup}：${error.message}`);
      } catch {
        console.warn(`[store] 数据文件损坏且无法备份：${error.message}`);
        this.readOnly = true;
      }
      return EMPTY_STATE();
    }

    const { state, migrated, reason } = migrateStateToV2(parsed);

    if (!migrated) {
      this.migration = { migrated: false, reason: null, backupPath: null };
      return state;
    }

    // v1 -> v2: back up before the first write. If the backup fails we keep the migrated state
    // in memory but refuse to persist, so the user's original file is never overwritten.
    const backupPath = `${this.file}.v1-backup-${backupStamp()}`;
    try {
      fs.copyFileSync(this.file, backupPath);
    } catch (error) {
      console.warn(`[store] 迁移备份失败，已切换到只读模式：${error.message}`);
      this.readOnly = true;
      this.migration = { migrated: true, reason, backupPath: null };
      return state;
    }

    this.migration = { migrated: true, reason, backupPath };
    try {
      this.#writeAtomically(state);
      console.log(`[store] 数据结构升级完成（${reason}），原文件已备份到 ${backupPath}`);
    } catch (error) {
      console.warn(`[store] 迁移写盘失败，已切换到只读模式：${error.message}`);
      this.readOnly = true;
    }
    return state;
  }

  #writeAtomically(state) {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
  }

  persist() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    if (this.readOnly) {
      console.warn('[store] 当前为只读模式（迁移未能安全落盘），本次修改不会写入磁盘');
      return;
    }
    this.#writeAtomically(this.state);
  }

  /** Throttle writes while tokens stream; critical mutations call persist() directly. */
  schedulePersist(delayMs = 350) {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      try {
        this.persist();
      } catch (error) {
        console.warn(`[store] 延迟写入失败：${error.message}`);
      }
    }, delayMs);
    this.persistTimer.unref?.();
  }

  close() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
  }

  // ---------- Projects (groups) ----------

  /**
   * Manual order is the stored order; `updatedAt` mode is resolved by the caller (sidebar) so
   * the store stays a dumb, predictable container.
   */
  listProjects() {
    return [...this.state.projects].sort((a, b) => {
      const bySort = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      return bySort !== 0 ? bySort : String(a.createdAt).localeCompare(String(b.createdAt));
    });
  }

  getProject(id) {
    if (!id) return null;
    return this.state.projects.find((p) => p.id === id) || null;
  }

  /**
   * Group names must be unique (case-sensitive, like WorkBuddy).
   *
   * `strict: false` is deliberate: decision D was the *union* of both rename paths, i.e.
   * width <= 32 plus illegal characters. OpenBuddy names are pure display names that never
   * become real directories, so rejecting `con`/`aux` would only surprise users.
   */
  #assertGroupName(name, excludeId = null) {
    const result = validateGroupName(name, { siblings: this.state.projects, excludeId, strict: false });
    if (!result.ok) {
      throw new HttpError(result.reason === 'duplicate' ? 409 : 400, result.message);
    }
    return result.name;
  }

  #nextSortOrder() {
    const max = this.state.projects.reduce((acc, p) => Math.max(acc, Number(p.sortOrder) || 0), -1);
    return max + 1;
  }

  /**
   * Every pinned item as one ordered list, because the pinned section mixes groups and tasks
   * (docs §3.6). `kind` disambiguates identical ids across the two collections.
   */
  #pinnedOrder() {
    return [
      ...this.state.projects
        .filter((p) => p.pinned)
        .map((p) => ({ kind: 'group', id: p.id, pinOrder: Number.isFinite(p.pinOrder) ? Number(p.pinOrder) : null })),
      ...this.state.sessions
        .filter((s) => s.pinned)
        .map((s) => ({ kind: 'task', id: s.id, pinOrder: Number.isFinite(s.pinOrder) ? Number(s.pinOrder) : null })),
    ];
  }

  /**
   * Re-number every pinned item to 0..n-1 in list order. Renumbering keeps the values dense,
   * so later inserts never need to find a gap.
   */
  #applyPinnedOrder(order) {
    order.forEach((entry, index) => {
      const target = entry.kind === 'group' ? this.getProject(entry.id) : this.getSession(entry.id);
      if (target) target.pinOrder = index;
    });
  }

  #resolvePinnedTarget(kind, id) {
    return kind === 'group' ? this.getProject(id) : this.getSession(id);
  }

  /**
   * Pin or unpin a group/task.
   *
   * `beforeKey` is a `"group:<id>"` / `"task:<id>"` key from the client's current list; when
   * given, the item is inserted right before it, otherwise it lands at the end. Appending is the
   * common case, so a missing `beforeKey` is not an error.
   */
  setPinned(kind, id, pinned, beforeKey = null) {
    const label = kind === 'group' ? '分组' : '任务';
    const target = this.#resolvePinnedTarget(kind, id);
    if (!target) throw new HttpError(404, `${label}不存在`);

    const others = this.#pinnedOrder()
      .filter((entry) => !(entry.kind === kind && entry.id === id))
      .sort((a, b) => {
        const av = a.pinOrder ?? Number.MAX_SAFE_INTEGER;
        const bv = b.pinOrder ?? Number.MAX_SAFE_INTEGER;
        return av !== bv ? av - bv : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });

    if (!pinned) {
      target.pinned = false;
      target.pinOrder = null;
      this.#applyPinnedOrder(others);
      this.persist();
      return target;
    }

    target.pinned = true;
    const index = beforeKey ? others.findIndex((entry) => `${entry.kind}:${entry.id}` === beforeKey) : -1;
    const next = [...others];
    next.splice(index >= 0 ? index : next.length, 0, { kind, id, pinOrder: null });
    this.#applyPinnedOrder(next);
    this.persist();
    return target;
  }

  /** Explicit reorder of the mixed pinned list; unknown entries are ignored. */
  reorderPinned(keys = []) {
    const current = this.#pinnedOrder();
    const byKey = new Map(current.map((entry) => [`${entry.kind}:${entry.id}`, entry]));
    const ordered = [];
    for (const key of keys) {
      const entry = byKey.get(String(key));
      if (!entry) continue;
      ordered.push(entry);
      byKey.delete(String(key));
    }
    // Anything the client did not mention keeps its relative order at the end.
    for (const entry of current) {
      if (byKey.has(`${entry.kind}:${entry.id}`)) ordered.push(entry);
    }
    this.#applyPinnedOrder(ordered);
    this.persist();
    return ordered.map((entry, index) => ({ ...entry, pinOrder: index }));
  }

  createProject({ name, projectPath, folders } = {}) {
    const normalized = normalizeFolders(folders, { legacyPath: projectPath });
    if (normalized.length === 0) throw new HttpError(400, '请至少关联一个文件夹');

    const primary = primaryFolderPath({ folders: normalized });
    const duplicate = this.state.projects.find((p) => folderKey(primaryFolderPath(p)) === folderKey(primary));
    if (duplicate) throw new HttpError(409, `该目录已作为分组「${duplicate.name}」存在`);

    const now = nowIso();
    const project = {
      id: newId('prj'),
      name: this.#assertGroupName(asString(name, 120) || path.basename(primary) || primary),
      path: primary,
      folders: normalized,
      pinned: false,
      pinOrder: null,
      sortOrder: this.#nextSortOrder(),
      sourceKind: 'user',
      lastActivityAt: now,
      createdAt: now,
      updatedAt: now,
    };
    this.state.projects.push(project);
    this.persist();
    return project;
  }

  updateProject(id, patch = {}) {
    const project = this.getProject(id);
    if (!project) throw new HttpError(404, '分组不存在');

    if (patch.name !== undefined) {
      project.name = this.#assertGroupName(patch.name, project.id);
    }

    if (patch.folders !== undefined) {
      const normalized = normalizeFolders(patch.folders, { legacyPath: project.path });
      if (normalized.length === 0) throw new HttpError(400, '请至少关联一个文件夹');
      const primary = primaryFolderPath({ folders: normalized });
      const conflict = this.state.projects.find(
        (p) => p.id !== project.id && folderKey(primaryFolderPath(p)) === folderKey(primary),
      );
      if (conflict) throw new HttpError(409, `该文件夹已作为分组「${conflict.name}」存在`);
      project.folders = normalized;
      // `path` mirrors the primary folder so every existing workspace endpoint keeps working.
      project.path = primary;
    }

    if (patch.pinned !== undefined) {
      // Route through setPinned so the mixed pinned list stays densely numbered; a raw flag
      // assignment would give this group a pinOrder without renumbering its neighbours.
      this.setPinned('group', project.id, Boolean(patch.pinned));
    }

    if (patch.sortOrder !== undefined && Number.isFinite(Number(patch.sortOrder))) {
      project.sortOrder = Number(patch.sortOrder);
    }

    project.updatedAt = nowIso();
    this.persist();
    return project;
  }

  /**
   * Persist a manual order. Only the ids that exist are applied; unknown ids are ignored so a
   * stale client cannot wipe the ordering.
   */
  reorderProjects(ids = []) {
    const positions = new Map();
    ids.forEach((id, index) => {
      if (typeof id === 'string') positions.set(id, index);
    });
    if (positions.size === 0) return this.listProjects();

    const ordered = this.state.projects.filter((p) => positions.has(p.id));
    let cursor = positions.size;
    for (const project of ordered) project.sortOrder = positions.get(project.id);
    for (const project of this.state.projects) {
      if (!positions.has(project.id)) project.sortOrder = cursor++;
    }
    this.persist();
    return this.listProjects();
  }

  setProjectPinned(id, pinned) {
    return this.updateProject(id, { pinned });
  }

  /**
   * Freeze the *current* visual order into `sortOrder` before switching to manual mode.
   *
   * Without this the list jumps the moment the mode flips: `updatedAt` mode sorts by
   * `lastActivityAt`, while manual mode sorts by `sortOrder` — which still holds whatever the v2
   * migration computed. The user asked to "keep dragging", not to "shuffle everything".
   *
   * `visibleIds` is the order the client is actually rendering (it knows about the filter and the
   * active settings), so it is authoritative; anything it does not mention keeps trailing in its
   * previous relative order.
   */
  freezeGroupOrder(visibleIds = []) {
    const seen = new Set();
    const next = [];
    for (const id of visibleIds) {
      if (typeof id !== 'string' || seen.has(id)) continue;
      if (!this.getProject(id)) continue;
      seen.add(id);
      next.push(id);
    }
    // Preserve the previous manual order for the tail so ids the client omitted are not shuffled.
    for (const project of this.listProjects()) {
      if (!seen.has(project.id)) next.push(project.id);
    }
    return this.reorderProjects(next);
  }

  /**
   * Remove a group.
   *
   * Two semantics, both non-destructive to local files:
   * - `deleteSessions: true`  -> the group and its sessions are deleted (legacy behaviour)
   * - `deleteSessions: false` -> the group disappears, sessions survive with `projectId: null`
   *   so they land in the "recent" section (WorkBuddy's default). Callers must only use this
   *   once the recent section exists, otherwise the tasks become invisible in the UI.
   */
  removeProject(id, { deleteSessions = true } = {}) {
    const project = this.getProject(id);
    if (!project) throw new HttpError(404, '分组不存在');

    const owned = this.state.sessions.filter((s) => s.projectId === id);
    const sessionIds = owned.map((s) => s.id);

    // Detach sessions so they survive in the "recent" section. `cwd` is intentionally left
    // untouched: it remains the folder the kernel actually ran in, and worktree tasks must keep
    // pointing at their own worktree path.
    const detachedSessionIds = [];
    if (!deleteSessions) {
      for (const session of owned) {
        session.projectId = null;
        detachedSessionIds.push(session.id);
      }
    }

    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    if (deleteSessions) {
      this.state.sessions = this.state.sessions.filter((s) => s.projectId !== id);
    }
    this.persist();
    return { projectId: id, sessionIds, detachedSessionIds, sessionsDeleted: deleteSessions };
  }

  /** Keep-alive alias for the legacy delete route. */
  deleteProject(id) {
    return this.removeProject(id, { deleteSessions: true });
  }

  touchProjectActivity(projectId, iso = nowIso()) {
    const project = this.getProject(projectId);
    if (!project) return null;
    if (!project.lastActivityAt || String(iso) >= String(project.lastActivityAt)) {
      project.lastActivityAt = iso;
    }
    return project;
  }

  // ---------- Settings ----------

  get sidebarSettings() {
    return normalizeSidebar(this.state.settings?.sidebar);
  }

  updateSidebarSettings(patch = {}) {
    const next = normalizeSidebar({ ...this.sidebarSettings, ...patch });
    this.state.settings.sidebar = next;
    this.persist();
    return next;
  }

  get worktreeSettings() {
    return normalizeWorktreeSettings(this.state.settings);
  }

  updateWorktreeSettings(patch = {}) {
    const next = normalizeWorktreeSettings({ ...this.worktreeSettings, ...patch });
    this.state.settings.worktreeRoot = next.worktreeRoot;
    this.state.settings.worktreeLimit = next.worktreeLimit;
    this.persist();
    return next;
  }

  // ---------- Sessions ----------

  listSessions() {
    return [...this.state.sessions].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  /**
   * Sessions that count against the live-task ceiling (docs §3.15).
   *
   * Archived sessions are excluded on purpose: archive is the documented escape hatch the limit
   * dialog itself recommends, so counting them would leave the user with *no* way out short of
   * permanent deletion.
   */
  countActiveSessions() {
    return this.state.sessions.filter((session) => !session.archivedAt).length;
  }

  getSession(id) {
    return this.state.sessions.find((s) => s.id === id) || null;
  }

  /**
   * Resolve the working directory for a session: an explicit `cwd` (worktree) wins, then the
   * owning project's primary folder.
   */
  resolveSessionCwd(session) {
    if (!session) return null;
    if (session.worktree?.worktreePath) return session.worktree.worktreePath;
    if (session.cwd) return session.cwd;
    const project = this.getProject(session.projectId);
    return project ? primaryFolderPath(project) : null;
  }

  /**
   * The directory a task *belongs to* for grouping purposes (docs §6.3).
   *
   * A worktree task runs in `.../Worktrees/<repo>/<name>`, which belongs to none of the group's
   * folders — anchoring on it would drop the task into "最近". `sourceCwd` is the original primary
   * folder and never changes when the task is moved.
   */
  resolveOwnerCwd(session) {
    if (!session) return null;
    return session.worktree?.sourceCwd || this.resolveSessionCwd(session);
  }

  /** Every worktree task across all groups (drives the count/limit check). */
  listWorktreeSessions() {
    return this.state.sessions.filter((session) => Boolean(session.worktree?.worktreePath));
  }

  createSession({
    projectId = null,
    harnessId,
    model = null,
    handle = null,
    temporary = false,
    cwd = null,
    worktree = null,
  } = {}) {
    const project = projectId ? this.getProject(projectId) : null;
    if (projectId && !project) throw new HttpError(404, '分组不存在');

    const info = normalizeWorktreeInfo(worktree);
    const now = nowIso();
    const session = {
      id: newId('ses'),
      projectId: project ? project.id : null,
      title: '新会话',
      harnessId,
      model: model || null,
      handle: handle || null,
      handleConfirmed: false,
      needsContext: false,
      temporary: Boolean(temporary),
      // Lifecycle status drives the status filter (docs §3.10); a fresh task has not run yet.
      status: 'pending',
      // `worktreePath` is authoritative: the kernel must start inside the checkout.
      cwd: info?.worktreePath || cwd || (project ? primaryFolderPath(project) : null),
      worktree: info,
      pinned: false,
      pinOrder: null,
      archivedAt: null,
      // No unread flag yet: a task the user just created is not "new to them".
      unread: false,
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.state.sessions.push(session);
    if (project) {
      project.updatedAt = now;
      project.lastActivityAt = now;
    }
    this.persist();
    return session;
  }

  /** Lightweight session shape for live updates (no transcript payload). */
  sessionMeta(session) {
    return {
      id: session.id,
      projectId: session.projectId ?? null,
      title: session.title,
      harnessId: session.harnessId,
      model: session.model || null,
      status: normalizeSessionStatus(session.status),
      needsContext: Boolean(session.needsContext),
      temporary: Boolean(session.temporary),
      cwd: session.cwd ?? null,
      worktree: session.worktree ?? null,
      pinned: Boolean(session.pinned),
      pinOrder: session.pinOrder ?? null,
      archivedAt: session.archivedAt ?? null,
      unread: Boolean(session.unread),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    };
  }

  updateSession(id, patch = {}) {
    const session = this.getSession(id);
    if (!session) throw new HttpError(404, '会话不存在');

    if (patch.title !== undefined) {
      const title = asString(patch.title, 80);
      if (!title) throw new HttpError(400, '会话标题不能为空');
      session.title = title;
    }
    if (patch.model !== undefined) {
      const model = asString(patch.model, 120);
      session.model = model || null;
    }
    if (patch.cwd !== undefined) {
      session.cwd = patch.cwd ? String(patch.cwd) : null;
    }
    if (patch.pinned !== undefined) {
      this.setPinned('task', session.id, Boolean(patch.pinned));
    }
    if (patch.projectId !== undefined) {
      this.#moveSessionToProject(session, patch.projectId);
    }

    session.updatedAt = nowIso();
    if (session.projectId) this.touchProjectActivity(session.projectId, session.updatedAt);
    this.persist();
    return session;
  }

  /** Explicit "move to group" action; `null` detaches the session into "recent". */
  setSessionProject(sessionId, projectId) {
    const session = this.getSession(sessionId);
    if (!session) throw new HttpError(404, '会话不存在');
    this.#moveSessionToProject(session, projectId);
    session.updatedAt = nowIso();
    if (session.projectId) this.touchProjectActivity(session.projectId, session.updatedAt);
    this.persist();
    return session;
  }

  /**
   * Move a task between groups (`null` detaches it into "recent").
   *
   * `cwd` is deliberately NOT rewritten (docs §5): the group's folder set only decides the default
   * directory for *new* tasks and where artifacts prefer to land. Silently repointing a running
   * task at another folder would make the user think their files moved.
   */
  #moveSessionToProject(session, projectId) {
    const target = projectId ? this.getProject(projectId) : null;
    if (projectId && !target) throw new HttpError(404, '目标分组不存在');
    session.projectId = target ? target.id : null;
  }

  setSessionPinned(id, pinned) {
    return this.updateSession(id, { pinned });
  }

  deleteSession(id) {
    const session = this.getSession(id);
    if (!session) throw new HttpError(404, '会话不存在');
    this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
    this.persist();
    return { sessionId: id, projectId: session.projectId ?? null };
  }

  /**
   * Archive or restore a task (docs §3.11). An archived task leaves every sidebar section but
   * keeps its transcript, so restoring is lossless.
   *
   * `updatedAt` is deliberately left alone: archiving is not activity, and bumping it would make
   * a restored task jump to the top of its group as if it had just run.
   */
  setSessionArchived(id, archived) {
    const session = this.getSession(id);
    if (!session) throw new HttpError(404, '会话不存在');
    session.archivedAt = archived ? session.archivedAt || nowIso() : null;
    this.persist();
    return session;
  }

  /**
   * Update the lifecycle status used by the status filter (docs §3.10).
   * Returns the new value so callers can decide whether to publish a `session:updated` event.
   */
  setSessionStatus(id, status) {
    const session = this.getSession(id);
    if (!session) return null;
    const next = normalizeSessionStatus(status);
    if (normalizeSessionStatus(session.status) === next) return next;
    session.status = next;
    return next;
  }

  /**
   * Unread flag (docs §3.12.7).
   *
   * Deliberately does **not** touch `updatedAt`: marking a task read is not activity, and bumping
   * the timestamp would reorder the sidebar on a mere click. `setSessionArchived` follows the same
   * rule for the same reason.
   */
  setSessionUnread(id, unread) {
    const session = this.getSession(id);
    if (!session) throw new HttpError(404, '会话不存在');
    session.unread = Boolean(unread);
    this.persist();
    return session;
  }

  // ---------- Failed-seen ids (docs §3.12.7) ----------

  failedSeenIds() {
    const list = this.state.settings?.sidebar?.failedSeenIds;
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string' && id) : [];
  }

  /**
   * Replace the whole set.
   *
   * WorkBuddy caps it at 500 and keeps the **newest** entries (`normalizeIds` slices from the end),
   * so an unbounded history cannot grow forever while the most recent acknowledgements survive.
   * Duplicates and non-strings are dropped here for the same reason: a corrupted value must not be
   * able to make the sidebar's failed flags permanent.
   */
  setFailedSeenIds(ids) {
    const seen = new Set();
    const list = [];
    for (const raw of ids) {
      const id = typeof raw === 'string' ? raw.trim() : '';
      if (!id || seen.has(id)) continue;
      seen.add(id);
      list.push(id);
    }
    const capped = list.length > MAX_FAILED_SEEN_IDS ? list.slice(list.length - MAX_FAILED_SEEN_IDS) : list;
    this.state.settings.sidebar.failedSeenIds = capped;
    this.persist();
    return capped;
  }
}

export { SCHEMA_VERSION, MAX_FOLDERS };
