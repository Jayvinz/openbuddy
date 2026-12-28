import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Copy,
  Folder,
  FolderInput,
  FolderPlus,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type { AppState, Draft, GroupSortMode, Project, SectionKey, Session } from '../types';
import { projectColor } from '../format';
import { BrandMark } from './BrandMark';
import { kernelShortLabel } from './Kernel';
import { countGroupTasks, isVisibleTask, listPinned, listRecent, sortGroups, tasksOfGroup } from '../sidebar-sections';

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
}: SidebarProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [collapsedSections, setCollapsedSections] = useState<Record<string, boolean>>({});
  const [expandedPreview, setExpandedPreview] = useState<Record<string, boolean>>({});
  const [menuProject, setMenuProject] = useState<string | null>(null);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [recentMenuOpen, setRecentMenuOpen] = useState(false);

  const sidebar = state.settings.sidebar;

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
  const sessionsById = useMemo(() => new Map(state.sessions.map((s) => [s.id, s])), [state.sessions]);
  const projectById = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects]);
  const recentTasks = useMemo(() => listRecent(state.sessions, sidebar), [state.sessions, sidebar]);
  const pinnedEntries = useMemo(() => listPinned(state.projects, state.sessions), [state.projects, state.sessions]);

  const availableCount = state.harnesses.filter((h) => h.available).length;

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

  /** Task row, shared by every section so hover/active/running states stay identical. */
  const renderTaskRow = (session: Session, { pinnedSlot = false }: { pinnedSlot?: boolean } = {}) => {
    const running = Boolean(state.activeRuns[session.id]);
    const harness = state.harnesses.find((h) => h.id === session.harnessId);
    const active = activeSessionId === session.id;
    return (
      <div
        key={session.id}
        className={`session-row ${active ? 'active' : ''} ${running ? 'is-running' : ''}`}
        onContextMenu={(event) => {
          event.preventDefault();
          onMoveSession(session);
        }}
      >
        <button type="button" className="session-main" onClick={() => onSelectSession(session.id)} title={session.title}>
          {running ? (
            <Loader2 size={13} className="session-spinner" />
          ) : (
            <span className="session-status-dot" style={{ background: harness?.accent || '#8a928d' }} />
          )}
          <span className="session-title">{session.title}</span>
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
  };

  /** Group row plus its task list. Reused inside the pinned section too. */
  const renderGroupBlock = (project: Project, { inPinned = false }: { inPinned?: boolean } = {}) => {
    // A pinned group is a single row in the pinned section (docs §3.1): its tasks stay listed in
    // the groups section, so expanding them here would show the same tasks twice.
    const isCollapsed = inPinned || Boolean(collapsedGroups[project.id]);
    const tasks = tasksOfGroup(state.sessions, project.id);
    const total = countGroupTasks(state.sessions, project.id);
    const hasDraft = draft?.projectId === project.id;
    const draftActive = hasDraft && activeSessionId === null;
    const expanded = Boolean(expandedPreview[project.id]);
    const visible = expanded ? tasks : tasks.slice(0, GROUP_PREVIEW_COUNT);
    const hiddenCount = tasks.length - visible.length;

    return (
      <section
        className={`project-block ${inPinned ? 'in-pinned' : ''}`}
        key={`${inPinned ? 'pin-' : ''}${project.id}`}
        data-group-id={inPinned ? undefined : project.id}
      >
        <div className="project-head">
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

        {!isCollapsed ? (
          <div className="project-sessions">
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

            {tasks.length === 0 && !hasDraft ? (
              <button type="button" className="project-empty-hint" onClick={() => handlePlus(project.id)}>
                <Plus size={13} /> 还没有任务，点击 + 开始
              </button>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  };

  const renderSectionHead = (key: SectionKey) => {
    const meta = SECTION_META[key];
    const isCollapsed = Boolean(collapsedSections[key]);
    const count = key === 'pinned' ? pinnedEntries.length : key === 'recent' ? recentTasks.length : projects.length;

    return (
      <div className={`sidebar-section-head section-head ${isCollapsed ? 'is-collapsed' : ''}`}>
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

  const renderBody = (key: SectionKey) => {
    if (key === 'pinned') {
      if (pinnedEntries.length === 0) return <div className="section-empty">{SECTION_META.pinned.emptyHint}</div>;
      return (
        <div className="section-body">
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
      if (recentTasks.length === 0) return <div className="section-empty">{SECTION_META.recent.emptyHint}</div>;
      return <div className="section-body">{recentTasks.map((session) => renderTaskRow(session))}</div>;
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
    <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="分组与任务">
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

      <div className="sidebar-scroll">
        {sidebar.sectionOrder.map((key) => (
          <div className={`sidebar-section section-${key}`} key={key}>
            {renderSectionHead(key)}
            {collapsedSections[key] ? null : renderBody(key)}
          </div>
        ))}
      </div>

      <div className="sidebar-footer">
        <button type="button" className="kernel-status-btn" onClick={onOpenKernelManager}>
          <span className={`kernel-pulse ${availableCount > 0 ? 'on' : ''}`} />
          <span className="kernel-status-text">
            <strong>{availableCount} 个内核就绪</strong>
            <small>共 {state.harnesses.length} 个 · 点击管理执行内核</small>
          </span>
          <Settings2 size={16} />
        </button>
      </div>
    </aside>
  );
}
