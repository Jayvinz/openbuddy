import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  ChevronDown,
  Copy,
  Folder,
  FolderInput,
  Filter,
  FolderPlus,
  GitBranch,
  GripVertical,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type { AppState, Draft, GroupSortMode, Project, SectionKey, Session } from '../types';
import { projectColor } from '../format';
import { BrandMark } from './BrandMark';
import { kernelShortLabel } from './Kernel';
import { countGroupTasks, isVisibleTask, listPinned, listRecent, sortGroups, tasksOfGroup } from '../sidebar-sections';
import { filterTasks, hasFilter, describeFilter, type TaskFilterState } from '../sidebar-filter';
import { computeSectionFlag, idsForFlag, resolveSectionFlagDisplay } from '../sidebar-flags';
import { SectionStatusFlag } from './SectionStatusFlag';
import { TaskHoverCard } from './TaskHoverCard';
import { HOVER_CARD_DELAY_MS, buildHoverCard } from '../task-hover-card';
import {
  collectSelectableIds,
  filterEffectiveSelection,
  groupSelectState,
  selectAllState,
  selectableState,
  toggleGroupSelectAll,
  toggleSelectAll,
  toggleSelection,
  type BatchAction,
} from '../sidebar-batch';
import { TaskFilterMenu } from './TaskFilterMenu';
import { BatchBar } from './BatchBar';
import { edgePosition, pinnedKey, type DragPayload, type DropContext, type DropTarget } from '../sidebar-drag';
import {
  dropPosition,
  isReorderableSection,
  isSameSectionOrder,
  reorderOnDrop,
} from '../sidebar-sections-order';

/** Groups show a bounded slice first; the rest sits behind "显示更多" (docs §3.8). */
const GROUP_PREVIEW_COUNT = 5;

const SECTION_META: Record<SectionKey, { title: string; emptyHint: string | null }> = {
  pinned: { title: '置顶', emptyHint: '拖到此处置顶' },
  recent: { title: '最近', emptyHint: '暂无任务' },
  groups: { title: '分组', emptyHint: null },
};

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  state: AppState;
  activeSessionId: string | null;
  draft: Draft | null;
  onSelectSession: (id: string) => void;
  onSelectDraft: () => void;
  onNewSession: (projectId: string) => void;
  onNewProject: () => void;
  onOpenSearch: () => void;
  /** Persisted in App so the filter survives re-renders and can be cleared elsewhere. */
  filter: TaskFilterState;
  onFilterChange: (next: TaskFilterState) => void;
  onOpenKernelManager: () => void;
  onRenameProject: (project: Project) => void;
  onEditProject: (project: Project) => void;
  onDeleteProject: (project: Project) => void;
  onCopyPath: (project: Project) => void;
  onDeleteSession: (session: Session) => void;
  onMoveSession: (session: Session) => void;
  onTogglePinProject: (project: Project) => void;
  onTogglePinSession: (session: Session) => void;
  onSetGroupSortMode: (mode: GroupSortMode) => void;
  onSetHideOtherInRecent: (hidden: boolean) => void;
  /** Persists the section permutation after a header drag (docs §3.14). */
  onSetSectionOrder: (order: SectionKey[]) => void;
  /** Clears a task's unread flag when it is opened (docs §3.12.7). */
  onMarkSessionRead: (session: Session) => void;
  /** Increments whenever something (e.g. search) asks the sidebar to reveal the active task. */
  revealTick: number;
  /** Records that a failed task's transcript has been looked at, so its flag stops nagging. */
  onSeeFailure: (session: Session) => void;
  onDrop: (payload: DragPayload, target: DropTarget, ctx: DropContext) => void;
  /** Archived tasks; shown behind the 已归档 entry so batch archive stays reversible. */
  archivedCount: number;
  onOpenArchived: () => void;
  /** Confirms, then runs a batch action over the selected ids; resolves when it finishes. */
  onBatchAction: (
    action: BatchAction,
    ids: string[],
    hooks: { signal: AbortSignal; onProgress: (completed: number, total: number) => void },
  ) => Promise<void>;
}

