import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Store } from './store.js';
import { MAX_FOLDERS, MAX_SESSIONS, folderKey, isInFlightStatus, primaryFolderPath } from './schema.js';
import { RunManager } from './runs.js';
import { HttpError, nowIso } from './util.js';
import { getAdapter, pickDefaultHarness, probeAll } from './harnesses/index.js';
import {
  collectArtifacts,
  gitChanges,
  listDirectory,
  readProjectFile,
  statProjectFile,
} from './workspace.js';
import {
  DEFAULT_WORKTREE_ROOT,
  countWorktrees,
  createWorktree,
  deleteWorktree,
  isGitRepo,
  listBranches,
  worktreeStatus,
} from './worktree.js';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
export const APP_VERSION = '0.1.0';

/**
 * Message for the live-task ceiling (docs §3.15). Verbatim from
 * `conversation.maxSessions.dialog.content`, so the client can recognise it and show the real
 * dialog instead of a toast.
 */
export const MAX_SESSIONS_MESSAGE =
  '您已达到最大会话数量限制，请先归档或删除一些会话后再创建新会话。';

function normalizeModel(value) {
  const model = String(value ?? '').trim();
  if (model.length > 120) throw new HttpError(400, '模型标识过长（最多 120 字符）');
  return model || null;
}

function asyncRoute(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Compose the API + static server. Exported separately from the entry point so tests can
 * boot it on an ephemeral port with an isolated data directory.
 */
export async function createOpenBuddyServer({
  port = Number(process.env.PORT || 4826),
  host = process.env.HOST || '127.0.0.1',
  dataDir,
  workspaceRoot = REPO_ROOT,
  staticDir = path.join(REPO_ROOT, 'web', 'dist'),
  autoProbe = true,
} = {}) {
  const resolvedWorkspaceRoot = path.resolve(workspaceRoot);
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : path.resolve(process.env.OPENBUDDY_DATA_DIR || path.join(resolvedWorkspaceRoot, 'data'));
  fs.mkdirSync(resolvedWorkspaceRoot, { recursive: true });
  fs.mkdirSync(resolvedDataDir, { recursive: true });

  const store = new Store({ dataDir: resolvedDataDir });
  const bus = new EventEmitter();
  bus.setMaxListeners(200);
  // RunManager calls bus.emit(eventName, payload); adapt it to one SSE-friendly channel.
  const runBus = { emit: (type, payload = {}) => bus.emit('event', { type, ...payload, ts: nowIso() }) };
  const runs = new RunManager({ store, bus: runBus });
  const publish = (type, payload = {}) => bus.emit('event', { type, ...payload, ts: nowIso() });

  if (autoProbe) await probeAll({ force: true });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // ---------- SSE ----------
  const sseClients = new Set();
  app.get('/api/events', (req, res) => {
    res.status(200);
    res.set({
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
    res.write('retry: 2000\n\n');
    res.write(`data: ${JSON.stringify({ type: 'hello', ts: nowIso() })}\n\n`);

    const client = { res, ping: null };
    const onEvent = (evt) => {
      try {
        res.write(`data: ${JSON.stringify(evt)}\n\n`);
      } catch {
        /* connection is closing */
      }
    };
    bus.on('event', onEvent);
    client.ping = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        /* ignore */
      }
    }, 15000);
    client.ping.unref?.();
    sseClients.add(client);
    req.on('close', () => {
      clearInterval(client.ping);
      bus.off('event', onEvent);
      sseClients.delete(client);
    });
  });

  // ---------- State ----------
  async function buildState() {
    const harnesses = await probeAll();
    const defaultHarnessId = pickDefaultHarness(harnesses, store.state.settings.defaultHarnessId);
    return {
      app: {
        name: 'OpenBuddy',
        version: APP_VERSION,
        workspaceRoot: resolvedWorkspaceRoot,
        dataDir: resolvedDataDir,
        homeDir: os.homedir(),
        platform: process.platform,
      },
      settings: { defaultHarnessId, sidebar: store.sidebarSettings, ...store.worktreeSettings },
      harnesses,
      projects: store.listProjects(),
      sessions: store.listSessions(),
      activeRuns: runs.activeSummary(),
    };
  }

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, name: 'OpenBuddy', version: APP_VERSION });
  });

  app.get(
    '/api/state',
    asyncRoute(async (req, res) => {
      res.json(await buildState());
    }),
  );

  // ---------- Projects (groups) ----------
  function resolveProjectPath(raw) {
    let input = String(raw ?? '').trim();
    if (!input) throw new HttpError(400, '请填写工作目录');
    if (input.length > 1000) throw new HttpError(400, '工作目录路径过长');
    if (input === '~') input = os.homedir();
    else if (input.startsWith('~/') || input.startsWith('~\\')) input = path.join(os.homedir(), input.slice(2));
    return path.resolve(resolvedWorkspaceRoot, input);
  }

  /** True only for an existing directory; a permission error counts as "not usable". */
  function isDirectory(target) {
    try {
      return fs.statSync(target).isDirectory();
    } catch {
      return false;
    }
  }

  function canonicalDir(raw, { create = false } = {}) {
    const resolved = resolveProjectPath(raw);
    const existed = fs.existsSync(resolved);
    if (existed) {
      if (!fs.statSync(resolved).isDirectory()) {
        throw new HttpError(400, '目标路径不是文件夹，请填写目录路径');
      }
    } else if (create) {
      try {
        fs.mkdirSync(resolved, { recursive: true });
      } catch (error) {
        throw new HttpError(400, `无法创建目录：${error.message}`);
      }
    } else {
      throw new HttpError(400, `文件夹不存在：${resolved}`);
    }
    try {
      return { path: fs.realpathSync.native(resolved), existed };
    } catch {
      return { path: resolved, existed };
    }
  }

  /** Accept either a v1 `path` or a v2 `folders` array; return canonical folder records. */
  /**
   * Accept either a v1 `path` or a v2 `folders` array; return canonical folder records.
   *
   * `existingPaths` holds the folders this group already owns. Such a folder may have been
   * deleted or unmounted since — the editor must still be able to save ("保存不会自动移除"), so it
   * is preserved verbatim. A folder that is new *and* missing is a typo and gets rejected.
   */
  function resolveFolders(body, { existingPaths = new Set() } = {}) {
    const input = Array.isArray(body.folders)
      ? body.folders
      : body.path
        ? [{ path: body.path, primary: true }]
        : [];

    if (input.length === 0) throw new HttpError(400, '请至少关联一个文件夹');
    if (input.length > MAX_FOLDERS) throw new HttpError(400, `已达到 ${MAX_FOLDERS} 个文件夹上限`);

    // Only the first folder may be auto-created (the old single-path behaviour); extra folders
    // must already exist, so a typo cannot silently create directories on disk.
    const folders = [];
    let createdDirectory = false;
    input.forEach((entry, index) => {
      const rawPath = typeof entry === 'string' ? entry : entry?.path;
      const resolved = resolveProjectPath(rawPath);
      const known = existingPaths.has(folderKey(resolved));

      let canonical;
      if (known && !isDirectory(resolved)) {
        // Keep the recorded path so the badge/"remove" affordance keeps working.
        canonical = resolved;
      } else {
        const result = canonicalDir(rawPath, { create: index === 0 });
        canonical = result.path;
        if (index === 0 && !result.existed) createdDirectory = true;
      }

      folders.push({
        path: canonical,
        primary: Boolean(typeof entry === 'object' && entry ? entry.primary : index === 0),
        displayName: typeof entry === 'object' && entry?.displayName ? String(entry.displayName).slice(0, 120) : null,
      });
    });
    return { folders, createdDirectory };
  }

  app.post(
    '/api/projects',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const { folders, createdDirectory } = resolveFolders(body);
      const project = store.createProject({ name: body.name, folders });
      publish('project:created', { project });
      res.status(201).json({ project, createdDirectory });
    }),
  );

  app.patch(
    '/api/projects/:id',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const patch = {};
      if (body.name !== undefined) patch.name = body.name;
      if (body.pinned !== undefined) patch.pinned = body.pinned;
      if (body.folders !== undefined || body.path !== undefined) {
        const current = store.getProject(req.params.id);
        const existingPaths = new Set(
          (current?.folders ?? []).map((folder) => folderKey(resolveProjectPath(folder.path))),
        );
        patch.folders = resolveFolders(body, { existingPaths }).folders;
      }
      const project = store.updateProject(req.params.id, patch);
      publish('project:updated', { project });
      res.json({ project });
    }),
  );

  // Manual ordering (only meaningful when `sidebar.groupSortMode === 'manual'`).
  app.post(
    '/api/projects/reorder',
    asyncRoute(async (req, res) => {
      const ids = Array.isArray(req.body?.order) ? req.body.order : null;
      if (!ids) throw new HttpError(400, '缺少排序数组 order');
      const projects = store.reorderProjects(ids);
      // Dragging groups is the manual-ordering gesture, so the mode must follow it — otherwise
      // the sidebar would immediately re-sort the list back and the drag would look broken.
      // Shape matches `settings:updated` so one client reducer handles both.
      const settings = {
        defaultHarnessId: store.state.settings.defaultHarnessId,
        sidebar: store.updateSidebarSettings({ groupSortMode: 'manual' }),
      };
      publish('projects:reordered', {
        projects: projects.map((p) => ({ id: p.id, sortOrder: p.sortOrder })),
        settings,
      });
      res.json({ projects, settings });
    }),
  );

  // Mixed pinned list (groups + tasks share one `pinOrder` sequence).
  function pinnedPayload() {
    return {
      projects: store.state.projects
        .filter((p) => p.pinned)
        .map((p) => ({ id: p.id, pinned: true, pinOrder: p.pinOrder })),
      sessions: store.state.sessions
        .filter((s) => s.pinned)
        .map((s) => ({ id: s.id, pinned: true, pinOrder: s.pinOrder })),
    };
  }

  app.post(
    '/api/projects/:id/pin',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      if (body.pinned === undefined) throw new HttpError(400, '缺少 pinned 参数');
      const project = store.setPinned('group', req.params.id, Boolean(body.pinned), body.beforeId || null);
      const payload = pinnedPayload();
      publish('project:updated', { project });
      publish('pinned:changed', payload);
      res.json({ project, ...payload });
    }),
  );

  app.post(
    '/api/sessions/:id/pin',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      if (body.pinned === undefined) throw new HttpError(400, '缺少 pinned 参数');
      const session = store.setPinned('task', req.params.id, Boolean(body.pinned), body.beforeId || null);
      const payload = pinnedPayload();
      publish('session:updated', { session: store.sessionMeta(session) });
      publish('pinned:changed', payload);
      res.json({ session: store.sessionMeta(session), ...payload });
    }),
  );

  app.post(
    '/api/pinned/reorder',
    asyncRoute(async (req, res) => {
      const keys = Array.isArray(req.body?.order) ? req.body.order : null;
      if (!keys) throw new HttpError(400, '缺少排序数组 order');
      store.reorderPinned(keys);
      const payload = pinnedPayload();
      publish('pinned:changed', payload);
      res.json(payload);
    }),
  );

  app.delete(
    '/api/projects/:id',
    asyncRoute(async (req, res) => {
      const project = store.getProject(req.params.id);
      if (!project) throw new HttpError(404, '分组不存在');

      // WorkBuddy's default: removing a group keeps its tasks. They become ungrouped and show up
      // in the "recent" section. Deleting the conversations is an explicit opt-in.
      const deleteSessions =
        req.body?.deleteSessions === undefined
          ? req.query.deleteSessions === 'true'
          : Boolean(req.body.deleteSessions);

      if (deleteSessions) {
        for (const session of store.state.sessions.filter((s) => s.projectId === project.id)) {
          if (runs.isRunning(session.id)) {
            try {
              runs.stop(session.id);
            } catch {
              /* ignore */
            }
          }
        }
      }
      const removed = store.removeProject(project.id, { deleteSessions });
      publish('project:deleted', removed);
      res.json({ ok: true, ...removed });
    }),
  );

  // ---------- Sessions ----------
  app.post(
    '/api/sessions',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      // Hard ceiling on live tasks (docs §3.15). Archived tasks do not count: archive exists
      // precisely so a full sidebar can be reduced without losing history, and counting archived
      // rows would make the dialog impossible to clear except by permanent deletion.
      if (store.countActiveSessions() >= MAX_SESSIONS) {
        throw new HttpError(409, MAX_SESSIONS_MESSAGE);
      }
      // `projectId: null` is valid: ungrouped tasks live in the "recent" section.
      const projectId = body.projectId ? String(body.projectId) : null;
      const project = projectId ? store.getProject(projectId) : null;
      if (projectId && !project) throw new HttpError(404, '分组不存在');
      if (!projectId && !body.cwd) throw new HttpError(400, '未指定分组时必须提供工作目录');

      let cwd = null;
      if (body.cwd) {
        cwd = canonicalDir(body.cwd, { create: false }).path;
      } else if (project) {
        cwd = primaryFolderPath(project);
      }

      // Worktree is created *here*, at send time, and in the same request that creates the task:
      // a separate call would leave an orphan checkout whenever the task insert failed.
      let worktree = null;
      let worktreeError = null;
      const wantsWorktree =
        body.worktree !== undefined &&
        body.worktree !== null &&
        (typeof body.worktree !== 'object' || body.worktree.enabled !== false);
      if (wantsWorktree) {
        const repoCwd = String(body.worktree?.repoCwd || cwd || '').trim();
        const counts = await worktreeCounts(repoCwd && path.isAbsolute(repoCwd) ? repoCwd : null);
        try {
          if (counts.count >= counts.limit) {
            throw new HttpError(409, '已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。');
          }
          const result = await createWorktree({
            repoCwd,
            baseBranch: body.worktree?.baseBranch || null,
            root: worktreeRootFor(),
          });
          worktree = { ...result, sourceCwd: repoCwd };
        } catch (error) {
          // Failure never blocks the task: it degrades to a normal task and the client toasts
          // 「Worktree 创建失败，已回退为普通任务。」(docs §6.1 step ④).
          worktreeError = error?.message || 'Worktree 创建失败';
        }
      }

      const harnesses = await probeAll();
      const chosen = body.harnessId || pickDefaultHarness(harnesses, store.state.settings.defaultHarnessId);
      const adapter = getAdapter(chosen);
      const pub = harnesses.find((h) => h.id === chosen);
      if (!adapter || !pub) throw new HttpError(400, `未知内核：${chosen}`);
      if (!pub.available) throw new HttpError(409, `内核 ${pub.name} 当前不可用：${pub.reason || '未通过检测'}`);
      const model = normalizeModel(body.model);
      const handle = adapter.createHandle ? adapter.createHandle() : null;
      const session = store.createSession({
        projectId,
        harnessId: chosen,
        model,
        handle,
        temporary: Boolean(body.temporary),
        cwd,
        worktree,
      });
      publish('session:created', { session });
      res.status(201).json({ session, worktreeError, worktreeCreated: Boolean(worktree) });
    }),
  );

  app.patch(
    '/api/sessions/:id',
    asyncRoute(async (req, res) => {
      const session = store.getSession(req.params.id);
      if (!session) throw new HttpError(404, '会话不存在');
      const body = req.body || {};
      const patch = {};
      let harnessChanged = false;

      if (body.harnessId !== undefined && body.harnessId !== session.harnessId) {
        const harnesses = await probeAll();
        const pub = harnesses.find((h) => h.id === body.harnessId);
        const adapter = getAdapter(body.harnessId);
        if (!pub || !adapter) throw new HttpError(400, `未知内核：${body.harnessId}`);
        if (!pub.available) throw new HttpError(409, `内核 ${pub.name} 当前不可用：${pub.reason || '未通过检测'}`);
        session.harnessId = pub.id;
        session.handle = adapter.createHandle ? adapter.createHandle() : null;
        session.handleConfirmed = false;
        session.needsContext = session.messages.length > 0;
        if (body.model === undefined) session.model = null;
        harnessChanged = true;
      }
      if (body.title !== undefined) patch.title = body.title;
      if (body.model !== undefined) patch.model = normalizeModel(body.model);
      if (body.pinned !== undefined) patch.pinned = body.pinned;
      // Explicit "move to group": `null` detaches into the recent section.
      if (body.projectId !== undefined) patch.projectId = body.projectId ? String(body.projectId) : null;

      // Archive / restore (docs §3.11). Handled before `updateSession` because archiving must not
      // count as activity.
      if (body.archived !== undefined) {
        const updated = store.setSessionArchived(session.id, Boolean(body.archived));
        publish('session:updated', {
          session: store.sessionMeta(updated),
          harnessChanged: false,
          contextMigrated: Boolean(updated.needsContext),
        });
        res.json({
          session: store.sessionMeta(updated),
          harnessChanged: false,
          contextMigrated: Boolean(updated.needsContext),
        });
        return;
      }

      /**
       * Unread flag (docs §3.12.7). Not gated on `isRunning`: a task can be finished and still be
       * marked read, and marking read while a *new* turn runs would be immediately re-set by the
       * settle path anyway, so blocking it would only produce a spurious 409.
       */
      if (body.unread !== undefined) {
        const updated = store.setSessionUnread(session.id, Boolean(body.unread));
        publish('session:updated', {
          session: store.sessionMeta(updated),
          harnessChanged: false,
          contextMigrated: false,
        });
        res.json({ session: store.sessionMeta(updated), harnessChanged: false, contextMigrated: false });
        return;
      }

      /**
       * Everything below changes how the *next* run starts (harness, model, context), so a live
       * run must not be re-pointed underneath itself. Archive and unread returned above on purpose:
       * neither touches the running turn, and both are things a user does *while* reading a task.
       */
      if (runs.isRunning(session.id)) throw new HttpError(409, '会话正在运行，请先停止后再切换内核或修改设置');
      const updated = store.updateSession(session.id, patch);
      publish('session:updated', {
        session: store.sessionMeta(updated),
        harnessChanged,
        contextMigrated: Boolean(updated.needsContext),
      });
      res.json({ session: store.sessionMeta(updated), harnessChanged, contextMigrated: Boolean(updated.needsContext) });
    }),
  );

  app.delete(
    '/api/sessions/:id',
    asyncRoute(async (req, res) => {
      const session = store.getSession(req.params.id);
      if (!session) throw new HttpError(404, '会话不存在');
      if (runs.isRunning(session.id)) {
        try {
          runs.stop(session.id);
        } catch {
          /* ignore */
        }
      }
      // `deleteWorktree` is opt-in and defaults to false (docs §6.6): deleting the task must not
      // destroy uncommitted code. The record is removed first, so a cleanup failure leaves files
      // on disk rather than a task pointing at a deleted directory.
      // Accept `true` **and** `1`: a query flag written as `?deleteWorktree=1` is the shape any
      // shell script or curl invocation naturally produces. Treating only `'true'` as opt-in made
      // the cleanup silently skip — the request returned `worktreeDeleted: false` with no error,
      // which reads exactly like "cleanup ran and succeeded". Verified against a repo where the
      // branch is checked out elsewhere: `=1` skipped it, `=true` reported the git error.
      const rawCleanup = req.body?.deleteWorktree ?? req.query.deleteWorktree;
      const wantsCleanup = rawCleanup === true || ['true', '1'].includes(String(rawCleanup ?? '').toLowerCase());
      const worktree = session.worktree;
      const removed = store.deleteSession(session.id);
      publish('session:deleted', removed);

      let worktreeError = null;
      if (wantsCleanup && worktree?.worktreePath) {
        try {
          await deleteWorktree({
            repoCwd: worktree.sourceCwd,
            worktreePath: worktree.worktreePath,
            taskBranch: worktree.taskBranch,
          });
        } catch (error) {
          worktreeError = error?.message || 'Worktree 清理失败';
        }
      }
      res.json({ ok: true, ...removed, worktreeDeleted: Boolean(wantsCleanup && !worktreeError), worktreeError });
    }),
  );

  /**
   * Batch archive / delete (docs §3.11).
   *
   * One request per *task* rather than one for the whole batch: the client owns the concurrency
   * limit, cancellation and progress, and a mid-batch abort must leave the already-finished tasks
   * committed. Doing it server-side would make "cancel" mean "keep going anyway".
   */
  app.post(
    '/api/sessions/batch',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const action = String(body.action || '');
      if (action !== 'archive' && action !== 'delete') throw new HttpError(400, '未知的批量操作');
      const ids = Array.isArray(body.ids) ? body.ids.map((id) => String(id)) : [];
      if (ids.length === 0) throw new HttpError(400, '没有可执行的任务，请重新选择');

      const results = [];
      for (const id of ids) {
        const session = store.getSession(id);
        if (!session) {
          // Already gone: report it as a failure instead of 404-ing the whole batch.
          results.push({ id, success: false, error: '会话不存在' });
          continue;
        }
        // A task that started running after selection must not be archived or deleted silently.
        if (runs.isRunning(id) || isInFlightStatus(session.status)) {
          results.push({ id, success: false, error: '该任务正在运行中，请结束后再操作' });
          continue;
        }

        try {
          if (action === 'archive') {
            const updated = store.setSessionArchived(id, true);
            publish('session:updated', {
              session: store.sessionMeta(updated),
              harnessChanged: false,
              contextMigrated: Boolean(updated.needsContext),
            });
          } else {
            const removed = store.deleteSession(id);
            publish('session:deleted', removed);
          }
          results.push({ id, success: true });
        } catch (error) {
          results.push({ id, success: false, error: error?.message || '操作失败' });
        }
      }
      res.json({ ok: true, action, results });
    }),
  );

  // ---------- Messages / runs ----------
  app.post(
    '/api/sessions/:id/messages',
    asyncRoute(async (req, res) => {
      const result = runs.start({ sessionId: req.params.id, content: req.body?.content });
      res.status(202).json(result);
    }),
  );

  app.post(
    '/api/sessions/:id/stop',
    asyncRoute(async (req, res) => {
      res.json(runs.stop(req.params.id));
    }),
  );

  // ---------- Worktrees ----------
  // A task worktree is created *when the message is sent*, never when the switch is flipped
  // (docs §6.7): a cancelled draft must not leave an orphan directory behind.

  /** Absolute existing directory, or 400. Guards every git call against a relative cwd. */
  function requireRepoDir(raw) {
    const input = String(raw ?? '').trim();
    if (!input) throw new HttpError(400, '请提供工作目录');
    if (!path.isAbsolute(input)) throw new HttpError(400, '[WorktreeTask] repoCwd must be an absolute path');
    if (!isDirectory(input)) throw new HttpError(400, '工作目录不存在或不是文件夹');
    return input;
  }

  function worktreeRootFor() {
    return store.worktreeSettings.worktreeRoot || DEFAULT_WORKTREE_ROOT;
  }

  /**
   * Worktree counts for a repository (or the whole app when `repoCwd` is null).
   *
   * `count` is WorkBuddy's `countWorktrees`: registered linked worktrees from
   * `git worktree list --porcelain`, main working tree excluded. That budget is git-level — a
   * worktree the user added by hand counts too — because the 25/50 thresholds protect disk space,
   * not the number of OpenBuddy tasks. Falls back to the OpenBuddy session count when git cannot
   * answer (non-repository folder or git error), which keeps the response shape stable.
   * `repoCount` stays as the OpenBuddy-session count scoped to this repository.
   */
  async function worktreeCounts(repoCwd = null) {
    const limit = store.worktreeSettings.worktreeLimit;
    const all = store.listWorktreeSessions();
    const key = repoCwd ? folderKey(repoCwd) : null;
    const repoCount = key
      ? all.filter((session) => session.worktree?.sourceCwd && folderKey(session.worktree.sourceCwd) === key).length
      : all.length;
    let count = all.length;
    if (key) {
      const gitCount = await countWorktrees(repoCwd);
      if (typeof gitCount === 'number') count = gitCount;
    }
    return { count, repoCount, limit };
  }

  // Is this folder a git repo? Drives whether the Worktree switch can be enabled at all.
  app.get(
    '/api/worktrees/git',
    asyncRoute(async (req, res) => {
      const cwd = String(req.query.cwd || '').trim();
      if (!cwd) return res.json({ isGit: false, error: '请提供工作目录' });
      if (!path.isAbsolute(cwd)) throw new HttpError(400, '[WorktreeTask] repoCwd must be an absolute path');
      res.json(await isGitRepo(cwd));
    }),
  );

  app.get(
    '/api/worktrees/branches',
    asyncRoute(async (req, res) => {
      const cwd = requireRepoDir(req.query.cwd);
      res.json(await listBranches(cwd));
    }),
  );

  // Only `fetch` (the 「拉取更新」 button) touches the network; opening the picker stays offline.
  app.post(
    '/api/worktrees/branches/fetch',
    asyncRoute(async (req, res) => {
      const cwd = requireRepoDir(req.body?.cwd || req.query.cwd);
      res.json(await listBranches(cwd, { fetch: true }));
    }),
  );

  app.get(
    '/api/worktrees/count',
    asyncRoute(async (req, res) => {
      const cwd = String(req.query.cwd || '').trim();
      res.json(await worktreeCounts(cwd && path.isAbsolute(cwd) ? cwd : null));
    }),
  );

  app.post(
    '/api/worktrees',
    asyncRoute(async (req, res) => {
      const repoCwd = requireRepoDir(req.body?.repoCwd);
      const counts = await worktreeCounts(repoCwd);
      if (counts.count >= counts.limit) {
        throw new HttpError(409, '已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。');
      }
      const created = await createWorktree({
        repoCwd,
        baseBranch: req.body?.baseBranch,
        root: worktreeRootFor(),
      });
      res.status(201).json(created);
    }),
  );

  app.delete(
    '/api/worktrees',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      res.json(
        await deleteWorktree({
          repoCwd: body.repoCwd,
          worktreePath: body.worktreePath,
          taskBranch: body.taskBranch,
        }),
      );
    }),
  );

  // Uncommitted-change summary shown inside the delete confirmation (docs §6.6).
  app.get(
    '/api/worktrees/status',
    asyncRoute(async (req, res) => {
      res.json(await worktreeStatus(String(req.query.path || '').trim()));
    }),
  );

  // ---------- Harnesses / settings ----------
  app.get(
    '/api/harnesses',
    asyncRoute(async (req, res) => {
      res.json({ harnesses: await probeAll() });
    }),
  );

  app.post(
    '/api/harnesses/probe',
    asyncRoute(async (req, res) => {
      const harnesses = await probeAll({ force: true });
      publish('harnesses:updated', { harnesses });
      res.json({ harnesses });
    }),
  );

  /**
   * "Failures I have already looked at" (docs §3.12.7).
   *
   * A whole-set PUT rather than per-id PATCH: WorkBuddy keeps this as one set in
   * `localStorage` (`conversationList:failedSeenIds`) and replaces it wholesale via
   * `saveFailedSeenIds({ keep, dropped })`. Replacing avoids a write per acknowledgement and makes
   * the result idempotent — replaying the same body is a no-op.
   */
  app.put(
    '/api/sidebar/failed-seen',
    asyncRoute(async (req, res) => {
      const ids = req.body?.ids;
      if (!Array.isArray(ids)) throw new HttpError(400, 'ids 必须是数组');
      store.setFailedSeenIds(ids);
      res.json({ ids: store.failedSeenIds() });
    }),
  );

  app.patch(
    '/api/settings',
    asyncRoute(async (req, res) => {
      const body = req.body || {};
      const patch = {};

      if (body.defaultHarnessId !== undefined) {
        const id = String(body.defaultHarnessId || '');
        const harnesses = await probeAll();
        const pub = harnesses.find((h) => h.id === id);
        if (!pub) throw new HttpError(400, `未知内核：${id}`);
        if (!pub.available) throw new HttpError(409, `内核 ${pub.name} 当前不可用：${pub.reason || '未通过检测'}`);
        store.state.settings.defaultHarnessId = id;
        patch.defaultHarnessId = id;
      }

      let sidebar = store.sidebarSettings;
      let frozenProjects = null;
      if (body.sidebar !== undefined && body.sidebar !== null && typeof body.sidebar === 'object') {
        const wasManual = store.sidebarSettings.groupSortMode === 'manual';
        sidebar = store.updateSidebarSettings(body.sidebar);
        // Switching into manual mode must not reshuffle the list: freeze the order the user is
        // currently looking at before `sortOrder` starts driving the render (docs §3.6 / §10).
        if (!wasManual && sidebar.groupSortMode === 'manual') {
          const ordered = store.freezeGroupOrder(Array.isArray(body.groupOrder) ? body.groupOrder : []);
          frozenProjects = ordered.map((p) => ({ id: p.id, sortOrder: p.sortOrder }));
        }
      }

      if (body.worktreeRoot !== undefined || body.worktreeLimit !== undefined) {
        patch.worktree = store.updateWorktreeSettings({
          ...(body.worktreeRoot !== undefined ? { worktreeRoot: body.worktreeRoot } : {}),
          ...(body.worktreeLimit !== undefined ? { worktreeLimit: body.worktreeLimit } : {}),
        });
      } else if (!patch.sidebar) {
        store.persist();
      }

      const settings = {
        defaultHarnessId: store.state.settings.defaultHarnessId,
        sidebar,
        ...store.worktreeSettings,
      };
      // Freezing the order rewrote `sortOrder` on every group, so clients need those values or
      // their local copy would keep the stale ones and re-sort on the next render.
      publish('settings:updated', { settings, ...(frozenProjects ? { projects: frozenProjects } : {}) });
      res.json({ settings, ...(frozenProjects ? { projects: frozenProjects } : {}) });
    }),
  );

  // ---------- Right panel: project workspace views ----------
  function requireProject(id) {
    const project = store.getProject(id);
    if (!project) throw new HttpError(404, '项目不存在');
    return project;
  }

  function projectRoot(project, sessionId = null) {
    // A worktree task runs in its own checkout, so the panel must be rooted there — otherwise
    // 「文件夹 / 变更 / 产物」 would show the untouched source tree (docs §6.7 last paragraph).
    if (sessionId) {
      const session = store.getSession(String(sessionId));
      if (session && session.projectId && session.projectId === project.id && session.worktree?.worktreePath) {
        if (isDirectory(session.worktree.worktreePath)) return session.worktree.worktreePath;
      }
    }
    // Multi-folder groups are rooted at the primary folder for every workspace view.
    const root = primaryFolderPath(project);
    if (!root || !isDirectory(root)) {
      throw new HttpError(404, '分组的主要文件夹不存在或已被移动');
    }
    return root;
  }

  /** Session id from the query string, used to pick a worktree root when present. */
  function rootFor(req, project) {
    return projectRoot(project, typeof req.query.sessionId === 'string' ? req.query.sessionId : null);
  }

  // Folder view: one directory level inside the project.
  app.get(
    '/api/projects/:id/tree',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const listing = listDirectory(rootFor(req, project), req.query.path || '');
      res.json(listing);
    }),
  );

  // File preview: text/markdown content or image metadata.
  app.get(
    '/api/projects/:id/file',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const file = readProjectFile(rootFor(req, project), req.query.path);
      if (file.kind === 'image') {
        file.rawUrl = `/api/projects/${encodeURIComponent(project.id)}/raw?path=${encodeURIComponent(file.path)}&v=${file.mtimeMs}`;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ file });
    }),
  );

  // Raw image bytes for the preview tab (raster images + sandboxed SVG).
  app.get(
    '/api/projects/:id/raw',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const info = statProjectFile(rootFor(req, project), req.query.path);
      if (!info.isImage) throw new HttpError(415, '该接口仅用于预览图片文件');
      res.setHeader('Content-Type', info.mime);
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
      fs.createReadStream(info.abs).pipe(res);
    }),
  );

  // Folder health for the group editor: a folder can disappear without the group changing, and
  // the editor must be able to badge it as "已失效" instead of failing to save.
  app.get(
    '/api/projects/:id/validate',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const folders = Array.isArray(project.folders) ? project.folders : [];
      res.json({
        folders: folders.map((folder) => ({
          path: folder.path,
          primary: Boolean(folder.primary),
          exists: isDirectory(folder.path),
        })),
      });
    }),
  );

  // Changes view: git status + numstat for the project folder.
  app.get(
    '/api/projects/:id/changes',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      res.json(await gitChanges(rootFor(req, project)));
    }),
  );

  // Artifacts for the new-tab page: session tool files + uncommitted workspace files.
  app.get(
    '/api/projects/:id/artifacts',
    asyncRoute(async (req, res) => {
      const project = requireProject(req.params.id);
      const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
      let session = sessionId ? store.getSession(sessionId) : null;
      // An ungrouped session (projectId === null) may still contribute artifacts while the user
      // is looking at the folder it ran in, so only reject a *foreign* group's session.
      if (session && session.projectId && session.projectId !== project.id) session = null;
      const artifacts = await collectArtifacts(projectRoot(project, session?.id ?? null), session);
      res.json({ artifacts });
    }),
  );

  // ---------- API 404, static UI, error handler ----------
  app.use('/api', (req, res) => {
    res.status(404).json({ error: '接口不存在' });
  });

  const indexHtml = path.join(staticDir, 'index.html');
  if (fs.existsSync(indexHtml)) {
    app.use(
      express.static(staticDir, {
        index: false,
        setHeaders(res, filePath) {
          if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      }),
    );
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml);
    });
  } else {
    app.get('*', (req, res) => {
      res
        .status(503)
        .type('text/plain; charset=utf-8')
        .send('OpenBuddy API 正在运行。前端尚未构建：请运行 `npm run build` 后重启，或使用 `npm run dev` 打开 Vite 开发服务器。');
    });
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    let status = Number(err?.status) || 500;
    let message = err?.message || '服务器内部错误';
    if (err?.type === 'entity.parse.failed') {
      status = 400;
      message = '请求体不是有效的 JSON';
    } else if (err?.type === 'entity.too.large') {
      status = 413;
      message = '请求体过大';
    }
    if (status >= 500) console.error('[api] 未处理错误：', err);
    res.status(status).json({ error: message });
  });

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const displayHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
  const url = `http://${displayHost}:${actualPort}`;

  async function close() {
    runs.stopAll();
    for (const client of sseClients) {
      clearInterval(client.ping);
      try {
        client.res.end();
      } catch {
        /* ignore */
      }
    }
    sseClients.clear();
    store.close();
    await new Promise((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections?.();
    });
  }

  return { app, server, url, port: actualPort, host, store, runs, bus, sseClients, close };
}
