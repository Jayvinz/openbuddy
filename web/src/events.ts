import type {
  ActiveRun,
  AppState,
  Message,
  PinnedRef,
  Project,
  ServerEvent,
  Session,
  SessionMeta,
  SidebarSettings,
  ToolCall,
} from './types';

function sortSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => {
    const bySort = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    return bySort !== 0 ? bySort : String(a.createdAt).localeCompare(String(b.createdAt));
  });
}

function mergeMeta(session: Session, meta?: SessionMeta | null): Session {
  if (!meta) return session;
  return {
    ...session,
    title: meta.title ?? session.title,
    // `projectId` may legitimately become null (moved out of a group), so only an absent
    // field means "unchanged" — `??` would swallow the null.
    projectId: meta.projectId === undefined ? session.projectId : meta.projectId,
    status: meta.status ?? session.status,
    harnessId: meta.harnessId ?? session.harnessId,
    model: meta.model === undefined ? session.model : meta.model,
    needsContext: meta.needsContext === undefined ? session.needsContext : meta.needsContext,
    temporary: meta.temporary === undefined ? session.temporary : meta.temporary,
    cwd: meta.cwd === undefined ? session.cwd : meta.cwd,
    worktree: meta.worktree === undefined ? session.worktree : meta.worktree,
    pinned: meta.pinned === undefined ? session.pinned : meta.pinned,
    pinOrder: meta.pinOrder === undefined ? session.pinOrder : meta.pinOrder,
    archivedAt: meta.archivedAt === undefined ? session.archivedAt : meta.archivedAt,
    /**
     * `unread` must be in this list or it is silently dropped on *every* metadata update — the
     * field exists on the session, the server sends it, and the merge throws it away. That failure
     * mode is invisible until something reads the flag back.
     */
    unread: meta.unread === undefined ? session.unread : meta.unread,
    createdAt: meta.createdAt ?? session.createdAt,
    updatedAt: meta.updatedAt ?? session.updatedAt,
  };
}

function updateMessage(
  sessions: Session[],
  sessionId: string,
  messageId: string,
  updater: (message: Message) => Message,
): Session[] {
  const index = sessions.findIndex((s) => s.id === sessionId);
  if (index < 0) return sessions;
  const session = sessions[index];
  let found = false;
  const messages = session.messages.map((m) => {
    if (m.id !== messageId) return m;
    found = true;
    return updater(m);
  });
  if (!found) return sessions;
  const next = [...sessions];
  next[index] = { ...session, messages };
  return next;
}

function removeActiveRun(runs: Record<string, ActiveRun>, sessionId: string): Record<string, ActiveRun> {
  if (!(sessionId in runs)) return runs;
  const next = { ...runs };
  delete next[sessionId];
  return next;
}

/**
 * Pure reducer for server-sent events. Idempotent for create/update events so a full
 * state refresh and the live stream can be interleaved safely.
 */
