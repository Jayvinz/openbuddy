import type { ActiveRun, AppState, Message, Project, ServerEvent, Session, SessionMeta, ToolCall } from './types';

function sortSessions(sessions: Session[]): Session[] {
  return [...sessions].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function sortProjects(projects: Project[]): Project[] {
  return [...projects].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function mergeMeta(session: Session, meta?: SessionMeta | null): Session {
  if (!meta) return session;
  return {
    ...session,
    title: meta.title ?? session.title,
    projectId: meta.projectId ?? session.projectId,
    harnessId: meta.harnessId ?? session.harnessId,
    model: meta.model === undefined ? session.model : meta.model,
    needsContext: meta.needsContext === undefined ? session.needsContext : meta.needsContext,
    temporary: meta.temporary === undefined ? session.temporary : meta.temporary,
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
      const activeRuns = { ...prev.activeRuns };
      for (const id of removedIds) delete activeRuns[id];
      return {
        ...prev,
        projects: prev.projects.filter((p) => p.id !== projectId),
        sessions: prev.sessions.filter((s) => s.projectId !== projectId && !removedIds.has(s.id)),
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
    case 'harnesses:updated': {
      const harnesses = evt.harnesses;
      if (!Array.isArray(harnesses)) return prev;
      return { ...prev, harnesses };
    }
    case 'settings:updated': {
      if (!evt.settings || typeof evt.settings !== 'object') return prev;
      return { ...prev, settings: { ...prev.settings, ...(evt.settings as { defaultHarnessId: string }) } };
    }
    default:
      return prev;
  }
}
