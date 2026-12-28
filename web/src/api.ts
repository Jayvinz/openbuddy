import type {
  AppState,
  Artifact,
  ChangeSet,
  DirListing,
  Harness,
  PinnedRef,
  Project,
  ProjectFile,
  Session,
  SessionMeta,
  SidebarSettings,
} from './types';

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers: {
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {}),
      },
    });
  } catch {
    throw new ApiError('无法连接到 OpenBuddy 服务，请确认本地服务仍在运行。', 0);
  }
  const text = await res.text();
  let data: unknown = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `请求失败（HTTP ${res.status}）`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export const api = {
  getState: () => request<AppState>('/api/state'),

  probeHarnesses: () => request<{ harnesses: Harness[] }>('/api/harnesses/probe', { method: 'POST' }),

  createProject: (payload: { name?: string; path?: string; folders?: { path: string; primary?: boolean }[] }) =>
    request<{ project: Project; createdDirectory: boolean }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateProject: (id: string, payload: { name?: string; pinned?: boolean; path?: string; folders?: { path: string; primary?: boolean }[] }) =>
    request<{ project: Project }>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  reorderProjects: (order: string[]) =>
    request<{ projects: Project[]; settings: SidebarSettings }>('/api/projects/reorder', {
      method: 'POST',
      body: JSON.stringify({ order }),
    }),

  pinProject: (id: string, pinned: boolean, beforeId: string | null = null) =>
    request<{ project: Project; projects: PinnedRef[]; sessions: PinnedRef[] }>(
      `/api/projects/${encodeURIComponent(id)}/pin`,
      {
        method: 'POST',
        body: JSON.stringify({ pinned, beforeId }),
      },
    ),

  pinSession: (id: string, pinned: boolean, beforeId: string | null = null) =>
    request<{ session: SessionMeta; projects: PinnedRef[]; sessions: PinnedRef[] }>(
      `/api/sessions/${encodeURIComponent(id)}/pin`,
      {
        method: 'POST',
        body: JSON.stringify({ pinned, beforeId }),
      },
    ),

  reorderPinned: (order: string[]) =>
    request<{ projects: PinnedRef[]; sessions: PinnedRef[] }>('/api/pinned/reorder', {
      method: 'POST',
      body: JSON.stringify({ order }),
    }),

  deleteProject: (id: string, payload: { deleteSessions?: boolean } = {}) =>
    request<{ ok: true; projectId: string; sessionIds: string[]; detachedSessionIds: string[] }>(
      `/api/projects/${encodeURIComponent(id)}`,
      { method: 'DELETE', body: JSON.stringify(payload) },
    ),

  createSession: (payload: {
    projectId: string | null;
    harnessId?: string;
    model?: string | null;
    temporary?: boolean;
    cwd?: string | null;
  }) =>
    request<{ session: Session }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSession: (
    id: string,
    payload: { title?: string; harnessId?: string; model?: string | null; projectId?: string | null; pinned?: boolean },
  ) =>
    request<{ session: SessionMeta; harnessChanged: boolean; contextMigrated: boolean }>(
      `/api/sessions/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),

  deleteSession: (id: string) =>
    request<{ ok: true; sessionId: string; projectId: string | null }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  sendMessage: (sessionId: string, content: string) =>
    request<{ runId: string; sessionId: string; messageId: string }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/messages`,
      { method: 'POST', body: JSON.stringify({ content }) },
    ),

  stopRun: (sessionId: string) =>
    request<{ ok: true; runId: string }>(`/api/sessions/${encodeURIComponent(sessionId)}/stop`, {
      method: 'POST',
    }),

  /** Folder health for the group editor; a folder may vanish without the group changing. */
  validateProjectFolders: (id: string) =>
    request<{ folders: { path: string; primary: boolean; exists: boolean }[] }>(
      `/api/projects/${encodeURIComponent(id)}/validate`,
    ),

  getProjectTree: (id: string, dir = '') =>
    request<DirListing>(`/api/projects/${encodeURIComponent(id)}/tree?path=${encodeURIComponent(dir)}`),

  readProjectFile: (id: string, filePath: string) =>
    request<{ file: ProjectFile }>(
      `/api/projects/${encodeURIComponent(id)}/file?path=${encodeURIComponent(filePath)}`,
    ),

  getProjectChanges: (id: string) =>
    request<ChangeSet>(`/api/projects/${encodeURIComponent(id)}/changes`),

  getProjectArtifacts: (id: string, sessionId?: string) =>
    request<{ artifacts: Artifact[] }>(
      `/api/projects/${encodeURIComponent(id)}/artifacts${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`,
    ),

  updateSettings: (payload: { defaultHarnessId?: string; sidebar?: Partial<SidebarSettings> }) =>
    request<{ settings: { defaultHarnessId: string; sidebar: SidebarSettings } }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
};
