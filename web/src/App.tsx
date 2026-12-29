import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { api } from './api';
import { applyEvent } from './events';
import { errorMessage } from './format';
import { resolveDrop, type DragPayload, type DropContext, type DropTarget } from './sidebar-drag';
import { sortGroups } from './sidebar-sections';
import { projectRemovalCopy } from './group-rules';
import type { AppState, Draft, GroupSortMode, PanelTab, PanelTabKind, Project, SectionKey, ServerEvent, Session, WorktreeStatus } from './types';
import {
  WORKTREE_CLEANUP_FAILED_TOAST,
  WORKTREE_FALLBACK_TOAST,
  deleteDialogCopy,
  shouldWarnWorktreeCount,
  worktreeBlockReason,
  worktreeCountWarning,
  worktreeDirtyDetail,
  worktreeDirtyWarning,
} from './worktree-rules';
import { EMPTY_FILTER, type TaskFilterState } from './sidebar-filter';
import { runBatchOperation, summarizeBatch, type BatchAction } from './sidebar-batch';
import { isSameSectionOrder } from './sidebar-sections-order';
import { MAX_FAILED_SEEN_IDS } from './sidebar-flags';
import { isMaxSessionsError } from './max-sessions';
import { batchConfirmCopy } from './components/BatchBar';
import { ArchivedTasksModal } from './components/ArchivedTasksModal';
import { BrandMark } from './components/BrandMark';
import { ChatPanel } from './components/ChatPanel';
import { ConfirmDialog, KernelManagerModal, RenameProjectModal } from './components/Modals';
import { GroupEditorModal } from './components/GroupEditorModal';
import { MoveToGroupModal } from './components/MoveToGroupModal';
import { TaskSearchModal } from './components/TaskSearchModal';
import { MaxSessionsDialog } from './components/MaxSessionsDialog';
import { RightPanel } from './components/RightPanel';
import { Sidebar } from './components/Sidebar';
import { WelcomeView } from './components/WelcomeView';

type ToastTone = 'info' | 'success' | 'error' | 'warning';
interface Toast {
  id: number;
  message: string;
  tone: ToastTone;
}
interface ConfirmState {
  title: string;
  description: string;
  confirmLabel: string;
  action: () => Promise<void>;
  /** Optional extra content above the actions (Worktree cleanup checkbox + dirty warning). */
  extra?: ReactNode;
  /** Blocks the confirm button (e.g. a worktree status probe is still running). */
  disabled?: boolean;
}

const FALLBACK_ORDER = ['omp', 'opencode', 'claude', 'codex', 'mock'];
const PANEL_WIDTH_DEFAULT = 456;
const PANEL_WIDTH_MIN = 320;
const PANEL_WIDTH_MAX = 760;
const PANEL_WIDTH_STORAGE = 'openbuddy.panel.width';
const PANEL_OPEN_STORAGE = 'openbuddy.panel.open';
type QuickPanelKey = 'browser' | 'folder' | 'changes' | 'scratch';

/** Every new draft starts with the Worktree switch off: the default must not touch git. */
function makeDraft(state: AppState, projectId: string | null): Draft {
  return {
    projectId,
    harnessId: pickDefaultHarness(state),
    model: '',
    worktree: { enabled: false, baseBranch: null },
  };
}

function pickDefaultHarness(state: AppState): string {
  const available = new Set(state.harnesses.filter((h) => h.available).map((h) => h.id));
  if (available.has(state.settings.defaultHarnessId)) return state.settings.defaultHarnessId;
  for (const id of FALLBACK_ORDER) {
    if (available.has(id)) return id;
  }
  return state.harnesses[0]?.id || 'mock';
}

function BootScreen() {
  return (
    <div className="boot-screen">
      <div className="boot-card">
        <BrandMark size={50} />
        <div className="boot-title">OpenBuddy</div>
        <div className="boot-sub">
          <Loader2 size={14} className="spin" /> 正在连接本地服务并检测执行内核…
        </div>
      </div>
    </div>
  );
}