export function applyEvent(prev: AppState, evt: ServerEvent): AppState {
  const sid = typeof evt.sessionId === 'string' ? evt.sessionId : '';
  switch (evt.type) {
    case 'project:created': {
      const project = evt.project as Project;
      if (!project || prev.projects.some((p) => p.id === project.id)) return prev;
      return { ...prev, projects: sortProjects([...prev.projects, project]) };
    }
    case 'project:updated': {
      const project = evt.project as Project;
      if (!project) return prev;
      return { ...prev, projects: prev.projects.map((p) => (p.id === project.id ? project : p)) };
    }
    case 'project:deleted': {
      const projectId = String(evt.projectId || '');
      const removedIds = new Set<string>(Array.isArray(evt.sessionIds) ? (evt.sessionIds as string[]) : []);
      const detachedIds = new Set<string>(
        Array.isArray(evt.detachedSessionIds) ? (evt.detachedSessionIds as string[]) : [],
      );
      const activeRuns = { ...prev.activeRuns };
      for (const id of removedIds) delete activeRuns[id];
      return {
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
        // Sessions that survived the removal are detached into "recent"; everything else that
        // pointed at the group is gone.
        sessions: prev.sessions
          .filter((s) => !removedIds.has(s.id) || detachedIds.has(s.id))
          .map((s) => (detachedIds.has(s.id) ? { ...s, projectId: null } : s)),
        activeRuns,
      };
    }
    case 'session:created': {
      const session = evt.session as Session | undefined;
      if (!session || prev.sessions.some((s) => s.id === session.id)) return prev;
      return { ...prev, sessions: sortSessions([...prev.sessions, { ...session, messages: session.messages || [] }]) };
    }
    case 'session:updated': {
      const meta = evt.session as SessionMeta | undefined;
      if (!meta) return prev;
      return {
        ...prev,
        sessions: sortSessions(prev.sessions.map((s) => (s.id === meta.id ? mergeMeta(s, meta) : s))),
      };
    }
    case 'session:deleted': {
      return {
        ...prev,
        sessions: prev.sessions.filter((s) => s.id !== sid),
        activeRuns: removeActiveRun(prev.activeRuns, sid),
      };
    }
    case 'run:start': {
      const userMessage = evt.userMessage as Message;
      const assistantMessage = evt.assistantMessage as Message;
      const meta = evt.session as SessionMeta | undefined;
      const additions = [userMessage, assistantMessage].filter(Boolean);
      let sessions = prev.sessions;
      const existing = sessions.find((s) => s.id === sid);
      if (existing) {
        const known = new Set(existing.messages.map((m) => m.id));
        const fresh = additions.filter((m) => !known.has(m.id));
        sessions = sortSessions(
          sessions.map((s) => (s.id === sid ? { ...mergeMeta(s, meta), messages: [...s.messages, ...fresh] } : s)),
        );
      } else if (meta) {
        const stub: Session = {
          ...(meta as SessionMeta),
          handle: null,
          messages: additions,
        };
        sessions = sortSessions([...sessions, stub]);
      }
      return {
        ...prev,
        sessions,
        activeRuns: {
          ...prev.activeRuns,
          [sid]: {
            runId: String(evt.runId || ''),
            startedAt: Date.now(),
            messageId: assistantMessage?.id,
          },
        },
      };
    }
    case 'assistant:delta': {
      const messageId = String(evt.messageId || '');
      const delta = String(evt.delta || '');
      if (!delta) return prev;
      const sessions = updateMessage(prev.sessions, sid, messageId, (m) => ({ ...m, content: `${m.content || ''}${delta}` }));
      return sessions === prev.sessions ? prev : { ...prev, sessions };
    }
    case 'assistant:thinking': {
      const messageId = String(evt.messageId || '');
      const delta = String(evt.delta || '');
      if (!delta) return prev;
      const sessions = updateMessage(prev.sessions, sid, messageId, (m) => ({ ...m, thinking: `${m.thinking || ''}${delta}` }));
      return sessions === prev.sessions ? prev : { ...prev, sessions };
    }
    case 'tool:start': {
      const messageId = String(evt.messageId || '');
      const tool = evt.tool as ToolCall;
      if (!tool) return prev;
      const sessions = updateMessage(prev.sessions, sid, messageId, (m) => {
        const tools = m.toolCalls || [];
        const exists = tools.some((t) => t.id === tool.id);
        return { ...m, toolCalls: exists ? tools.map((t) => (t.id === tool.id ? tool : t)) : [...tools, tool] };
      });
      return sessions === prev.sessions ? prev : { ...prev, sessions };
    }
    case 'tool:update': {
      const messageId = String(evt.messageId || '');
      const toolId = String(evt.toolId || '');
      const output = String(evt.output ?? '');
      const sessions = updateMessage(prev.sessions, sid, messageId, (m) => ({
        ...m,
        toolCalls: (m.toolCalls || []).map((t) => (t.id === toolId ? { ...t, output } : t)),
      }));
      return sessions === prev.sessions ? prev : { ...prev, sessions };
    }
    case 'tool:end': {
      const messageId = String(evt.messageId || '');
      const tool = evt.tool as ToolCall;
      if (!tool) return prev;
      const sessions = updateMessage(prev.sessions, sid, messageId, (m) => {
        const tools = m.toolCalls || [];
        const exists = tools.some((t) => t.id === tool.id);
        return { ...m, toolCalls: exists ? tools.map((t) => (t.id === tool.id ? tool : t)) : [...tools, tool] };
      });
      return sessions === prev.sessions ? prev : { ...prev, sessions };
    }
    case 'assistant:done': {
      const message = evt.message as Message;
      const meta = evt.session as SessionMeta | undefined;
      if (!message) return prev;
      const index = prev.sessions.findIndex((s) => s.id === sid);
      if (index < 0) {
        return { ...prev, activeRuns: removeActiveRun(prev.activeRuns, sid) };
      }
      const session = prev.sessions[index];
      const exists = session.messages.some((m) => m.id === message.id);
      const messages = exists ? session.messages.map((m) => (m.id === message.id ? message : m)) : [...session.messages, message];
      const next = [...prev.sessions];
      next[index] = { ...mergeMeta(session, meta), messages };
      return {
        ...prev,
        sessions: sortSessions(next),
        activeRuns: removeActiveRun(prev.activeRuns, sid),
      };
    }
    case 'run:end': {
      const activeRuns = removeActiveRun(prev.activeRuns, sid);
      return activeRuns === prev.activeRuns ? prev : { ...prev, activeRuns };
    }
    case 'projects:reordered': {
      const order = Array.isArray(evt.projects) ? (evt.projects as { id: string; sortOrder: number }[]) : [];
      if (order.length === 0) return prev;
      const byId = new Map(order.map((item) => [item.id, Number(item.sortOrder) || 0]));
      // A group drag also flips the sort mode to manual; without this the sidebar would keep
      // sorting by activity and the drag would appear to be undone.
      const sidebar = evt.settings && typeof evt.settings === 'object'
        ? (evt.settings as { sidebar?: SidebarSettings }).sidebar
        : undefined;
      return {
        ...prev,
        projects: sortProjects(
          prev.projects.map((p) => {
            const next = byId.get(p.id);
            return next === undefined ? p : { ...p, sortOrder: next };
          }),
        ),
        settings: sidebar ? { ...prev.settings, sidebar } : prev.settings,
      };
    }
    case 'pinned:changed': {
      // The whole pinned sequence is renumbered server-side on every pin/reorder, so the client
      // must adopt the payload wholesale instead of guessing local positions.
      const projects = Array.isArray(evt.projects) ? (evt.projects as PinnedRef[]) : [];
      const sessions = Array.isArray(evt.sessions) ? (evt.sessions as PinnedRef[]) : [];
      const projectMap = new Map(projects.map((p) => [p.id, p]));
      const sessionMap = new Map(sessions.map((s) => [s.id, s]));
      return {
        ...prev,
        projects: prev.projects.map((p) => {
          const next = projectMap.get(p.id);
          return next ? { ...p, pinned: next.pinned, pinOrder: next.pinOrder } : p;
        }),
        sessions: prev.sessions.map((s) => {
          const next = sessionMap.get(s.id);
          return next ? { ...s, pinned: next.pinned, pinOrder: next.pinOrder } : s;
        }),
      };
    }
    case 'harnesses:updated': {
      const harnesses = evt.harnesses;
      if (!Array.isArray(harnesses)) return prev;
      return { ...prev, harnesses };
    }
    case 'settings:updated': {
      if (!evt.settings || typeof evt.settings !== 'object') return prev;
      const next = evt.settings as {
        defaultHarnessId?: string;
        sidebar?: SidebarSettings;
        worktreeRoot?: string | null;
        worktreeLimit?: number;
      };
      // Flipping into manual mode rewrites every group's `sortOrder`; those values ride along so
      // the local list keeps the exact order the user was looking at (docs §3.6).
      const frozen = Array.isArray(evt.projects) ? (evt.projects as { id: string; sortOrder: number }[]) : [];
      const frozenById = new Map(frozen.map((item) => [item.id, Number(item.sortOrder)]));
      return {
        ...prev,
        projects:
          frozen.length === 0
            ? prev.projects
            : sortProjects(
                prev.projects.map((p) =>
                  frozenById.has(p.id) ? { ...p, sortOrder: frozenById.get(p.id) as number } : p,
                ),
              ),
        settings: {
          ...prev.settings,
          // Undefined means "unchanged"; `worktreeRoot` is legitimately `null`, so it must be
          // copied through a key check rather than `??`.
          ...(next.defaultHarnessId !== undefined ? { defaultHarnessId: next.defaultHarnessId } : {}),
          ...(next.sidebar !== undefined ? { sidebar: next.sidebar } : {}),
          ...(next.worktreeRoot !== undefined ? { worktreeRoot: next.worktreeRoot } : {}),
          ...(next.worktreeLimit !== undefined ? { worktreeLimit: next.worktreeLimit } : {}),
        },
      };
    }
    default:
      return prev;
  }
}
