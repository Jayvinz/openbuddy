import type {
  AppState,
  Artifact,
  BranchList,
  ChangeSet,
  DirListing,
  Harness,
  PinnedRef,
  Project,
  ProjectFile,
  Session,
  SessionMeta,
  SidebarSettings,
  WorktreeInfo,
  WorktreeSettings,
  WorktreeStatus,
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
    /** Presence of this object asks the server to create the worktree before the task exists. */
    worktree?: { enabled: boolean; baseBranch?: string | null };
  }) =>
    request<{ session: Session; worktreeCreated: boolean; worktreeError: string | null }>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateSession: (
    id: string,
    payload: {
      title?: string;
      /** Only accepted when it equals the session's bound kernel — see docs §6. */
      harnessId?: string;
      model?: string | null;
      projectId?: string | null;
      pinned?: boolean;
      /** Archive / restore (docs §3.11). */
      archived?: boolean;
      /** Read state (docs §3.12.7). */
      unread?: boolean;
    },
  ) =>
    request<{ session: SessionMeta }>(`/api/sessions/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  /**
   * `deleteWorktree` defaults to false: deleting a task must not destroy uncommitted code
   * (docs §6.6). Cleanup failures come back in `worktreeError` while the task stays deleted.
   */
  deleteSession: (id: string, payload: { deleteWorktree?: boolean } = {}) =>
    request<{
      ok: true;
      sessionId: string;
      projectId: string | null;
      worktreeDeleted?: boolean;
      worktreeError?: string | null;
    }>(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE', body: JSON.stringify(payload) }),

  /**
   * Batch archive / delete (docs §3.11). One request per task: the caller owns concurrency,
   * progress and cancellation, and a mid-batch abort must leave finished tasks committed.
   */
  batchSessions: (action: 'archive' | 'delete', ids: string[]) =>
    request<{ ok: true; action: string; results: { id: string; success: boolean; error?: string }[] }>(
      '/api/sessions/batch',
      { method: 'POST', body: JSON.stringify({ action, ids }) },
    ),

  /**
   * Replace the "failure already looked at" set (docs §3.12.7).
   *
   * PUT, not PATCH: the server stores one set and replaces it wholesale, mirroring WorkBuddy's
   * `saveFailedSeenIds({ keep, dropped })`. Idempotent, so a retried request is harmless.
   */
  setFailedSeen: (ids: string[]) =>
    request<{ ids: string[] }>('/api/sidebar/failed-seen', {
      method: 'PUT',
      body: JSON.stringify({ ids }),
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

  /* ---------- Worktrees (docs §7.3) ---------- */

  isGitRepo: (cwd: string) =>
    request<{ isGit: boolean; repoRoot: string | null; error: string | null }>(
      `/api/worktrees/git?cwd=${encodeURIComponent(cwd)}`,
    ),

  listBranches: (cwd: string) =>
    request<BranchList>(`/api/worktrees/branches?cwd=${encodeURIComponent(cwd)}`),

  /** Only the 「拉取更新」 button fetches; opening the picker stays offline. */
  fetchBranches: (cwd: string) =>
    request<BranchList>(`/api/worktrees/branches/fetch`, { method: 'POST', body: JSON.stringify({ cwd }) }),

  getWorktreeCount: (cwd: string) =>
    request<{ count: number; repoCount: number; limit: number }>(
      `/api/worktrees/count?cwd=${encodeURIComponent(cwd)}`,
    ),

  createWorktree: (payload: { repoCwd: string; baseBranch: string | null }) =>
    request<WorktreeInfo>(`/api/worktrees`, { method: 'POST', body: JSON.stringify(payload) }),

  deleteWorktree: (payload: { repoCwd: string; worktreePath: string; taskBranch: string }) =>
    request<{ ok: true }>(`/api/worktrees`, { method: 'DELETE', body: JSON.stringify(payload) }),

  getWorktreeStatus: (path: string) =>
    request<WorktreeStatus>(`/api/worktrees/status?path=${encodeURIComponent(path)}`),

  /**
   * `sessionId` roots a worktree task's panel at its own checkout instead of the group folder
   * (docs §6.7). Omit it for drafts and normal tasks.
   */
  getProjectTree: (id: string, dir = '', sessionId = '') =>
    request<DirListing>(
      `/api/projects/${encodeURIComponent(id)}/tree?path=${encodeURIComponent(dir)}${
        sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ''
      }`,
    ),

  readProjectFile: (id: string, filePath: string, sessionId = '') =>
    request<{ file: ProjectFile }>(
      `/api/projects/${encodeURIComponent(id)}/file?path=${encodeURIComponent(filePath)}${
        sessionId ? `&sessionId=${encodeURIComponent(sessionId)}` : ''
      }`,
    ),

  getProjectChanges: (id: string, sessionId = '') =>
    request<ChangeSet>(
      `/api/projects/${encodeURIComponent(id)}/changes${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`,
    ),

  getProjectArtifacts: (id: string, sessionId?: string) =>
    request<{ artifacts: Artifact[] }>(
      `/api/projects/${encodeURIComponent(id)}/artifacts${sessionId ? `?sessionId=${encodeURIComponent(sessionId)}` : ''}`,
    ),

  updateSettings: (payload: {
    defaultHarnessId?: string;
    sidebar?: Partial<SidebarSettings>;
    /**
     * Current visual group order, sent only when flipping into manual mode so the list does not
     * jump (docs §3.6). The client knows the rendered order; the server cannot infer it.
     */
    groupOrder?: string[];
    worktreeRoot?: string | null;
    worktreeLimit?: number;
  }) =>
    request<{ settings: { defaultHarnessId: string; sidebar: SidebarSettings } & WorktreeSettings }>(
      '/api/settings',
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      },
    ),
};
