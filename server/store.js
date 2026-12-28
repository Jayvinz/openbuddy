import fs from 'node:fs';
import path from 'node:path';
import { HttpError, newId, nowIso } from './util.js';

const EMPTY_STATE = () => ({
  version: 1,
  settings: { defaultHarnessId: 'omp' },
  projects: [],
  sessions: [],
});

function normalizeForCompare(p) {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function asString(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

/**
 * Single-file JSON store. Small enough for a local-first MVP, zero native dependencies,
 * and easy to inspect or back up. Writes are atomic (tmp file + rename).
 */
export class Store {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'openbuddy.json');
    this.state = this.#load();
    this.persistTimer = null;
  }

  #load() {
    try {
      if (!fs.existsSync(this.file)) return EMPTY_STATE();
      const raw = fs.readFileSync(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      const state = { ...EMPTY_STATE(), ...parsed };
      state.settings = { defaultHarnessId: 'omp', ...(parsed.settings || {}) };
      state.projects = Array.isArray(parsed.projects) ? parsed.projects : [];
      state.sessions = Array.isArray(parsed.sessions)
        ? parsed.sessions
            .filter((s) => !s?.temporary)
            .map((s) => ({
              model: null,
              handle: null,
              needsContext: false,
              messages: [],
              ...s,
            }))
        : [];
      return state;
    } catch (error) {
      // Never destroy a corrupt file silently: keep it aside and start clean.
      try {
        const backup = `${this.file}.corrupt-${Date.now()}`;
        fs.renameSync(this.file, backup);
        console.warn(`[store] 数据文件损坏，已备份到 ${backup}：${error.message}`);
      } catch {
        console.warn(`[store] 数据文件损坏且无法备份：${error.message}`);
      }
      return EMPTY_STATE();
    }
  }

  persist() {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmp, this.file);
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

  // ---------- Projects ----------

  listProjects() {
    return [...this.state.projects].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  getProject(id) {
    return this.state.projects.find((p) => p.id === id) || null;
  }

  createProject({ name, projectPath }) {
    const normalized = normalizeForCompare(projectPath);
    const duplicate = this.state.projects.find((p) => normalizeForCompare(p.path) === normalized);
    if (duplicate) throw new HttpError(409, `该目录已作为项目「${duplicate.name}」存在`);
    const now = nowIso();
    const project = {
      id: newId('prj'),
      name: asString(name, 60) || path.basename(projectPath) || projectPath,
      path: projectPath,
      createdAt: now,
      updatedAt: now,
    };
    this.state.projects.push(project);
    this.persist();
    return project;
  }

  updateProject(id, patch) {
    const project = this.getProject(id);
    if (!project) throw new HttpError(404, '项目不存在');
    if (patch.name !== undefined) {
      const name = asString(patch.name, 60);
      if (!name) throw new HttpError(400, '项目名称不能为空');
      project.name = name;
    }
    project.updatedAt = nowIso();
    this.persist();
    return project;
  }

  deleteProject(id) {
    const project = this.getProject(id);
    if (!project) throw new HttpError(404, '项目不存在');
    const sessionIds = this.state.sessions.filter((s) => s.projectId === id).map((s) => s.id);
    this.state.projects = this.state.projects.filter((p) => p.id !== id);
    this.state.sessions = this.state.sessions.filter((s) => s.projectId !== id);
    this.persist();
    return { projectId: id, sessionIds };
  }

  // ---------- Sessions ----------

  listSessions() {
    return [...this.state.sessions].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  }

  getSession(id) {
    return this.state.sessions.find((s) => s.id === id) || null;
  }

  createSession({ projectId, harnessId, model = null, handle = null, temporary = false }) {
    const project = this.getProject(projectId);
    if (!project) throw new HttpError(404, '项目不存在');
    const now = nowIso();
    const session = {
      id: newId('ses'),
      projectId,
      title: '新会话',
      harnessId,
      model: model || null,
      handle: handle || null,
      handleConfirmed: false,
      needsContext: false,
      temporary: Boolean(temporary),
      createdAt: now,
      updatedAt: now,
      messages: [],
    };
    this.state.sessions.push(session);
    project.updatedAt = now;
    this.persist();
    return session;
  }

  /** Lightweight session shape for live updates (no transcript payload). */
  sessionMeta(session) {
    return {
      id: session.id,
      projectId: session.projectId,
      title: session.title,
      harnessId: session.harnessId,
      model: session.model || null,
      needsContext: Boolean(session.needsContext),
      temporary: Boolean(session.temporary),
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      messageCount: session.messages.length,
    };
  }

  updateSession(id, patch) {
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
    session.updatedAt = nowIso();
    const project = this.getProject(session.projectId);
    if (project) project.updatedAt = session.updatedAt;
    this.persist();
    return session;
  }

  deleteSession(id) {
    const session = this.getSession(id);
    if (!session) throw new HttpError(404, '会话不存在');
    this.state.sessions = this.state.sessions.filter((s) => s.id !== id);
    this.persist();
    return { sessionId: id, projectId: session.projectId };
  }
}