function BootErrorScreen({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="boot-screen">
      <div className="boot-card boot-error">
        <BrandMark size={46} />
        <div className="boot-title">无法启动 OpenBuddy</div>
        <p className="boot-error-text">{message}</p>
        <p className="boot-error-hint">请确认本地服务正在运行（npm start 或 npm run dev），然后重试。</p>
        <button type="button" className="btn-primary" onClick={onRetry}>
          重新连接
        </button>
      </div>
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<AppState | null>(null);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const [bootNonce, setBootNonce] = useState(0);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [revealTick, setRevealTick] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [kernelManagerOpen, setKernelManagerOpen] = useState(false);
  const [renameProject, setRenameProject] = useState<Project | null>(null);
  /** The full group editor: `{ project: null }` means "create". */
  const [groupEditor, setGroupEditor] = useState<{ project: Project | null } | null>(null);
  /** Task whose "move to group" picker is open. */
  const [moveSession, setMoveSession] = useState<Session | null>(null);
  /** Set when the editor was opened from "save to new group": move the task on create. */
  const [pendingMoveSessionId, setPendingMoveSessionId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  /** Guide bubble shown when a group is dragged while sorted by activity (docs §3.6). */
  const [sortGuideOpen, setSortGuideOpen] = useState(false);
  /** Task search dialog (`Ctrl+K`, or the sidebar search button). */
  const [searchOpen, setSearchOpen] = useState(false);
  /** Status/date filter (docs §3.10); lives here so it survives sidebar re-renders. */
  const [taskFilter, setTaskFilter] = useState<TaskFilterState>(EMPTY_FILTER);
  /** "已归档的任务" browser (docs §3.11); batch archive is only reversible through this. */
  const [archivedOpen, setArchivedOpen] = useState(false);
  // Live-task ceiling dialog (docs §3.15). Opened by the server's refusal, closed by 「知道了」.
  const [maxSessionsOpen, setMaxSessionsOpen] = useState(false);
  /** Draft-time Worktree probe result for the group's primary folder (docs §6.4). */
  const [worktreeProbe, setWorktreeProbe] = useState<{
    cwd: string;
    isGit: boolean;
    currentBranch: string | null;
    count: number;
    limit: number;
  } | null>(null);
  /** True while the server creates a checkout before the task exists. */
  const [worktreeCreating, setWorktreeCreating] = useState(false);
  const [probing, setProbing] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);

  // ---------- right panel (workspace tabs) ----------
  const [panelOpen, setPanelOpen] = useState<boolean>(() => {
    try {
      const stored = window.localStorage.getItem(PANEL_OPEN_STORAGE);
      if (stored === '0') return false;
      if (stored === '1') return true;
    } catch {
      /* storage may be unavailable */
    }
    return window.innerWidth >= 1180;
  });
  const [panelMax, setPanelMax] = useState(false);
  const [panelWidth, setPanelWidth] = useState<number>(() => {
    try {
      const stored = Number(window.localStorage.getItem(PANEL_WIDTH_STORAGE));
      if (Number.isFinite(stored) && stored >= PANEL_WIDTH_MIN && stored <= PANEL_WIDTH_MAX) return Math.round(stored);
    } catch {
      /* ignore */
    }
    return PANEL_WIDTH_DEFAULT;
  });
  const panelTabSeq = useRef(0);
  const makePanelTab = useCallback((kind: PanelTabKind = 'new', patch: Partial<PanelTab> = {}): PanelTab => {
    panelTabSeq.current += 1;
    return { id: `tab_${Date.now().toString(36)}_${panelTabSeq.current}`, kind, ...patch };
  }, []);
  const [panelTabs, setPanelTabs] = useState<PanelTab[]>(() => [{ id: 'tab_initial', kind: 'new' }]);
  const [activePanelTabId, setActivePanelTabId] = useState<string | null>('tab_initial');

  // Derived before the early returns below so panel hooks always run unconditionally.
  const activeSession = state && activeSessionId ? state.sessions.find((s) => s.id === activeSessionId) || null : null;
  const activeProject = state && activeSession ? state.projects.find((p) => p.id === activeSession.projectId) || null : null;
  const draftProject = state && draft ? state.projects.find((p) => p.id === draft.projectId) || null : null;
  const showDraft = Boolean(draft && draftProject && !activeSession);

  /**
   * A task can be ungrouped (e.g. after its group was removed). ChatPanel only needs `project` for
   * the new-task page, so an ungrouped task gets a read-only stand-in built from its own cwd —
   * otherwise opening such a task would fall back to the welcome screen and look broken.
   */
  const ungroupedProject = useMemo<Project | null>(() => {
    if (!activeSession || activeSession.projectId || !activeSession.cwd) return null;
    const path = activeSession.cwd;
    const name = path.split(/[\\/]/).filter(Boolean).pop() || '未归组';
    return {
      id: `ungrouped:${activeSession.id}`,
      name,
      path,
      folders: [{ path, primary: true, displayName: null }],
      pinned: false,
      pinOrder: null,
      sortOrder: 0,
      sourceKind: 'user',
      lastActivityAt: activeSession.updatedAt,
      createdAt: activeSession.createdAt,
      updatedAt: activeSession.updatedAt,
    };
  }, [activeSession]);

  const chatProject = activeProject || ungroupedProject;
  const panelProject = activeProject || (showDraft ? draftProject : null);
  const panelProjectId = panelProject?.id || null;
  const panelVisible = panelOpen && Boolean(panelProject);

  useEffect(() => {
    try {
      window.localStorage.setItem(PANEL_OPEN_STORAGE, panelOpen ? '1' : '0');
    } catch {
      /* ignore */
    }
  }, [panelOpen]);

  useEffect(() => {
    try {
      window.localStorage.setItem(PANEL_WIDTH_STORAGE, String(panelWidth));
    } catch {
      /* ignore */
    }
  }, [panelWidth]);

  useEffect(() => {
    if (!panelOpen) setPanelMax(false);
  }, [panelOpen]);

  /**
   * `Ctrl+K` opens task search (WorkBuddy uses the same binding for its global search).
   *
   * Skipped while the user is typing in a field: `Ctrl+K` inside a textarea is not a shortcut
   * request, and hijacking it there would interrupt editing mid-sentence.
   */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'k' && event.key !== 'K') return;
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Keep at least one tab whenever the panel is visible, and keep the active tab valid.
  useEffect(() => {
    if (!panelOpen || !panelProjectId) return;
    if (panelTabs.length === 0) {
      const fresh = makePanelTab('new');
      setPanelTabs([fresh]);
      setActivePanelTabId(fresh.id);
      return;
    }
    if (!activePanelTabId || !panelTabs.some((tab) => tab.id === activePanelTabId)) {
      setActivePanelTabId(panelTabs[0].id);
    }
  }, [panelOpen, panelProjectId, panelTabs, activePanelTabId, makePanelTab]);

  // Switching projects resets the workbench tabs and drops scratch conversations from the old project.
  const prevPanelProjectId = useRef<string | null>(null);
  useEffect(() => {
    const previous = prevPanelProjectId.current;
    if (previous === panelProjectId) return;
    prevPanelProjectId.current = panelProjectId;
    if (previous) {
      for (const tab of panelTabs) {
        if (tab.kind === 'scratch' && tab.sessionId) void api.deleteSession(tab.sessionId).catch(() => {});
      }
    }
    if (panelProjectId) {
      const fresh = makePanelTab('new');
      setPanelTabs([fresh]);
      setActivePanelTabId(fresh.id);
      setPanelMax(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelProjectId, makePanelTab]);

  // Ctrl+Shift+B toggles the right panel, matching WorkBuddy.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'b') {
        if (!panelProjectId) return;
        event.preventDefault();
        setPanelOpen((value) => !value);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [panelProjectId]);

  const pushToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = (toastSeq.current += 1);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(
      () => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
      },
      // WorkBuddy's worktree count warning auto-dismisses after 6s (`duration: 6e3`); errors
      // linger a little longer than ordinary confirmations.
      tone === 'warning' ? 6000 : tone === 'error' ? 5600 : 3200,
    );
  }, []);

  // ---------- initial load ----------
  useEffect(() => {
    let cancelled = false;
    setBooting(true);
    setBootError(null);
    (async () => {
      try {
        const next = await api.getState();
        if (cancelled) return;
        setState(next);
        const initial = next.sessions.find((session) => !session.temporary);
        setActiveSessionId((current) => current ?? initial?.id ?? null);
      } catch (error) {
        if (!cancelled) setBootError(errorMessage(error));
      } finally {
        if (!cancelled) setBooting(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [bootNonce]);

  // ---------- live event stream ----------
  useEffect(() => {
    let source: EventSource | null = null;
    let hadError = false;
    source = new EventSource('/api/events');
    source.onopen = () => {
      if (hadError) {
        hadError = false;
        api
          .getState()
          .then((fresh) => setState(fresh))
          .catch(() => {});
      }
    };
    source.onerror = () => {
      hadError = true;
    };
    source.onmessage = (event) => {
      let evt: ServerEvent;
      try {
        evt = JSON.parse(event.data) as ServerEvent;
      } catch {
        return;
      }
      if (!evt || typeof evt.type !== 'string' || evt.type === 'hello') return;
      setState((prev) => (prev ? applyEvent(prev, evt) : prev));
    };
    return () => {
      source?.close();
    };
  }, []);

  // ---------- reconciliation with server state ----------
  useEffect(() => {
    if (!state) return;
    if (activeSessionId && !state.sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(null);
    }
  }, [state, activeSessionId]);

  useEffect(() => {
    if (!state || !draft) return;
    if (!state.projects.some((p) => p.id === draft.projectId)) {
      setDraft(null);
      return;
    }
    const selected = state.harnesses.find((h) => h.id === draft.harnessId);
    if (!selected || !selected.available) {
      const fallbackId = pickDefaultHarness(state);
      if (fallbackId !== draft.harnessId) {
        setDraft({ ...draft, harnessId: fallbackId, model: '' });
      }
    }
  }, [state, draft]);

  /**
   * Probe the group's primary folder when a draft opens: is it a git repo, what is its current
   * branch, and how many worktrees already exist. This only *reads*; nothing is created until the
   * first message is sent (docs §6.7).
   */
  const draftRepoCwd = useMemo(() => {
    if (!state || !draft?.projectId) return null;
    const project = state.projects.find((p) => p.id === draft.projectId);
    if (!project) return null;
    return (project.folders.find((f) => f.primary) || project.folders[0])?.path || project.path || null;
  }, [state, draft?.projectId]);

  const worktreeLimit = state?.settings.worktreeLimit ?? 50;

  useEffect(() => {
    if (!draftRepoCwd) {
      setWorktreeProbe(null);
      return;
    }
    let cancelled = false;
    Promise.allSettled([api.isGitRepo(draftRepoCwd), api.getWorktreeCount(draftRepoCwd), api.listBranches(draftRepoCwd)])
      .then(([gitRes, countRes, branchRes]) => {
        if (cancelled) return;
        const isGit = gitRes.status === 'fulfilled' ? gitRes.value.isGit : false;
        setWorktreeProbe({
          cwd: draftRepoCwd,
          isGit,
          // The picker reloads the list itself; here we only need the initial label.
          currentBranch: branchRes.status === 'fulfilled' ? branchRes.value.currentBranch : null,
          count: countRes.status === 'fulfilled' ? countRes.value.count : 0,
          limit: countRes.status === 'fulfilled' ? countRes.value.limit : worktreeLimit,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [draftRepoCwd, worktreeLimit]);

  /**
   * The picker refreshes the worktree count when it opens (WorkBuddy's chip does the same): the
   * count drives both the 25 soft reminder and the 50 ceiling, and another tab may have created
   * or cleaned a worktree since the draft opened.
   */
  const handleWorktreeCountChange = useCallback(
    (count: number, limit: number) => {
      setWorktreeProbe((prev) => (prev && prev.cwd === draftRepoCwd ? { ...prev, count, limit } : prev));
    },
    [draftRepoCwd],
  );

  /**
   * Soft reminder (docs §6.5): turning the Worktree switch on in a repository with >= 25 linked
   * worktrees shows a warning toast once. WorkBuddy keeps the "already warned" marker in a ref
   * keyed by repo cwd and resets it when the cwd changes, so switching repositories — or closing
   * and reopening the draft — warns again.
   */
  const worktreeWarnedRepo = useRef<string | null>(null);
  useEffect(() => {
    worktreeWarnedRepo.current = null;
  }, [draftRepoCwd]);
  useEffect(() => {
    if (!draft || !draftRepoCwd || worktreeProbe?.cwd !== draftRepoCwd) return;
    const alreadyWarned = worktreeWarnedRepo.current === draftRepoCwd;
    if (
      !shouldWarnWorktreeCount({
        isGit: worktreeProbe.isGit,
        count: worktreeProbe.count,
        enabled: draft.worktree.enabled,
        baseBranch: draft.worktree.baseBranch,
        currentBranch: worktreeProbe.currentBranch,
        limit: worktreeProbe.limit,
        alreadyWarned,
      })
    ) {
      return;
    }
    worktreeWarnedRepo.current = draftRepoCwd;
    pushToast(worktreeCountWarning(worktreeProbe.count, worktreeProbe.limit), 'warning');
  }, [draft, draftRepoCwd, worktreeProbe, pushToast]);

  // ---------- navigation ----------
  const handleSelectSession = (id: string) => {
    setDraft(null);
    setActiveSessionId(id);
    setSidebarOpen(false);
  };

  /**
   * Opening a search hit also expands its group: otherwise the task becomes the active
   * conversation while its row stays hidden inside a collapsed group, which looks like nothing
   * happened. `Sidebar` owns the collapse state, so the request goes through a DOM attribute
   * rather than lifting that state up for a single caller.
   */
  const handleOpenSearchHit = (session: Session) => {
    setSearchOpen(false);
    handleSelectSession(session.id);
    // Tell the sidebar to reveal the row even if its group was collapsed — and even if this task
    // was already the active one (no id change, so an id-based effect would never fire again).
    setRevealTick((n) => n + 1);
    if (session.projectId) {
      const row = document.querySelector<HTMLElement>(`[data-group-id="${session.projectId}"]`);
      row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  };

  const handleSelectDraft = () => {
    setActiveSessionId(null);
    setSidebarOpen(false);
  };

  const handleNewSession = (projectId: string) => {
    if (!state) return;
    setDraft(makeDraft(state, projectId));
    setActiveSessionId(null);
    setSidebarOpen(false);
  };

  // ---------- projects ----------
  /** Full editor, "create" path. Also used by "保存到新分组" so the task can move in at once. */
  const handleCreateGroup = async (payload: { name: string; folders: { path: string; primary: boolean }[] }) => {
    try {
      const res = await api.createProject(payload);
      setState((prev) => (prev ? applyEvent(prev, { type: 'project:created', project: res.project }) : prev));
      setGroupEditor(null);

      const moveId = pendingMoveSessionId;
      setPendingMoveSessionId(null);
      if (moveId) {
        await moveTaskTo(moveId, res.project.id);
        pushToast(`已保存到分组「${res.project.name}」`, 'success');
      } else {
        pushToast(
          res.createdDirectory ? `已创建目录并添加分组「${res.project.name}」` : '分组已保存',
          'success',
        );
        // Creating a group used to drop the user straight into a new task (the legacy modal did
        // that). Keep it: otherwise the first thing after creating a group is an empty screen.
        if (state) {
          setDraft(makeDraft(state, res.project.id));
          setActiveSessionId(null);
        }
        setSidebarOpen(false);
      }
    } catch (error) {
      pushToast(errorMessage(error), 'error');
      throw error;
    }
  };

  const handleSaveGroup = async (
    projectId: string,
    payload: { name: string; folders: { path: string; primary: boolean }[] },
  ) => {
    try {
      const res = await api.updateProject(projectId, payload);
      setState((prev) => (prev ? applyEvent(prev, { type: 'project:updated', project: res.project }) : prev));
      setGroupEditor(null);
      pushToast('分组已保存', 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
      throw error;
    }
  };

  /** Shared move path for the picker and "save to new group". Never touches the task's cwd. */
  const moveTaskTo = async (sessionId: string, projectId: string | null) => {
    const res = await api.updateSession(sessionId, { projectId });
    setState((prev) => (prev ? applyEvent(prev, { type: 'session:updated', session: res.session }) : prev));
    setMoveSession(null);
    const target = projectId ? state?.projects.find((p) => p.id === projectId) : null;
    pushToast(target ? `已移至分组「${target.name}」` : '已移出分组，任务在「最近」中', 'success');
  };

  const handleMoveSession = async (sessionId: string, projectId: string | null) => {
    try {
      await moveTaskTo(sessionId, projectId);
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  const handleRenameProject = async (projectId: string, name: string) => {
    const res = await api.updateProject(projectId, { name });
    setState((prev) => (prev ? applyEvent(prev, { type: 'project:updated', project: res.project }) : prev));
    setRenameProject(null);
    pushToast('分组已重命名', 'success');
  };

  /**
   * Removing a group keeps its tasks by default (WorkBuddy semantics): they become ungrouped and
   * stay reachable in the "recent" section. Deleting the conversations is a separate, explicit
   * decision, which is why the confirm text promises the tasks survive.
   */
  const requestDeleteProject = (project: Project) => {
    const tasks = state?.sessions.filter((s) => s.projectId === project.id) || [];
    const count = tasks.length;
    // The checkbox owns no component state: re-render goes through `setConfirm`, exactly like the
    // worktree cleanup toggle, so the copy and the request body can never disagree.
    const removalState = { deleteConversations: false };

    const renderExtra = (checked: boolean) => (
      <div className="wt-delete-extra">
        <label className="wt-delete-check">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => {
              removalState.deleteConversations = event.target.checked;
              setConfirm((prev) =>
                prev ? { ...prev, description: projectRemovalCopy(project, count, event.target.checked), extra: renderExtra(event.target.checked) } : prev,
              );
            }}
          />
          {/* Verbatim `delete.space.dialog.deleteConversations`. */}
          <span>同时删除该分组下的所有对话</span>
        </label>
      </div>
    );

    setConfirm({
      title: '移除分组',
      description: projectRemovalCopy(project, count, false),
      confirmLabel: '确认移除',
      extra: count > 0 ? renderExtra(false) : undefined,
      action: async () => {
        const deleteSessions = removalState.deleteConversations;
        try {
          const res = await api.deleteProject(project.id, { deleteSessions });
          setState((prev) =>
            prev
              ? applyEvent(prev, {
                  type: 'project:deleted',
                  projectId: project.id,
                  sessionIds: res.sessionIds,
                  detachedSessionIds: res.detachedSessionIds,
                })
              : prev,
          );
          if (draft?.projectId === project.id) setDraft(null);
          pushToast(
            deleteSessions
              ? `已移除分组「${project.name}」，${res.sessionIds.length} 个任务已删除`
              : res.detachedSessionIds.length > 0
                ? `已移除分组，${res.detachedSessionIds.length} 个任务已移到「最近」`
                : `已移除分组「${project.name}」`,
            'success',
          );
        } catch (error) {
          pushToast(errorMessage(error), 'error');
        } finally {
          setConfirm(null);
        }
      },
    });
  };

  const handleCopyPath = async (project: Project) => {
    try {
      await navigator.clipboard.writeText(project.path);
      pushToast('已复制分组路径', 'success');
    } catch {
      pushToast('复制失败，请手动复制分组路径', 'error');
    }
  };

  // ---------- pinning & sidebar sorting ----------
  const handleTogglePinProject = async (project: Project) => {
    try {
      const res = await api.pinProject(project.id, !project.pinned);
      setState((prev) => (prev ? applyEvent(prev, { type: 'project:updated', project: res.project }) : prev));
      pushToast(project.pinned ? '已取消置顶' : '已置顶', 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  const handleTogglePinSession = async (session: Session) => {
    try {
      const res = await api.pinSession(session.id, !session.pinned);
      setState((prev) => (prev ? applyEvent(prev, { type: 'session:updated', session: res.session }) : prev));
      pushToast(session.pinned ? '已取消置顶' : '已置顶', 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  const handleSetGroupSortMode = async (mode: GroupSortMode) => {
    try {
      // Flipping into manual mode must keep the order the user is looking at (docs §3.6).
      // Only the client knows the rendered order — `updatedAt` mode sorts by `lastActivityAt`,
      // which the raw `sortOrder` values from the v2 migration do not reflect.
      const groupOrder =
        mode === 'manual' && state ? sortGroups(state.projects, 'updatedAt').map((project) => project.id) : undefined;
      const res = await api.updateSettings({ sidebar: { groupSortMode: mode }, groupOrder });
      setState((prev) => (prev ? applyEvent(prev, { type: 'settings:updated', settings: res.settings }) : prev));
      pushToast(mode === 'manual' ? '已切换为手动排序' : '已切换为更新时间排序', 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };
  const handleSetHideOtherInRecent = async (hidden: boolean) => {
    try {
      const res = await api.updateSettings({ sidebar: { hideOtherSectionsInRecent: hidden } });
      setState((prev) => (prev ? applyEvent(prev, { type: 'settings:updated', settings: res.settings }) : prev));
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  /**
   * Persist a section-header drag (docs §3.14).
   *
   * The new order is applied optimistically *before* the request: a header that snaps back for
   * 200ms and then jumps reads as a failed drag. On error the previous order is restored, so the
   * UI never claims a state the server rejected.
   */
  const handleSetSectionOrder = async (order: SectionKey[]) => {
    const previous = state?.settings.sidebar.sectionOrder ?? null;
    if (previous && isSameSectionOrder(order, previous)) return;
    setState((prev) =>
      prev
        ? applyEvent(prev, {
            type: 'settings:updated',
            settings: { ...prev.settings, sidebar: { ...prev.settings.sidebar, sectionOrder: order } },
          })
        : prev,
    );
    try {
      const res = await api.updateSettings({ sidebar: { sectionOrder: order } });
      setState((prev) => (prev ? applyEvent(prev, { type: 'settings:updated', settings: res.settings }) : prev));
    } catch (error) {
      if (previous) {
        setState((prev) =>
          prev
            ? applyEvent(prev, {
                type: 'settings:updated',
                settings: { ...prev.settings, sidebar: { ...prev.settings.sidebar, sectionOrder: previous } },
              })
            : prev,
        );
      }
      pushToast(errorMessage(error), 'error');
    }
  };

  /**
   * Mark a task read (docs §3.12.7).
   *
   * Optimistic and fire-and-forget: a failing PATCH must not block opening the task, and the local
   * flag is only a visual nicety that the next `/api/state` would correct anyway. The server is
   * the source of truth so every window agrees.
   */
  const handleMarkSessionRead = (session: Session) => {
    if (!session.unread) return;
    setState((prev) =>
      prev
        ? applyEvent(prev, { type: 'session:updated', session: { ...session, unread: false }, harnessChanged: false, contextMigrated: false })
        : prev,
    );
    void api.updateSession(session.id, { unread: false }).catch(() => {});
  };

  /**
   * Acknowledge a failure (docs §3.12.7).
   *
   * Adds the id to `failedSeenIds`, which suppresses the failed flag for that task. Matching
   * WorkBuddy, this is a *whole-set* write rather than a per-id flag on the session: "seen" is a
   * per-user reading state, not a property of the task.
   *
   * Not awaited by the click path — the flag disappearing is the feedback.
   */
  const handleSeeFailure = (session: Session) => {
    const seen = state?.settings.sidebar.failedSeenIds ?? [];
    if (seen.includes(session.id)) return;
    const next = [...seen, session.id].slice(-MAX_FAILED_SEEN_IDS);
    setState((prev) =>
      prev
        ? applyEvent(prev, {
            type: 'settings:updated',
            settings: { ...prev.settings, sidebar: { ...prev.settings.sidebar, failedSeenIds: next } },
          })
        : prev,
    );
    void api.setFailedSeen(next).catch(() => {});
  };

  // ---------- drag & drop (docs §3.3–3.6) ----------
  /**
   * Single entry point for every drag gesture. The *decision* lives in
   * `sidebar-drag.ts#resolveDrop`; this only performs the resulting call, so the rules stay
   * testable without a DOM.
   */
  const handleSidebarDrop = async (payload: DragPayload, target: DropTarget, ctx: DropContext) => {
    const action = resolveDrop(payload, target, ctx);
    try {
      switch (action.type) {
        case 'move-task': {
          const res = await api.updateSession(action.sessionId, { projectId: action.projectId });
          setState((prev) => (prev ? applyEvent(prev, { type: 'session:updated', session: res.session }) : prev));
          const to = action.projectId ? state?.projects.find((p) => p.id === action.projectId) : null;
          pushToast(to ? `已移至分组「${to.name}」` : '已移出分组，任务在「最近」中', 'success');
          return;
        }
        case 'pin': {
          if (action.kind === 'group') {
            const res = await api.pinProject(action.id, true, action.beforeKey);
            setState((prev) =>
              prev
                ? applyEvent(
                    applyEvent(prev, { type: 'project:updated', project: res.project }),
                    { type: 'pinned:changed', projects: res.projects, sessions: res.sessions },
                  )
                : prev,
            );
          } else {
            const res = await api.pinSession(action.id, true, action.beforeKey);
            setState((prev) =>
              prev
                ? applyEvent(
                    applyEvent(prev, { type: 'session:updated', session: res.session }),
                    { type: 'pinned:changed', projects: res.projects, sessions: res.sessions },
                  )
                : prev,
            );
          }
          pushToast('已置顶', 'success');
          return;
        }
        case 'reorder-groups': {
          const res = await api.reorderProjects(action.order);
          setState((prev) =>
            prev
              ? applyEvent(prev, { type: 'projects:reordered', projects: res.projects, settings: res.settings })
              : prev,
          );
          return;
        }
        case 'reorder-pinned': {
          const res = await api.reorderPinned(action.order);
          setState((prev) =>
            prev ? applyEvent(prev, { type: 'pinned:changed', projects: res.projects, sessions: res.sessions }) : prev,
          );
          return;
        }
        case 'blocked': {
          // Silent refusal reads as a broken drag, so explain how to unlock it.
          setSortGuideOpen(true);
          return;
        }
        default:
          return;
      }
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  const applySortGuide = async () => {
    setSortGuideOpen(false);
    try {
      // Same freeze as the menu path: the guide appears *because* a drag was refused, so the user
      // is looking at the `updatedAt` order and expects it to stay put.
      const groupOrder = state ? sortGroups(state.projects, 'updatedAt').map((project) => project.id) : [];
      const res = await api.updateSettings({ sidebar: { groupSortMode: 'manual' }, groupOrder });
      setState((prev) => (prev ? applyEvent(prev, { type: 'settings:updated', settings: res.settings }) : prev));
      pushToast('已切换为手动排序，现在可以拖动分组调整顺序', 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  // ---------- batch operations (docs §3.11) ----------
  /**
   * One confirmation, then a per-task fan-out with progress and cancellation.
   *
   * The count in the dialog and the ids actually touched are the same list: the caller passes the
   * ids it already filtered by visibility and selectability, so a task that started running in the
   * meantime is rejected by the server rather than silently skipped.
   */
  const handleBatchAction = (
    action: BatchAction,
    ids: string[],
    hooks: { signal: AbortSignal; onProgress: (completed: number, total: number) => void },
  ): Promise<void> =>
    new Promise((resolve) => {
      const copy = batchConfirmCopy(action, ids.length);
      setConfirm({
        title: copy.title,
        description: copy.content,
        confirmLabel: copy.okLabel,
        action: async () => {
          setConfirm(null);
          if (ids.length === 0) {
            resolve();
            return;
          }
          try {
            const result = await runBatchOperation({
              action,
              sessions: ids.map((id) => ({ id })),
              signal: hooks.signal,
              onProgress: hooks.onProgress,
              worker: async (session) => {
                const res = await api.batchSessions(action, [session.id]);
                const row = res.results[0];
                return { success: Boolean(row?.success) };
              },
            });
            const toast = summarizeBatch(result, hooks.signal.aborted);
            // `warning` (partial success) has no dedicated toast tone; it reads as an error
            // because the user has tasks that did NOT get archived or deleted.
            const tone: ToastTone =
              toast.tone === 'success' ? 'success' : toast.tone === 'info' ? 'info' : 'error';
            pushToast(toast.message, tone);
          } catch (error) {
            pushToast(errorMessage(error), 'error');
          } finally {
            resolve();
          }
        },
      });
    });

  const archivedCount = useMemo(
    () => state?.sessions.filter((session) => Boolean(session.archivedAt)).length ?? 0,
    [state?.sessions],
  );

  /** Restore or permanently delete one archived task. */
  const handleRestoreSession = async (session: Session) => {
    try {
      const res = await api.updateSession(session.id, { archived: false });
      setState((prev) =>
        prev ? applyEvent(prev, { type: 'session:updated', session: res.session, harnessChanged: false, contextMigrated: false }) : prev,
      );
      pushToast('任务已恢复', 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  const handleDeleteArchived = (session: Session) => {
    setConfirm({
      title: '永久删除任务',
      description: `将永久删除「${session.title}」及其全部对话记录，此操作无法恢复。`,
      confirmLabel: '永久删除',
      action: async () => {
        try {
          await api.deleteSession(session.id);
          pushToast('任务已删除', 'success');
        } catch (error) {
          pushToast(errorMessage(error), 'error');
        } finally {
          setConfirm(null);
        }
      },
    });
  };

  // ---------- sessions ----------
  /**
   * Three-layer delete confirmation (docs §6.6).
   *
   * A worktree task must not reuse the normal copy, or the user believes they are only removing a
   * record while uncommitted code is on the line. The cleanup checkbox defaults to *unchecked*.
   */
  const requestDeleteSession = (session: Session) => {
    const copy = deleteDialogCopy(session);
    const worktree = session.worktree;

    if (!worktree?.worktreePath) {
      setConfirm({
        title: copy.title,
        description: copy.description,
        confirmLabel: copy.confirmLabel,
        action: async () => {
          try {
            await api.deleteSession(session.id);
            if (activeSessionId === session.id) setActiveSessionId(null);
            pushToast('会话已删除', 'success');
          } catch (error) {
            pushToast(errorMessage(error), 'error');
          } finally {
            setConfirm(null);
          }
        },
      });
      return;
    }

    // Probe uncommitted changes before rendering the dialog so the warning is already there.
    setConfirm({
      title: copy.title,
      description: '正在读取 Worktree 状态…',
      confirmLabel: copy.confirmLabel,
      disabled: true,
      action: async () => {},
    });

    void api
      .getWorktreeStatus(worktree.worktreePath)
      .then((status) => {
        const cleanupState = { checked: copy.cleanupDefault, status };
        const renderExtra = (state: { checked: boolean; status: WorktreeStatus }) => (
          <div className="wt-delete-extra">
            <label className="wt-delete-check">
              <input
                type="checkbox"
                checked={state.checked}
                onChange={(event) => {
                  cleanupState.checked = event.target.checked;
                  // Re-render the dialog with the new state (the checkbox owns no component state).
                  setConfirm((prev) =>
                    prev
                      ? {
                          ...prev,
                          extra: renderExtra({ ...cleanupState, checked: event.target.checked }),
                        }
                      : prev,
                  );
                }}
              />
              <span>{copy.cleanupLabel}</span>
            </label>
            {state.checked && worktreeDirtyWarning(state.status) ? (
              <div className="wt-delete-warn" role="alert">
                <strong>{worktreeDirtyWarning(state.status)}</strong>
                <p>{worktreeDirtyDetail(state.status)}</p>
              </div>
            ) : null}
          </div>
        );

        setConfirm({
          title: copy.title,
          description: copy.description,
          confirmLabel: copy.confirmLabel,
          extra: renderExtra(cleanupState),
          action: async () => {
            const deleteWorktree = cleanupState.checked;
            try {
              const res = await api.deleteSession(session.id, { deleteWorktree });
              if (activeSessionId === session.id) setActiveSessionId(null);
              if (deleteWorktree && res.worktreeError) {
                // The record is already gone; the files are not. Say exactly that.
                pushToast(WORKTREE_CLEANUP_FAILED_TOAST, 'error');
              } else if (deleteWorktree) {
                pushToast('任务与 Worktree 已删除', 'success');
              } else {
                pushToast('任务已删除，Worktree 文件已保留在磁盘上', 'success');
              }
            } catch (error) {
              pushToast(errorMessage(error), 'error');
            } finally {
              setConfirm(null);
            }
          },
        });
      })
      .catch(() => {
        // A failed probe must not block deletion: fall back to the plain copy with no warning.
        const cleanupState = { checked: copy.cleanupDefault, status: null as WorktreeStatus | null };
        setConfirm({
          title: copy.title,
          description: copy.description,
          confirmLabel: copy.confirmLabel,
          extra: (
            <div className="wt-delete-extra">
              <label className="wt-delete-check">
                <input
                  type="checkbox"
                  checked={cleanupState.checked}
                  onChange={(event) => {
                    cleanupState.checked = event.target.checked;
                    setConfirm((prev) => (prev ? { ...prev, extra: prev.extra } : prev));
                  }}
                />
                <span>{copy.cleanupLabel}</span>
              </label>
            </div>
          ),
          action: async () => {
            const deleteWorktree = cleanupState.checked;
            try {
              const res = await api.deleteSession(session.id, { deleteWorktree });
              if (activeSessionId === session.id) setActiveSessionId(null);
              if (deleteWorktree && res.worktreeError) pushToast(WORKTREE_CLEANUP_FAILED_TOAST, 'error');
              else pushToast(deleteWorktree ? '任务与 Worktree 已删除' : '任务已删除，Worktree 文件已保留在磁盘上', 'success');
            } catch (error) {
              pushToast(errorMessage(error), 'error');
            } finally {
              setConfirm(null);
            }
          },
        });
      });
  };

  // ---------- kernel / model configuration ----------
  const configureDraft = (patch: { harnessId?: string; model?: string }) => {
    setDraft((prev) => {
      if (!prev) return prev;
      if (patch.harnessId !== undefined) {
        const harnessChanged = patch.harnessId !== prev.harnessId;
        return {
          ...prev,
          harnessId: patch.harnessId,
          model: patch.model !== undefined ? patch.model : harnessChanged ? '' : prev.model,
        };
      }
      if (patch.model !== undefined) return { ...prev, model: patch.model };
      return prev;
    });
  };

  const configureSession = async (session: Session, patch: { harnessId?: string; model?: string }) => {
    try {
      if (patch.harnessId !== undefined && patch.harnessId !== session.harnessId) {
        const res = await api.updateSession(session.id, { harnessId: patch.harnessId });
        setState((prev) =>
          prev
            ? applyEvent(prev, {
                type: 'session:updated',
                session: res.session,
                harnessChanged: res.harnessChanged,
                contextMigrated: res.contextMigrated,
              })
            : prev,
        );
        const nextHarness = state?.harnesses.find((h) => h.id === patch.harnessId);
        const name = nextHarness?.name || patch.harnessId;
        pushToast(
          res.contextMigrated
            ? `已切换至 ${name}，下一轮会自动携带此前对话摘要`
            : `已切换至 ${name}`,
          'success',
        );
        return;
      }
      if (patch.model !== undefined && (patch.model || '') !== (session.model || '')) {
        const res = await api.updateSession(session.id, { model: patch.model });
        setState((prev) =>
          prev
            ? applyEvent(prev, {
                type: 'session:updated',
                session: res.session,
                harnessChanged: false,
                contextMigrated: res.contextMigrated,
              })
            : prev,
        );
        pushToast(patch.model ? `模型已设为 ${patch.model}` : '已恢复使用 CLI 默认模型', 'success');
      }
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  const handleProbe = async () => {
    setProbing(true);
    try {
      const res = await api.probeHarnesses();
      setState((prev) => (prev ? applyEvent(prev, { type: 'harnesses:updated', harnesses: res.harnesses }) : prev));
      const ready = res.harnesses.filter((h) => h.available).length;
      pushToast(`检测完成：${ready}/${res.harnesses.length} 个内核可用`, 'info');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    } finally {
      setProbing(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    try {
      const res = await api.updateSettings({ defaultHarnessId: id });
      setState((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...res.settings } } : prev));
      const name = state?.harnesses.find((h) => h.id === id)?.name || id;
      pushToast(`默认内核已设为 ${name}`, 'success');
    } catch (error) {
      pushToast(errorMessage(error), 'error');
    }
  };

  // ---------- sending ----------
  const sendExisting = async (sessionId: string, content: string) => {
    try {
      await api.sendMessage(sessionId, content);
    } catch (error) {
      pushToast(errorMessage(error), 'error');
      throw error;
    }
  };

  const sendDraft = async (content: string) => {
    const current = draft;
    if (!current) return;
    let createdId: string | null = null;
    const wantsWorktree = current.worktree.enabled && Boolean(draftRepoCwd);
    try {
      if (wantsWorktree) setWorktreeCreating(true);
      const created = await api.createSession({
        projectId: current.projectId,
        harnessId: current.harnessId,
        model: current.model || null,
        // The server creates the checkout inside this request, so a failed send never leaves an
        // orphan directory. A failed *worktree* falls back to a normal task and reports why.
        worktree: wantsWorktree
          ? { enabled: true, baseBranch: current.worktree.baseBranch }
          : undefined,
      });
      createdId = created.session.id;
      if (wantsWorktree && created.worktreeError) {
        pushToast(`${WORKTREE_FALLBACK_TOAST}（${created.worktreeError}）`, 'error');
      } else if (created.worktreeCreated) {
        pushToast(`已创建独立工作区：${created.session.worktree?.taskBranch || 'worktree'}`, 'success');
      }
      setState((prev) => (prev ? applyEvent(prev, { type: 'session:created', session: created.session }) : prev));
      setDraft((prev) => (prev === current ? null : prev));
      setActiveSessionId(created.session.id);
      await api.sendMessage(created.session.id, content);
    } catch (error) {
      if (createdId) {
        pushToast(`会话已创建，但发送失败：${errorMessage(error)}`, 'error');
      } else if (isMaxSessionsError(errorMessage(error))) {
        // The server refused before creating anything, so this is not an error toast: WorkBuddy
        // shows a dialog that names the way out (docs §3.15).
        setMaxSessionsOpen(true);
      } else {
        pushToast(errorMessage(error), 'error');
      }
      throw error;
    } finally {
      setWorktreeCreating(false);
    }
  };

  const stopRun = async (sessionId: string) => {
    try {
      await api.stopRun(sessionId);
    } catch (error) {
      const message = errorMessage(error);
      if (!/没有正在运行/.test(message)) pushToast(message, 'error');
    }
  };

  // ---------- render ----------
  if (booting) return <BootScreen />;
  if (bootError || !state) {
    return <BootErrorScreen message={bootError || '无法获取应用状态'} onRetry={() => setBootNonce((n) => n + 1)} />;
  }

  // ---------- right panel handlers ----------
  const togglePanel = () => setPanelOpen((value) => !value);

  const addPanelTab = () => {
    const fresh = makePanelTab('new');
    setPanelTabs((prev) => [...prev, fresh]);
    setActivePanelTabId(fresh.id);
  };

  const selectPanelTab = (id: string) => setActivePanelTabId(id);

  const updatePanelTab = (id: string, patch: Partial<PanelTab>) => {
    setPanelTabs((prev) => prev.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)));
  };

  const closePanelTab = (id: string) => {
    const index = panelTabs.findIndex((tab) => tab.id === id);
    if (index < 0) return;
    const closing = panelTabs[index];
    if (closing.kind === 'scratch' && closing.sessionId) {
      void api.deleteSession(closing.sessionId).catch(() => {});
    }
    const next = panelTabs.filter((tab) => tab.id !== id);
    setPanelTabs(next);
    if (activePanelTabId === id) {
      const fallback = next[index] || next[index - 1] || null;
      setActivePanelTabId(fallback ? fallback.id : null);
      if (next.length === 0) setPanelOpen(false);
    }
  };

  const quickPanelAction = (key: QuickPanelKey) => {
    const fresh = makePanelTab(key);
    setPanelTabs((prev) => [...prev, fresh]);
    setActivePanelTabId(fresh.id);
  };

  const openPanelFile = (filePath: string) => {
    const existing = panelTabs.find((tab) => tab.kind === 'file' && tab.target === filePath);
    if (existing) {
      setActivePanelTabId(existing.id);
      return;
    }
    const fresh = makePanelTab('file', { target: filePath });
    setPanelTabs((prev) => [...prev, fresh]);
    setActivePanelTabId(fresh.id);
  };

  const startPanelResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = panelWidth;
    const onMove = (moveEvent: PointerEvent) => {
      const viewportCap = Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, window.innerWidth - 360 - 420));
      const next = Math.min(viewportCap, Math.max(PANEL_WIDTH_MIN, startWidth + (startX - moveEvent.clientX)));
      setPanelWidth(Math.round(next));
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      document.body.classList.remove('rp-resizing');
    };
    document.body.classList.add('rp-resizing');
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div className="app-shell">
      <Sidebar
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        state={state}
        activeSessionId={activeSession?.id ?? null}
        draft={draft}
        onSelectSession={handleSelectSession}
        onSelectDraft={handleSelectDraft}
        onNewSession={handleNewSession}
        onNewProject={() => setGroupEditor({ project: null })}
        onOpenSearch={() => setSearchOpen(true)}
        filter={taskFilter}
        onFilterChange={setTaskFilter}
        archivedCount={archivedCount}
        onOpenArchived={() => setArchivedOpen(true)}
        onBatchAction={handleBatchAction}
        onOpenKernelManager={() => setKernelManagerOpen(true)}
        onRenameProject={(project) => setRenameProject(project)}
        onEditProject={(project) => setGroupEditor({ project })}
        onDeleteProject={requestDeleteProject}
        onCopyPath={(project) => void handleCopyPath(project)}
        onDeleteSession={requestDeleteSession}
        onMoveSession={(session) => setMoveSession(session)}
        onTogglePinProject={(project) => void handleTogglePinProject(project)}
        onTogglePinSession={(session) => void handleTogglePinSession(session)}
        onSetGroupSortMode={(mode) => void handleSetGroupSortMode(mode)}
        onSetHideOtherInRecent={(hidden) => void handleSetHideOtherInRecent(hidden)}
        onSetSectionOrder={(order) => void handleSetSectionOrder(order)}
        onMarkSessionRead={handleMarkSessionRead}
        revealTick={revealTick}
        onSeeFailure={handleSeeFailure}
        onDrop={(payload, target, ctx) => void handleSidebarDrop(payload, target, ctx)}
      />
      {sidebarOpen ? <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" /> : null}

      <div className={`workspace ${panelVisible && panelMax ? 'panel-max' : ''}`}>
        {activeSession && chatProject ? (
          <ChatPanel
            key={`session:${activeSession.id}`}
            mode="session"
            project={chatProject}
            session={activeSession}
            harnesses={state.harnesses}
            running={Boolean(state.activeRuns[activeSession.id])}
            probing={probing}
            panelOpen={panelVisible}
            onTogglePanel={togglePanel}
            onOpenSidebar={() => setSidebarOpen(true)}
            onConfigure={(patch) => void configureSession(activeSession, patch)}
            onSend={(content) => sendExisting(activeSession.id, content)}
            onStop={() => void stopRun(activeSession.id)}
            onProbe={handleProbe}
          />
        ) : showDraft && draft && draftProject ? (
          <ChatPanel
            key={`draft:${draft.projectId}`}
            mode="draft"
            project={draftProject}
            draft={draft}
            harnesses={state.harnesses}
            running={false}
            probing={probing}
            panelOpen={panelVisible}
            onTogglePanel={togglePanel}
            onOpenSidebar={() => setSidebarOpen(true)}
            onConfigure={configureDraft}
            onSend={sendDraft}
            onStop={() => {}}
            onProbe={handleProbe}
            worktree={
              draftRepoCwd
                ? {
                    cwd: draftRepoCwd,
                    enabled: draft.worktree.enabled,
                    baseBranch: draft.worktree.baseBranch,
                    currentBranch: worktreeProbe?.cwd === draftRepoCwd ? worktreeProbe.currentBranch : null,
                    blockReason: worktreeBlockReason({
                      isGit: worktreeProbe?.cwd === draftRepoCwd ? worktreeProbe.isGit : true,
                      count: worktreeProbe?.count ?? 0,
                      limit: worktreeProbe?.limit ?? worktreeLimit,
                    }),
                    onToggle: (enabled) =>
                      setDraft((prev) => (prev ? { ...prev, worktree: { ...prev.worktree, enabled } } : prev)),
                    onSelectBranch: (branch) =>
                      setDraft((prev) =>
                        prev
                          ? {
                              ...prev,
                              // Picking a base branch is the intent to use a worktree.
                              worktree: { enabled: true, baseBranch: branch },
                            }
                          : prev,
                      ),
                    onCountChange: handleWorktreeCountChange,
                  }
                : null
            }
            worktreeCreating={worktreeCreating}
          />
        ) : (
          <WelcomeView
            state={state}
            onOpenSidebar={() => setSidebarOpen(true)}
            onNewProject={() => setGroupEditor({ project: null })}
            onSelectSession={handleSelectSession}
            onOpenKernelManager={() => setKernelManagerOpen(true)}
          />
        )}

        {panelVisible && panelProject ? (
          <RightPanel
            project={panelProject}
            session={activeSession}
            harnesses={state.harnesses}
            sessions={state.sessions}
            activeRuns={state.activeRuns}
            tabs={panelTabs}
            activeTabId={activePanelTabId}
            maximized={panelMax}
            width={panelWidth}
            onSelectTab={selectPanelTab}
            onAddTab={addPanelTab}
            onCloseTab={closePanelTab}
            onUpdateTab={updatePanelTab}
            onQuickAction={quickPanelAction}
            onOpenFile={openPanelFile}
            onToggleMax={() => setPanelMax((value) => !value)}
            onClosePanel={() => {
              setPanelOpen(false);
              setPanelMax(false);
            }}
            onResizeStart={startPanelResize}
            onToast={pushToast}
          />
        ) : null}
      </div>

      <KernelManagerModal
        open={kernelManagerOpen}
        onClose={() => setKernelManagerOpen(false)}
        harnesses={state.harnesses}
        defaultHarnessId={pickDefaultHarness(state)}
        probing={probing}
        onProbe={handleProbe}
        onSetDefault={handleSetDefault}
      />
      <RenameProjectModal
        project={renameProject}
        onClose={() => setRenameProject(null)}
        onRename={handleRenameProject}
      />
      <GroupEditorModal
        open={Boolean(groupEditor)}
        project={groupEditor?.project ?? null}
        projects={state?.projects ?? []}
        workspaceRoot={state?.app.workspaceRoot ?? ''}
        onClose={() => {
          setGroupEditor(null);
          setPendingMoveSessionId(null);
        }}
        onCreate={handleCreateGroup}
        onSave={handleSaveGroup}
        onValidate={async (id) => (await api.validateProjectFolders(id)).folders}
      />
      <MoveToGroupModal
        open={Boolean(moveSession)}
        session={moveSession}
        projects={state?.projects ?? []}
        sessions={state?.sessions ?? []}
        onClose={() => setMoveSession(null)}
        onMove={handleMoveSession}
        onCreateNew={() => {
          setPendingMoveSessionId(moveSession?.id ?? null);
          setGroupEditor({ project: null });
        }}
      />
      <TaskSearchModal
        open={searchOpen}
        sessions={state?.sessions ?? []}
        projects={state?.projects ?? []}
        activeRuns={state?.activeRuns ?? {}}
        onClose={() => setSearchOpen(false)}
        onOpen={handleOpenSearchHit}
      />
      <ArchivedTasksModal
        open={archivedOpen}
        sessions={state?.sessions ?? []}
        projects={state?.projects ?? []}
        onClose={() => setArchivedOpen(false)}
        onRestore={(session) => void handleRestoreSession(session)}
        onDelete={handleDeleteArchived}
      />
      <MaxSessionsDialog open={maxSessionsOpen} onClose={() => setMaxSessionsOpen(false)} />
      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title || ''}
        description={confirm?.description || ''}
        confirmLabel={confirm?.confirmLabel || '确认'}
        extra={confirm?.extra}
        disabled={confirm?.disabled}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm) await confirm.action();
        }}
      />

      {/* Explains why a group drag did nothing; a silent refusal reads as a broken drag. */}
      {sortGuideOpen ? (
        <div className="sort-guide" role="dialog" aria-label="切换为手动排序">
          <div className="sort-guide-title">想拖动分组调整顺序？</div>
          <p className="sort-guide-desc">当前按更新时间排序。切换为「手动排序」后，即可拖动分组调整顺序。</p>
          <div className="sort-guide-actions">
            <button type="button" className="btn-secondary" onClick={() => setSortGuideOpen(false)}>
              暂不切换
            </button>
            <button type="button" className="btn-primary" onClick={() => void applySortGuide()}>
              切换为手动排序
            </button>
          </div>
        </div>
      ) : null}

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`} role="status">
            {toast.tone === 'success' ? (
              <CheckCircle2 size={16} />
            ) : toast.tone === 'error' ? (
              <AlertCircle size={16} />
            ) : toast.tone === 'warning' ? (
              <AlertTriangle size={16} />
            ) : (
              <Info size={16} />
            )}
            <span>{toast.message}</span>
            <button
              type="button"
              className="toast-close"
              aria-label="关闭提示"
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== toast.id))}
            >
              <X size={13} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