export function Sidebar({
  open,
  onClose,
  state,
  activeSessionId,
  draft,
  onSelectSession,
  onSelectDraft,
  onNewSession,
  onNewProject,
  onOpenSearch,
  filter,
  onFilterChange,
  onOpenKernelManager,
  onRenameProject,
  onEditProject,
  onDeleteProject,
  onCopyPath,
  onDeleteSession,
  onMoveSession,
  onTogglePinProject,
  onTogglePinSession,
  onSetGroupSortMode,
  onSetHideOtherInRecent,
  onSetSectionOrder,
  onMarkSessionRead,
  revealTick,
  onSeeFailure,
  onDrop,
  archivedCount,
  onOpenArchived,
  onBatchAction,
}: SidebarProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [expandedPreview, setExpandedPreview] = useState<Record<string, boolean>>({});
  const [menuProject, setMenuProject] = useState<string | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [recentMenuOpen, setRecentMenuOpen] = useState(false);

  // Drag state. `drag` drives the "lifted" styling, `dropTarget` drives the 2px indicator.
  const [drag, setDrag] = useState<DragPayload | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  // Section-header reorder (docs §3.14): a separate gesture from task/group dragging.
  const [sectionDrag, setSectionDrag] = useState<SectionKey | null>(null);
  const [sectionDrop, setSectionDrop] = useState<{ key: SectionKey; position: 'before' | 'after' } | null>(null);
  // A native drag only fires `dragstart` after a few pixels of movement; without this the plain
  // mousedown-then-click on a row would look like a drag to any handler that reads `drag` early.
  const dragRef = useRef<DragPayload | null>(null);

  const sidebar = state.settings.sidebar;
  /**
   * Failure ids the user has already looked at (docs §3.12.7). A `Set` because every group
   * aggregate does a membership test per failed task; rebuilding it per group would be quadratic.
   */
  const failedSeenSet = useMemo(() => new Set(sidebar.failedSeenIds ?? []), [sidebar.failedSeenIds]);

  // One listener set closes every popover; anchoring by class keeps this simple.
  useEffect(() => {
    if (!menuProject && !sortMenuOpen && !recentMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('.project-menu-anchor')) setMenuProject(null);
      if (!target?.closest('.section-menu-anchor')) {
        setSortMenuOpen(false);
        setRecentMenuOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuProject(null);
      setSortMenuOpen(false);
      setRecentMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuProject, sortMenuOpen, recentMenuOpen]);

  const projects = useMemo(
    () => sortGroups(state.projects, sidebar.groupSortMode),
    [state.projects, sidebar.groupSortMode],
  );
  const [filterOpen, setFilterOpen] = useState(false);
  /**
   * Hover card state (docs §3.13): one card at a time, keyed by task id, positioned from the row's
   * own rect so it never drifts from what the pointer is on.
   */
  const [hoverCard, setHoverCard] = useState<{ id: string; top: number; left: number } | null>(null);
  const hoverTimer = useRef<number | null>(null);

  const clearHoverTimer = () => {
    if (hoverTimer.current !== null) {
      window.clearTimeout(hoverTimer.current);
      hoverTimer.current = null;
    }
  };

  /** Arm the card after the tooltip delay; cancelled by any pointer-out. */
  const scheduleHoverCard = (session: Session, element: HTMLElement) => {
    clearHoverTimer();
    hoverTimer.current = window.setTimeout(() => {
      const rect = element.getBoundingClientRect();
      setHoverCard({ id: session.id, top: rect.bottom + 6, left: rect.left });
    }, HOVER_CARD_DELAY_MS);
  };

  const hideHoverCard = () => {
    clearHoverTimer();
    setHoverCard(null);
  };

  // A card must not survive the row it describes: scrolling, resizing, or leaving the sidebar all
  // invalidate its position. Cheaper and more reliable than tracking each case.
  useEffect(() => {
    if (!hoverCard) return;
    window.addEventListener('scroll', hideHoverCard, true);
    window.addEventListener('resize', hideHoverCard);
    return () => {
      window.removeEventListener('scroll', hideHoverCard, true);
      window.removeEventListener('resize', hideHoverCard);
    };
  }, [hoverCard]);
  const filterAnchorRef = useRef<HTMLDivElement | null>(null);

  // Batch selection (docs §3.11). `null` means the mode is off; a Set (even empty) means it is on.
  // Keeping "off" distinct from "on with nothing picked" is what lets the bar appear immediately.
  const [batch, setBatch] = useState<{ selected: Set<string>; action: BatchAction | null } | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ completed: number; total: number } | null>(null);
  // Aborting is cooperative: the running batch checks this between tasks.
  const batchAbortRef = useRef<AbortController | null>(null);
  const sessionsById = useMemo(() => new Map(state.sessions.map((s) => [s.id, s])), [state.sessions]);
  const projectById = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects]);

  /**
   * Opening a task must reveal it: a search hit can live in a collapsed group, and landing on an
   * invisible row reads as "the search did nothing" (docs §10 搜索).
   *
   * Keyed on `revealTick`, not on `activeSessionId`: re-opening the *same* task changes no id, so
   * an id-based effect would silently skip exactly the retry case. The tick also avoids reacting
   * to ordinary session updates, which would keep re-expanding a group the user just collapsed.
   */
  useEffect(() => {
    if (!revealTick || !activeSessionId) return;
    const projectId = sessionsById.get(activeSessionId)?.projectId;
    if (!projectId) return;
    setCollapsedGroups((prev) => (prev[projectId] ? { ...prev, [projectId]: false } : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealTick]);
  /** The task the hover card describes, resolved live so it never shows a stale title. */
  const hoverSession = hoverCard ? sessionsById.get(hoverCard.id) : undefined;
  const hoverGroupName = hoverSession?.projectId ? projectById.get(hoverSession.projectId)?.name ?? null : null;
  const filterActive = hasFilter(filter);
  const recentTasks = useMemo(
    () => filterTasks(listRecent(state.sessions, sidebar), filter),
    [state.sessions, sidebar, filter],
  );
  const pinnedEntries = useMemo(() => listPinned(state.projects, state.sessions), [state.projects, state.sessions]);

  const availableCount = state.harnesses.filter((h) => h.available).length;

  // ---------- batch selection (docs §3.11) ----------
  const batchMode = batch !== null;
  const batchSelected = batch?.selected ?? new Set<string>();
  const batchOperating = Boolean(batch?.action);

  /**
   * Which tasks are visible right now, in render order. Select-all, group select and the
   * confirm-dialog count all read from this: a batch action must never touch a row the user
   * cannot see (filtered out, collapsed into a preview, or in another section).
   */
  const visibleTaskIds = useMemo(() => {
    const ids: string[] = [];
    const collect = (list: Session[]) => {
      for (const session of list) if (isVisibleTask(session)) ids.push(session.id);
    };
    collect(recentTasks);
    for (const project of projects) {
      const expanded = Boolean(expandedPreview[project.id]);
      const tasks = filterTasks(tasksOfGroup(state.sessions, project.id), filter);
      collect(expanded ? tasks : tasks.slice(0, GROUP_PREVIEW_COUNT));
    }
    // Pinned tasks outside those lists can still be selected — they are on screen too.
    for (const entry of pinnedEntries) {
      if (entry.kind !== 'task') continue;
      const session = sessionsById.get(entry.id);
      if (session && isVisibleTask(session) && !ids.includes(session.id)) ids.push(session.id);
    }
    return [...new Set(ids)];
  }, [recentTasks, projects, expandedPreview, filter, state.sessions, pinnedEntries, sessionsById]);

  const visibleSessions = useMemo(
    () => visibleTaskIds.map((id) => sessionsById.get(id)).filter((s): s is Session => Boolean(s)),
    [visibleTaskIds, sessionsById],
  );

  const isSessionRunning = (id: string) => Boolean(state.activeRuns[id]);

  const batchAllState = useMemo(
    () => selectAllState(visibleSessions, batchSelected, isSessionRunning),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [visibleSessions, batchSelected, state.activeRuns],
  );

  /** Entering by right-click pre-selects that row when it is actionable. */
  const enterBatch = (session?: Session) => {
    if (session && selectableState(session, isSessionRunning(session.id)).selectable) {
      setBatch({ selected: new Set([session.id]), action: null });
      return;
    }
    setBatch({ selected: new Set(), action: null });
  };

  const exitBatch = () => {
    if (batchOperating) return;
    setBatch(null);
    setBatchProgress(null);
  };

  const toggleTaskSelection = (session: Session) => {
    if (!batch || batchOperating) return;
    if (!selectableState(session, isSessionRunning(session.id)).selectable) return;
    setBatch({ ...batch, selected: toggleSelection(batch.selected, session.id) });
  };

  const runBatch = async (action: BatchAction) => {
    if (!batch || batchOperating) return;
    // Re-derive from the live state: a task may have started running since it was picked.
    const allowed = collectSelectableIds(visibleSessions, isSessionRunning);
    const effective = filterEffectiveSelection(batch.selected, allowed);
    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatch({ ...batch, action });
    setBatchProgress({ completed: 0, total: effective.size });
    try {
      await onBatchAction(action, [...effective], {
        signal: controller.signal,
        onProgress: (completed, total) => setBatchProgress({ completed, total }),
      });
    } finally {
      batchAbortRef.current = null;
      setBatchProgress(null);
      // Archived / deleted rows no longer exist in the list, so a kept selection would only
      // produce a wrong "still running" tooltip. Clearing it also matches WorkBuddy, which exits
      // the mode whenever at least one task succeeded.
      setBatch((prev) => (prev ? { selected: new Set(), action: null } : prev));
    }
  };

  const handlePlus = (projectId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [projectId]: false }));
    onNewSession(projectId);
  };

  const toggleGroup = (projectId: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  };

  const toggleSection = (key: SectionKey) => {
    setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const setAllCollapsed = (collapsed: boolean) => {
    const next: Record<string, boolean> = {};
    for (const project of state.projects) next[project.id] = collapsed;
    setCollapsedGroups(next);
  };

  /** Everything `resolveDrop` needs to turn a gesture into a mutation. */
  const dropContext = (payload: DragPayload): DropContext => {
    const session = payload.kind === 'task' ? sessionsById.get(payload.id) : undefined;
    const project = payload.kind === 'group' ? projectById.get(payload.id) : undefined;
    return {
      groupOrder: projects.map((p) => p.id),
      pinnedKeys: pinnedEntries.map((entry) => entry.key),
      groupSortMode: sidebar.groupSortMode,
      taskProjectId: session ? session.projectId : undefined,
      isPinned: payload.kind === 'task' ? Boolean(session?.pinned) : Boolean(project?.pinned),
    };
  };

  const finishDrag = () => {
    dragRef.current = null;
    setDrag(null);
    setDropTarget(null);
  };

  const commitDrop = (target: DropTarget) => {
    const payload = dragRef.current;
    finishDrag();
    if (!payload) return;
    onDrop(payload, target, dropContext(payload));
  };

  /**
   * Section-header drag (docs §3.14). Kept separate from `dragRef`/`dropTarget`: those describe
   * "a task or group is moving to a new home", and reusing them would make every task drop zone
   * below think a section was being dropped on it.
   *
   * `sectionDrop` is the *hovered* header plus which half of it the pointer is over, so the
   * 2px indicator can be drawn on the correct edge.
   */
  const sectionDragRef = useRef<SectionKey | null>(null);
  const startSectionDrag = (key: SectionKey) => (event: React.DragEvent) => {
    if (!isReorderableSection(key)) return;
    event.stopPropagation();
    sectionDragRef.current = key;
    setSectionDrag(key);
    event.dataTransfer.setData('text/plain', `section:${key}`);
    event.dataTransfer.effectAllowed = 'move';
  };
  const finishSectionDrag = () => {
    sectionDragRef.current = null;
    setSectionDrag(null);
    setSectionDrop(null);
  };

  const sectionHeaderDropProps = (key: SectionKey) => {
    if (!isReorderableSection(key)) return {};
    const dragged = sectionDragRef.current;
    return {
      onDragOver: (event: React.DragEvent) => {
        if (!sectionDragRef.current || sectionDragRef.current === key) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        const rect = event.currentTarget.getBoundingClientRect();
        setSectionDrop({ key, position: dropPosition(event.clientY, { top: rect.top, bottom: rect.bottom }) });
      },
      onDragLeave: (event: React.DragEvent) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setSectionDrop((prev) => (prev?.key === key ? null : prev));
      },
      onDrop: (event: React.DragEvent) => {
        const source = sectionDragRef.current;
        if (!source || source === key) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        const position = dropPosition(event.clientY, { top: rect.top, bottom: rect.bottom });
        finishSectionDrag();
        const next = reorderOnDrop(sidebar.sectionOrder, source, key, position);
        if (!isSameSectionOrder(next, sidebar.sectionOrder)) onSetSectionOrder(next);
      },
    };
  };

  /**
   * Esc leaves batch mode — but first clears the selection (docs §3.11, WorkBuddy's
   * `useExitBatchOnEscape`). Leaving outright on the first Esc would throw away a careful
   * multi-select, which is exactly what a user pressing Esc expects to survive.
   */
  useEffect(() => {
    if (!batchMode) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // A confirm dialog handles its own Esc; do not also exit the mode underneath it.
      if (document.querySelector('[data-confirm-open="true"], .modal-backdrop')) return;
      if (batchOperating) return;
      if (batchSelected.size > 0) {
        setBatch((prev) => (prev ? { ...prev, selected: new Set() } : prev));
        return;
      }
      setBatch(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [batchMode, batchOperating, batchSelected.size]);

  /** `true` when this row is the one currently being dragged (drives the lifted style). */
  const isDragging = (kind: DragPayload['kind'], id: string) => drag?.kind === kind && drag.id === id;

  const startDrag = (payload: DragPayload) => (event: React.DragEvent) => {
    dragRef.current = payload;
    setDrag(payload);
    // Firefox refuses to start a drag without payload data.
    event.dataTransfer.setData('text/plain', `${payload.kind}:${payload.id}`);
    event.dataTransfer.effectAllowed = 'move';
  };

  /** Task row, shared by every section so hover/active/running states stay identical. */
  const renderTaskRow = (session: Session, { pinnedSlot = false }: { pinnedSlot?: boolean } = {}) => {
    const running = Boolean(state.activeRuns[session.id]);
    const harness = state.harnesses.find((h) => h.id === session.harnessId);
    const active = activeSessionId === session.id;
    const key = pinnedKey('task', session.id);
    const isDropTarget = dropTarget?.type === 'pinned-edge' && dropTarget.key === key;

    const selectability = selectableState(session, running);
    const checked = batchSelected.has(session.id);
    const rowClass = `session-row ${active ? 'active' : ''} ${running ? 'is-running' : ''} ${
      isDragging('task', session.id) ? 'is-dragging' : ''
    } ${batchMode ? 'is-batch' : ''} ${checked ? 'is-selected' : ''} ${
      batchMode && !selectability.selectable ? 'is-batch-disabled' : ''
    }`;

    // In batch mode the whole row is a checkbox and the per-row actions step aside, matching
    // WorkBuddy's `conversation-item--batch` (which hides rename/more on hover).
    if (batchMode) {
      return (
        <div
          key={session.id}
          className={rowClass}
          data-session-id={session.id}
          title={selectability.selectable ? undefined : (selectability.reason ?? undefined)}
          onClick={() => toggleTaskSelection(session)}
          onContextMenu={(event) => {
            event.preventDefault();
            toggleTaskSelection(session);
          }}
          role="checkbox"
          aria-checked={checked}
          aria-disabled={!selectability.selectable}
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === ' ' || event.key === 'Enter') {
              event.preventDefault();
              toggleTaskSelection(session);
            }
          }}
        >
          <span className="session-batch-check">
            <span
              className={`batch-checkbox ${checked ? 'is-checked' : ''} ${
                !selectability.selectable ? 'is-disabled' : ''
              }`}
            >
              {checked ? <Check size={11} strokeWidth={3} /> : null}
            </span>
          </span>
          <span className="session-main is-static">
            {running ? (
              <Loader2 size={13} className="session-spinner" />
            ) : (
              <span className="session-status-dot" style={{ background: harness?.accent || '#8a928d' }} />
            )}
            <span className="session-title">{session.title}</span>
          </span>
        </div>
      );
    }

    const row = (
      <div
        key={session.id}
        className={rowClass}
        data-session-id={session.id}
        draggable
        onDragStart={startDrag({ kind: 'task', id: session.id })}
        onDragEnd={finishDrag}
        onContextMenu={(event) => {
          event.preventDefault();
          onMoveSession(session);
        }}
        onPointerEnter={(event) => scheduleHoverCard(session, event.currentTarget)}
        onPointerLeave={hideHoverCard}
      >
        <button
          type="button"
          className="session-main"
          onClick={() => {
            /**
             * Opening a task clears its unread flag (docs §3.12.7) — that is what "read" means
             * here, and it is also when a failure counts as acknowledged.
             *
             * Both are fired from the click rather than a visibility observer: the row is only
             * marked read when the user actually opens it, not because it scrolled past.
             */
            if (session.unread) onMarkSessionRead(session);
            if (session.status === 'failed') onSeeFailure(session);
            onSelectSession(session.id);
          }}
          title={session.title}
        >
          {running ? (
            <Loader2 size={13} className="session-spinner" />
          ) : (
            <span className="session-status-dot" style={{ background: harness?.accent || '#8a928d' }} />
          )}
          <span className="session-title">{session.title}</span>
          {/* The unread dot is separate from the status colour: a task can be finished and
              still unread, so overloading the left dot would lose one of the two facts. */}
          {session.unread ? <span className="session-unread-dot" aria-label="未读" title="未读" /> : null}
          {/* Worktree tasks run in their own checkout; the badge keeps that visible at a glance. */}
          {session.worktree?.taskBranch ? (
            <span className="session-worktree" title={`独立工作区：${session.worktree.worktreePath}`}>
              <GitBranch size={10} />
            </span>
          ) : null}
          {!running ? <span className="session-kernel">{kernelShortLabel(harness, session.harnessId)}</span> : null}
        </button>
        <button
          type="button"
          className="session-move"
          onClick={(event) => {
            event.stopPropagation();
            onMoveSession(session);
          }}
          title="移动到分组"
          aria-label={`移动任务 ${session.title} 到分组`}
        >
          <FolderInput size={12} />
        </button>
        <button
          type="button"
          className={`session-pin ${session.pinned || pinnedSlot ? 'is-pinned' : ''}`}
          onClick={(event) => {
            event.stopPropagation();
            onTogglePinSession(session);
          }}
          title={session.pinned ? '取消置顶' : '置顶'}
          aria-label={session.pinned ? `取消置顶 ${session.title}` : `置顶 ${session.title}`}
        >
          {session.pinned ? <PinOff size={12} /> : <Pin size={12} />}
        </button>
        <button
          type="button"
          className="session-delete"
          onClick={(event) => {
            event.stopPropagation();
            onDeleteSession(session);
          }}
          title="删除任务"
          aria-label={`删除任务 ${session.title}`}
        >
          <Trash2 size={13} />
        </button>
      </div>
    );

    // Inside the pinned section each row doubles as an insertion point for pinned re-ordering.
    if (!pinnedSlot) return row;
    return (
      <div
        key={`pin-wrap-${session.id}`}
        className={`drop-wrap ${isDropTarget ? `drop-${(dropTarget as { position: string }).position}` : ''}`}
        onDragOver={(event) => {
          if (!dragRef.current) return;
          event.preventDefault();
          // Must not bubble: the section-level handler would overwrite this finer target and
          // pinned re-ordering would silently degrade to "already pinned, do nothing".
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'move';
          const rect = event.currentTarget.getBoundingClientRect();
          setDropTarget({ type: 'pinned-edge', key, position: edgePosition(rect, event.clientY) });
        }}
        onDragLeave={(event) => {
          if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget as Node)) return;
          setDropTarget((prev) => (prev?.type === 'pinned-edge' && prev.key === key ? null : prev));
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          // Read the position from this event, not from state: the last `dragover` may have been
          // for a different row, and React state would lag behind the actual drop point.
          const rect = event.currentTarget.getBoundingClientRect();
          commitDrop({ type: 'pinned-edge', key, position: edgePosition(rect, event.clientY) });
        }}
      >
        {row}
      </div>
    );
  };

  /** Group row plus its task list. Reused inside the pinned section too. */
  const renderGroupBlock = (project: Project, { inPinned = false }: { inPinned?: boolean } = {}) => {
    // A pinned group is a single row in the pinned section (docs §3.1): its tasks stay listed in
    // the groups section, so expanding them here would show the same tasks twice.
    const isCollapsed = inPinned || Boolean(collapsedGroups[project.id]);
    // The count badge follows the filter too: showing "3" above one visible row reads as a bug.
    const allTasks = tasksOfGroup(state.sessions, project.id);
    const tasks = filterTasks(allTasks, filter);
    const total = filterActive ? tasks.length : countGroupTasks(state.sessions, project.id);
    const hasDraft = draft?.projectId === project.id;
    const draftActive = hasDraft && activeSessionId === null;
    const expanded = Boolean(expandedPreview[project.id]);
    const visible = expanded ? tasks : tasks.slice(0, GROUP_PREVIEW_COUNT);
    const hiddenCount = tasks.length - visible.length;
    const key = pinnedKey('group', project.id);

    const dragging = drag?.kind === 'group' && drag.id === project.id;
    const edgeTarget = inPinned && dropTarget?.type === 'pinned-edge' && dropTarget.key === key ? dropTarget.position : null;
    const bodyTarget = !inPinned && dropTarget?.type === 'group-body' && dropTarget.projectId === project.id;
    const groupEdge =
      !inPinned && dropTarget?.type === 'group-edge' && dropTarget.projectId === project.id
        ? dropTarget.position
        : null;

    // Group-level select-all, shown in batch mode next to the group name (docs §3.11).
    // It is computed from the group's *visible* tasks so a filter cannot select hidden rows.
    const groupSelect = groupSelectState(visible, batchSelected, isSessionRunning);

    /**
     * Status aggregate (docs §3.12). Always computed from the group's **full** task list, never
     * the filtered/previewed slice: the badge answers "does this group need me?", and a filter
     * that hides the failing row must not also hide the fact that it exists.
     *
     * `failedSeenIds` suppresses the failed flag for failures the user already opened (§3.12.7) —
     * without it a failure would nag forever. It comes from the server so every window agrees.
     *
     * `hasDot` is always false — this header has no dot badge of its own (WorkBuddy's comes from
     * the unified badge system, which OpenBuddy does not have).
     */
    const groupAggregate = computeSectionFlag(allTasks, failedSeenSet);
    const groupFlag = resolveSectionFlagDisplay(groupAggregate, isCollapsed, false);

    const head = (
      <div className="project-head">
        {batchMode && groupSelect.selectable ? (
          <label className="group-batch-check" title="全选本组可批量操作的任务">
            <span
              className={`batch-checkbox ${groupSelect.allSelected ? 'is-checked' : ''} ${
                groupSelect.indeterminate ? 'is-indeterminate' : ''
              }`}
            >
              {groupSelect.allSelected ? <Check size={11} strokeWidth={3} /> : null}
              {groupSelect.indeterminate ? <span className="batch-dash" /> : null}
            </span>
            <input
              type="checkbox"
              className="batch-checkbox-input"
              checked={groupSelect.allSelected}
              disabled={batchOperating}
              onChange={() => {
                if (!batch || batchOperating) return;
                setBatch({ ...batch, selected: toggleGroupSelectAll(visible, batch.selected, isSessionRunning) });
              }}
              aria-label={`全选分组 ${project.name} 的任务`}
            />
          </label>
        ) : null}
        <button
          type="button"
          className="project-main"
          onClick={() => {
            // In the pinned section the row is a shortcut: it scrolls to the group's real
            // place (and expands it) rather than toggling a duplicate task list.
            if (inPinned) {
              setCollapsedGroups((prev) => ({ ...prev, [project.id]: false }));
              document
                .querySelector(`[data-group-id="${project.id}"]`)
                ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              return;
            }
            toggleGroup(project.id);
          }}
          aria-expanded={inPinned ? undefined : !isCollapsed}
          title={project.path}
          draggable
          onDragStart={startDrag({ kind: 'group', id: project.id })}
          onDragEnd={finishDrag}
        >
          <ChevronDown
            size={14}
            className={`proj-chevron ${isCollapsed ? 'collapsed' : ''} ${inPinned ? 'is-hidden' : ''}`}
          />
          <span className="project-folder" style={{ background: projectColor(project.id) }}>
            <Folder size={13} strokeWidth={2.2} />
          </span>
          <span className="project-name">{project.name}</span>
          <span className="project-count">{total}</span>
        </button>
        {groupFlag ? (
          <SectionStatusFlag
            flag={groupFlag.flag}
            onLocate={() => {
              // Opening the group is the whole point of 「点击打开」; scroll to the first task
              // that raised the flag so the click lands on something.
              setCollapsedGroups((prev) => ({ ...prev, [project.id]: false }));
              setExpandedPreview((prev) => ({ ...prev, [project.id]: true }));
              const first = groupFlag.orderedIds[0];
              if (!first) return;
              window.setTimeout(() => {
                document
                  .querySelector(`[data-session-id="${first}"]`)
                  ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
              }, 60);
            }}
          />
        ) : null}
        <div className="project-actions project-menu-anchor">
          <button
            type="button"
            className="proj-action plus"
            onClick={() => handlePlus(project.id)}
            title="新建任务"
            aria-label={`在 ${project.name} 新建任务`}
          >
            <Plus size={17} strokeWidth={2.5} />
          </button>
          <button
            type="button"
            className="proj-action"
            onClick={() => setMenuProject(menuProject === project.id ? null : project.id)}
            title="分组操作"
            aria-label={`${project.name} 分组操作`}
          >
            <MoreHorizontal size={16} />
          </button>
          {menuProject === project.id ? (
            <div className="project-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuProject(null);
                  handlePlus(project.id);
                }}
              >
                <Plus size={14} /> 新建任务
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuProject(null);
                  onEditProject(project);
                }}
              >
                <Settings2 size={14} /> 编辑分组
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuProject(null);
                  onRenameProject(project);
                }}
              >
                <Pencil size={14} /> 重命名
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuProject(null);
                  onCopyPath(project);
                }}
              >
                <Copy size={14} /> 复制路径
              </button>
              <div className="menu-sep" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuProject(null);
                  onTogglePinProject(project);
                }}
              >
                {project.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                {project.pinned ? '取消置顶' : '置顶'}
              </button>
              <div className="menu-sep" />
              <button
                type="button"
                role="menuitem"
                className="danger"
                onClick={() => {
                  setMenuProject(null);
                  onDeleteProject(project);
                }}
              >
                <Trash2 size={14} /> 移除分组
              </button>
            </div>
          ) : null}
        </div>
      </div>
    );

    const body = !isCollapsed ? (
      <div
        className={`project-sessions ${bodyTarget ? 'drop-into' : ''}`}
        onDragOver={(event) => {
          if (!dragRef.current || dragRef.current.kind !== 'task') return;
          event.preventDefault();
          // Keep the finer group edge / pinned row target from being replaced by the whole body.
          event.stopPropagation();
          event.dataTransfer.dropEffect = 'move';
          setDropTarget({ type: 'group-body', projectId: project.id });
        }}
        onDragLeave={(event) => {
          // Ignore bubbling from child rows, otherwise the highlight flickers on every move.
          if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
          setDropTarget((prev) => (prev?.type === 'group-body' && prev.projectId === project.id ? null : prev));
        }}
        onDrop={(event) => {
          event.preventDefault();
          event.stopPropagation();
          commitDrop({ type: 'group-body', projectId: project.id });
        }}
      >
        {hasDraft ? (
          <div className={`session-row draft ${draftActive ? 'active' : ''}`}>
            <button type="button" className="session-main" onClick={onSelectDraft} title="新任务草稿">
              <MessageSquarePlus size={14} className="draft-icon" />
              <span className="session-title">新会话</span>
              <span className="draft-badge">草稿</span>
            </button>
          </div>
        ) : null}

        {visible.map((session) => renderTaskRow(session))}

        {filterActive && tasks.length === 0 ? (
          <div className="project-empty-hint filter-empty">没有匹配的任务</div>
        ) : null}

        {hiddenCount > 0 ? (
          <button
            type="button"
            className="project-empty-hint show-more"
            onClick={() => setExpandedPreview((prev) => ({ ...prev, [project.id]: true }))}
          >
            显示更多（还有 {hiddenCount} 个）
          </button>
        ) : null}
        {expanded && tasks.length > GROUP_PREVIEW_COUNT ? (
          <button
            type="button"
            className="project-empty-hint show-more"
            onClick={() => setExpandedPreview((prev) => ({ ...prev, [project.id]: false }))}
          >
            收起
          </button>
        ) : null}

        {/* "No tasks yet" is a lie when the group merely has nothing matching the filter, so the
            filter state suppresses it in favour of 「没有匹配的任务」 above. */}
        {tasks.length === 0 && !hasDraft && !filterActive ? (
          <button type="button" className="project-empty-hint" onClick={() => handlePlus(project.id)}>
            <Plus size={13} /> 还没有任务，点击 + 开始
          </button>
        ) : null}
      </div>
    ) : null;

    const block = (
      <section
        className={`project-block ${inPinned ? 'in-pinned' : ''} ${dragging ? 'is-dragging' : ''} ${
          groupEdge ? `drop-${groupEdge}` : ''
        } ${edgeTarget ? `drop-${edgeTarget}` : ''}`}
        key={`${inPinned ? 'pin-' : ''}${project.id}`}
        data-group-id={inPinned ? undefined : project.id}
      >
        {head}
        {body}
      </section>
    );

    if (!inPinned) {
      return (
        <div
          key={`wrap-${project.id}`}
          className={`drop-wrap ${groupEdge ? `drop-${groupEdge}` : ''} ${bodyTarget ? 'drop-into' : ''}`}
          onDragOver={(event) => {
            const payload = dragRef.current;
            if (!payload) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            const rect = event.currentTarget.getBoundingClientRect();
            if (payload.kind === 'group') {
              setDropTarget({ type: 'group-edge', projectId: project.id, position: edgePosition(rect, event.clientY) });
            } else {
              // A collapsed group renders no body, so the row itself must accept the task —
              // otherwise dropping onto a collapsed group would silently do nothing.
              setDropTarget({ type: 'group-body', projectId: project.id });
            }
          }}
          onDragLeave={(event) => {
            // `relatedTarget` is the element the pointer moved into; leaving to a child of this
            // wrapper would otherwise clear the indicator on every internal boundary crossing.
            if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget as Node)) return;
            setDropTarget((prev) => {
              if (prev?.type === 'group-edge' && prev.projectId === project.id) return null;
              if (prev?.type === 'group-body' && prev.projectId === project.id) return null;
              return prev;
            });
          }}
          onDrop={(event) => {
            event.preventDefault();
            const payload = dragRef.current;
            if (!payload) return;
            if (payload.kind === 'group') {
              // Derive the edge from this event: the stored state may belong to a different row.
              const rect = event.currentTarget.getBoundingClientRect();
              commitDrop({ type: 'group-edge', projectId: project.id, position: edgePosition(rect, event.clientY) });
            } else {
              commitDrop({ type: 'group-body', projectId: project.id });
            }
          }}
        >
          {block}
        </div>
      );
    }

    return (
      <div
        key={`pin-wrap-${project.id}`}
        className={`drop-wrap ${edgeTarget ? `drop-${edgeTarget}` : ''}`}
        onDragOver={(event) => {
          if (!dragRef.current) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
          const rect = event.currentTarget.getBoundingClientRect();
          setDropTarget({ type: 'pinned-edge', key, position: edgePosition(rect, event.clientY) });
        }}
        onDragLeave={(event) => {
          if (event.relatedTarget && event.currentTarget.contains(event.relatedTarget as Node)) return;
          setDropTarget((prev) => (prev?.type === 'pinned-edge' && prev.key === key ? null : prev));
        }}
        onDrop={(event) => {
          event.preventDefault();
          const position = (dropTarget as { position?: 'before' | 'after' } | null)?.position || 'before';
          commitDrop({ type: 'pinned-edge', key, position });
        }}
      >
        {block}
      </div>
    );
  };

  const renderSectionHead = (key: SectionKey) => {
    const meta = SECTION_META[key];
    const isCollapsed = Boolean(collapsedSections[key]);
    const count = key === 'pinned' ? pinnedEntries.length : key === 'recent' ? recentTasks.length : projects.length;
    // Only `recent` / `groups` can trade places; `pinned` stays on top by construction (§3.14).
    const reorderable = isReorderableSection(key);
    const dropHere = sectionDrop?.key === key ? sectionDrop.position : null;

    return (
      <div
        className={[
          'sidebar-section-head',
          'section-head',
          isCollapsed ? 'is-collapsed' : '',
          reorderable ? 'is-reorderable' : '',
          sectionDrag === key ? 'is-section-dragging' : '',
          dropHere ? `section-drop-${dropHere}` : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {/* The indicator sits on the header itself so it tracks the insertion edge exactly. */}
        {dropHere ? <span className={`section-drop-line is-${dropHere}`} aria-hidden="true" /> : null}
        {reorderable ? (
          <span
            className="section-drag-handle"
            draggable
            role="button"
            tabIndex={-1}
            title="拖动调整分区顺序"
            aria-label={`拖动调整${meta.title}分区顺序`}
            onDragStart={startSectionDrag(key)}
            onDragEnd={finishSectionDrag}
            onClick={(event) => event.stopPropagation()}
          >
            <GripVertical size={12} />
          </span>
        ) : null}
        <button
          type="button"
          className="section-toggle"
          onClick={() => toggleSection(key)}
          aria-expanded={!isCollapsed}
          aria-label={`${isCollapsed ? '展开' : '折叠'}${meta.title}`}
        >
          <ChevronDown size={12} className={`section-chevron ${isCollapsed ? 'collapsed' : ''}`} />
          <span className="section-title">{meta.title}</span>
        </button>
        <span className="section-count">{count}</span>

        {key === 'groups' ? (
          <div className="section-actions section-menu-anchor">
            <button type="button" className="section-action" onClick={onNewProject} title="新建分组" aria-label="新建分组">
              <Plus size={14} />
            </button>
            <button
              type="button"
              className="section-action"
              onClick={() => setSortMenuOpen((prev) => !prev)}
              title="分组排序"
              aria-label="分组排序"
            >
              <Settings2 size={13} />
            </button>
            {sortMenuOpen ? (
              <div className="project-menu section-menu" role="menu">
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={sidebar.groupSortMode === 'updatedAt'}
                  className={sidebar.groupSortMode === 'updatedAt' ? 'is-checked' : ''}
                  onClick={() => {
                    setSortMenuOpen(false);
                    onSetGroupSortMode('updatedAt');
                  }}
                  title="按组内任务最新更新时间自动排序，不支持拖拽调序"
                >
                  更新时间排序
                </button>
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked={sidebar.groupSortMode === 'manual'}
                  className={sidebar.groupSortMode === 'manual' ? 'is-checked' : ''}
                  onClick={() => {
                    setSortMenuOpen(false);
                    onSetGroupSortMode('manual');
                  }}
                  title="保持自定义顺序，可拖拽调序"
                >
                  手动排序
                </button>
                <div className="menu-sep" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSortMenuOpen(false);
                    setAllCollapsed(true);
                  }}
                >
                  折叠所有分组
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setSortMenuOpen(false);
                    setAllCollapsed(false);
                  }}
                >
                  展开所有分组
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {key === 'recent' ? (
          <div className="section-actions section-menu-anchor">
            <button
              type="button"
              className={`section-action ${sidebar.hideOtherSectionsInRecent ? 'is-on' : ''}`}
              onClick={() => setRecentMenuOpen((prev) => !prev)}
              title="最近分区设置"
              aria-label="最近分区设置"
            >
              <Settings2 size={13} />
            </button>
            {recentMenuOpen ? (
              <div className="project-menu section-menu" role="menu">
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={sidebar.hideOtherSectionsInRecent}
                  className={sidebar.hideOtherSectionsInRecent ? 'is-checked' : ''}
                  onClick={() => {
                    setRecentMenuOpen(false);
                    onSetHideOtherInRecent(!sidebar.hideOtherSectionsInRecent);
                  }}
                  title="开启后，已加入分组的任务和置顶任务不再出现在「最近」中"
                >
                  <span className="check-slot">{sidebar.hideOtherSectionsInRecent ? '✓' : ''}</span>
                  隐藏其他分区的任务
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  };

  /**
   * Zone-level drop handlers: the pinned section accepts anything, "recent" accepts tasks.
   *
   * Only the section *chrome* (head, padding, empty state) counts. The bodies of the pinned
   * section and of individual groups register their own, more specific targets, so a pointer
   * over a row must never be re-read as "the whole section" — that would make precise pinned
   * re-ordering impossible.
   */
  const sectionDropProps = (key: SectionKey) => {
    // A section header being dragged is its own gesture (docs §3.14): it must not also be read
    // as "drop a task into this section". Bail before any task-zone logic runs.
    if (sectionDrag) return sectionHeaderDropProps(key);

    // The groups section is not a drop zone at all: dropping a task in the gap between two
    // groups has no meaningful destination, and treating it as "pin" would be a surprise.
    if (key === 'groups') return {};

    const section = key as 'pinned' | 'recent';
    /**
     * "Recent" has no finer-grained targets: every task in it is already ungrouped, and its only
     * action is "detach". So it must accept a drop anywhere — including directly on a row —
     * otherwise dragging a grouped task down onto a visible recent task would do nothing.
     *
     * "Pinned" is the opposite: its rows register precise insertion points, so only the section
     * chrome (head, padding, empty state) counts as "pin at the end".
     */
    const accepts = (target: EventTarget | null): boolean => {
      if (section === 'recent') return true;
      const element = target as Element | null;
      if (!element) return false;
      if (element.closest('.session-row, .project-block')) return false;
      return Boolean(element.closest('.sidebar-section-head, .section-empty, .section-body'));
    };

    return {
      onDragOver: (event: React.DragEvent) => {
        if (!dragRef.current) return;
        if (section === 'recent' && dragRef.current.kind === 'group') return;
        if (!accepts(event.target)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        setDropTarget({ type: 'section', section });
      },
      onDragLeave: (event: React.DragEvent) => {
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
        setDropTarget((prev) => (prev?.type === 'section' && prev.section === section ? null : prev));
      },
      onDrop: (event: React.DragEvent) => {
        if (!accepts(event.target)) return;
        event.preventDefault();
        commitDrop({ type: 'section', section });
      },
    };
  };

  const renderBody = (key: SectionKey) => {
    if (key === 'pinned') {
      const zoneActive = dropTarget?.type === 'section' && dropTarget.section === 'pinned';
      if (pinnedEntries.length === 0) {
        return <div className={`section-empty ${zoneActive ? 'drop-zone' : ''}`}>{SECTION_META.pinned.emptyHint}</div>;
      }
      return (
        <div className={`section-body ${zoneActive ? 'drop-zone' : ''}`}>
          {pinnedEntries.map((entry) => {
            if (entry.kind === 'group') {
              const project = projectById.get(entry.id);
              return project ? renderGroupBlock(project, { inPinned: true }) : null;
            }
            const session = sessionsById.get(entry.id);
            return session && isVisibleTask(session) ? renderTaskRow(session, { pinnedSlot: true }) : null;
          })}
        </div>
      );
    }

    if (key === 'recent') {
      const zoneActive = dropTarget?.type === 'section' && dropTarget.section === 'recent';
      if (recentTasks.length === 0) {
        return (
          <div className={`section-empty ${zoneActive ? 'drop-zone' : ''}`}>
            {/* An empty section because of the filter must say so; otherwise it looks like the
                tasks were deleted. */}
            {filterActive ? '没有匹配的任务' : SECTION_META.recent.emptyHint}
          </div>
        );
      }
      return (
        <div className={`section-body ${zoneActive ? 'drop-zone' : ''}`}>
          {recentTasks.map((session) => renderTaskRow(session))}
        </div>
      );
    }

    if (projects.length === 0) {
      return (
        <div className="sidebar-empty">
          <div className="sidebar-empty-icon">
            <Folder size={20} />
          </div>
          <p className="sidebar-empty-title">还没有分组</p>
          <p className="sidebar-empty-desc">添加一个本地目录，选择一个执行内核，就可以开始第一次任务。</p>
          <button type="button" className="link-btn" onClick={onNewProject}>
            <Plus size={13} /> 新建分组
          </button>
        </div>
      );
    }
    return <div className="section-body">{projects.map((project) => renderGroupBlock(project))}</div>;
  };

  return (
    <aside className={`sidebar ${open ? 'open' : ''} ${drag ? 'is-dragging-active' : ''}`} aria-label="分组与任务">
      <div className="sidebar-top">
        <div className="brand">
          <BrandMark size={32} />
          <div className="brand-text">
            <div className="brand-name">OpenBuddy</div>
            <div className="brand-sub">本地 Agent 工作台</div>
          </div>
        </div>
        <span className="brand-version">v{state.app.version}</span>
        <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="关闭侧边栏">
          <X size={18} />
        </button>
      </div>

      <button type="button" className="new-project-btn" onClick={onNewProject}>
        <FolderPlus size={17} strokeWidth={2.2} />
        <span>新建分组</span>
      </button>

      <div className="sidebar-tools">
        <button type="button" className="sidebar-search-btn" onClick={onOpenSearch}>
          <Search size={15} strokeWidth={2.2} />
          <span>搜索任务</span>
          <kbd className="sidebar-search-kbd">Ctrl K</kbd>
        </button>
        <div className="sidebar-filter-anchor" ref={filterAnchorRef}>
          <button
            type="button"
            className={`sidebar-filter-btn ${filterActive ? 'is-active' : ''} ${filterOpen ? 'is-open' : ''}`}
            onClick={(event) => {
              // Stop the outside-click listener from treating this very click as "outside".
              event.stopPropagation();
              setFilterOpen((open) => !open);
            }}
            title={filterActive ? `筛选：${describeFilter(filter)}` : '筛选任务'}
            aria-label="筛选任务"
            aria-haspopup="menu"
            aria-expanded={filterOpen}
          >
            <Filter size={15} strokeWidth={2.2} />
            {filterActive ? <span className="sidebar-filter-dot" aria-hidden="true" /> : null}
          </button>
          {filterOpen ? (
            <TaskFilterMenu filter={filter} onChange={onFilterChange} onClose={() => setFilterOpen(false)} />
          ) : null}
        </div>
        <button
          type="button"
          className={`sidebar-filter-btn sidebar-batch-btn ${batchMode ? 'is-active' : ''}`}
          onClick={() => (batchMode ? exitBatch() : enterBatch())}
          title={batchMode ? '退出批量操作' : '批量操作'}
          aria-label={batchMode ? '退出批量操作' : '批量操作'}
          aria-pressed={batchMode}
          data-track-id="task_batch_enter"
        >
          <ListChecks size={15} strokeWidth={2.2} />
        </button>
        <button
          type="button"
          className="sidebar-filter-btn sidebar-archived-btn"
          onClick={onOpenArchived}
          title={archivedCount > 0 ? `已归档的任务（${archivedCount}）` : '已归档的任务'}
          aria-label="已归档的任务"
        >
          <Archive size={15} strokeWidth={2.2} />
          {archivedCount > 0 ? <span className="sidebar-archived-count">{archivedCount}</span> : null}
        </button>
      </div>

      <div className="sidebar-scroll">
        {sidebar.sectionOrder.map((key) => (
          <div className={`sidebar-section section-${key}`} key={key} {...sectionDropProps(key)}>
            {renderSectionHead(key)}
            {collapsedSections[key] ? null : renderBody(key)}
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        {batchMode ? (
          <BatchBar
            sessions={visibleSessions}
            selected={batchSelected}
            allSelected={batchAllState.allSelected}
            indeterminate={batchAllState.indeterminate}
            isRunning={isSessionRunning}
            operatingAction={batch?.action ?? null}
            progress={batchProgress}
            onToggleSelectAll={() => {
              if (!batch || batchOperating) return;
              setBatch({ ...batch, selected: toggleSelectAll(visibleSessions, batch.selected, isSessionRunning) });
            }}
            onExit={exitBatch}
            onArchive={() => void runBatch('archive')}
            onDelete={() => void runBatch('delete')}
            onClearSelection={() => {
              if (!batch || batchOperating) return;
              setBatch({ ...batch, selected: new Set() });
            }}
            onCancel={() => batchAbortRef.current?.abort()}
            archiveDisabledReason="选中的任务正在运行，或已不在当前列表中"
          />
        ) : (
          <button type="button" className="kernel-status-btn" onClick={onOpenKernelManager}>
            <span className={`kernel-pulse ${availableCount > 0 ? 'on' : ''}`} />
            <span className="kernel-status-text">
              <strong>{availableCount} 个内核就绪</strong>
              <small>共 {state.harnesses.length} 个 · 点击管理执行内核</small>
            </span>
            <Settings2 size={16} />
          </button>
        )}
      </div>

      {/*
        Hover card lives at the sidebar root, not inside the row: rows are `overflow: hidden` and
        the card is 272px wide, so nesting it would clip it. `position: fixed` from the row's rect
        keeps it visually attached without inheriting the row's stacking context.
      */}
      {hoverCard && hoverSession ? (
        <div
          className="task-hover-anchor"
          style={{ top: hoverCard.top, left: hoverCard.left }}
          onMouseEnter={clearHoverTimer}
          onMouseLeave={hideHoverCard}
        >
          <TaskHoverCard model={buildHoverCard(hoverSession, { groupName: hoverGroupName })} />
        </div>
      ) : null}
    </aside>
  );
}
