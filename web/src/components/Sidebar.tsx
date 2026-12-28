import { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  Copy,
  Folder,
  FolderPlus,
  Loader2,
  MessageSquarePlus,
  MoreHorizontal,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type { AppState, Draft, Project, Session } from '../types';
import { projectColor } from '../format';
import { BrandMark } from './BrandMark';
import { kernelShortLabel } from './Kernel';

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
  onDeleteProject: (project: Project) => void;
  onCopyPath: (project: Project) => void;
  onDeleteSession: (session: Session) => void;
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
  onDeleteProject,
  onCopyPath,
  onDeleteSession,
}: SidebarProps) {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [menuProject, setMenuProject] = useState<string | null>(null);

  useEffect(() => {
    if (!menuProject) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest('.project-menu-anchor')) setMenuProject(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuProject(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuProject]);

  const projects = useMemo(
    () =>
      [...state.projects].sort((a, b) => {
        const bySort = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
        return bySort !== 0 ? bySort : String(a.createdAt).localeCompare(String(b.createdAt));
      }),
    [state.projects],
  );

  const sessionsByProject = useMemo(() => {
    const map = new Map<string, Session[]>();
    const sorted = state.sessions
      .filter((session) => !session.temporary && session.projectId)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    for (const session of sorted) {
      // Guarded by the filter above; ungrouped tasks belong to the "recent" section.
      const key = session.projectId as string;
      const list = map.get(key) || [];
      list.push(session);
      map.set(key, list);
    }
    return map;
  }, [state.sessions]);

  const ungrouped = useMemo(
    () =>
      state.sessions
        .filter((session) => !session.temporary && !session.projectId)
        .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt))),
    [state.sessions],
  );

  const availableCount = state.harnesses.filter((h) => h.available).length;

  const handlePlus = (projectId: string) => {
    setCollapsed((prev) => ({ ...prev, [projectId]: false }));
    onNewSession(projectId);
  };

  const toggleProject = (projectId: string) => {
    setCollapsed((prev) => ({ ...prev, [projectId]: !prev[projectId] }));
  };

  return (
    <aside className={`sidebar ${open ? 'open' : ''}`} aria-label="项目与会话">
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
        <span>新建项目</span>
      </button>

      <div className="sidebar-section-head">
        <span>项目</span>
        <span className="section-count">{projects.length}</span>
      </div>

      <div className="sidebar-scroll">
        {ungrouped.length > 0 ? (
          <section className="project-block recent-block">
            <div className="project-head">
              <span className="project-main recent-main" title="未归组的任务会出现在这里">
                <span className="recent-label">最近</span>
                <span className="project-count">{ungrouped.length}</span>
              </span>
            </div>
            <div className="project-sessions">
              {ungrouped.map((session) => {
                const running = Boolean(state.activeRuns[session.id]);
                const harness = state.harnesses.find((h) => h.id === session.harnessId);
                const active = activeSessionId === session.id;
                return (
                  <div
                    key={session.id}
                    className={`session-row ${active ? 'active' : ''} ${running ? 'is-running' : ''}`}
                  >
                    <button
                      type="button"
                      className="session-main"
                      onClick={() => onSelectSession(session.id)}
                      title={session.title}
                    >
                      {running ? (
                        <Loader2 size={13} className="session-spinner" />
                      ) : (
                        <span className="session-status-dot" style={{ background: harness?.accent || '#8a928d' }} />
                      )}
                      <span className="session-title">{session.title}</span>
                      {!running ? (
                        <span className="session-kernel">{kernelShortLabel(harness, session.harnessId)}</span>
                      ) : null}
                    </button>
                    <button
                      type="button"
                      className="session-delete"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteSession(session);
                      }}
                      title="删除会话"
                      aria-label={`删除会话 ${session.title}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {projects.length === 0 ? (
          <div className="sidebar-empty">
            <div className="sidebar-empty-icon">
              <Folder size={20} />
            </div>
            <p className="sidebar-empty-title">还没有项目</p>
            <p className="sidebar-empty-desc">添加一个本地目录，选择一个执行内核，就可以开始第一次会话。</p>
            <button type="button" className="link-btn" onClick={onNewProject}>
              <Plus size={13} /> 新建项目
            </button>
          </div>
        ) : (
          projects.map((project) => {
            const isCollapsed = Boolean(collapsed[project.id]);
            const sessions = sessionsByProject.get(project.id) || [];
            const hasDraft = draft?.projectId === project.id;
            const draftActive = hasDraft && activeSessionId === null;
            return (
              <section className="project-block" key={project.id}>
                <div className="project-head">
                  <button
                    type="button"
                    className="project-main"
                    onClick={() => toggleProject(project.id)}
                    aria-expanded={!isCollapsed}
                    title={project.path}
                  >
                    <ChevronDown size={14} className={`proj-chevron ${isCollapsed ? 'collapsed' : ''}`} />
                    <span className="project-folder" style={{ background: projectColor(project.id) }}>
                      <Folder size={13} strokeWidth={2.2} />
                    </span>
                    <span className="project-name">{project.name}</span>
                    <span className="project-count">{sessions.length}</span>
                  </button>
                  <div className="project-actions project-menu-anchor">
                    <button
                      type="button"
                      className="proj-action plus"
                      onClick={() => handlePlus(project.id)}
                      title="新建会话"
                      aria-label={`在 ${project.name} 新建会话`}
                    >
                      <Plus size={17} strokeWidth={2.5} />
                    </button>
                    <button
                      type="button"
                      className="proj-action"
                      onClick={() => setMenuProject(menuProject === project.id ? null : project.id)}
                      title="项目操作"
                      aria-label={`${project.name} 项目操作`}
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
                            onRenameProject(project);
                          }}
                        >
                          <Pencil size={14} /> 重命名项目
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
                          className="danger"
                          onClick={() => {
                            setMenuProject(null);
                            onDeleteProject(project);
                          }}
                        >
                          <Trash2 size={14} /> 移除项目
                        </button>
                      </div>
                    ) : null}
                  </div>
                </div>

                {!isCollapsed ? (
                  <div className="project-sessions">
                    {hasDraft ? (
                      <div className={`session-row draft ${draftActive ? 'active' : ''}`}>
                        <button type="button" className="session-main" onClick={onSelectDraft} title="新会话草稿">
                          <MessageSquarePlus size={14} className="draft-icon" />
                          <span className="session-title">新会话</span>
                          <span className="draft-badge">草稿</span>
                        </button>
                      </div>
                    ) : null}

                    {sessions.map((session) => {
                      const running = Boolean(state.activeRuns[session.id]);
                      const harness = state.harnesses.find((h) => h.id === session.harnessId);
                      const active = activeSessionId === session.id;
                      return (
                        <div
                          key={session.id}
                          className={`session-row ${active ? 'active' : ''} ${running ? 'is-running' : ''}`}
                        >
                          <button
                            type="button"
                            className="session-main"
                            onClick={() => onSelectSession(session.id)}
                            title={session.title}
                          >
                            {running ? (
                              <Loader2 size={13} className="session-spinner" />
                            ) : (
                              <span
                                className="session-status-dot"
                                style={{ background: harness?.accent || '#8a928d' }}
                              />
                            )}
                            <span className="session-title">{session.title}</span>
                            {!running ? (
                              <span className="session-kernel">{kernelShortLabel(harness, session.harnessId)}</span>
                            ) : null}
                          </button>
                          <button
                            type="button"
                            className="session-delete"
                            onClick={(event) => {
                              event.stopPropagation();
                              onDeleteSession(session);
                            }}
                            title="删除会话"
                            aria-label={`删除会话 ${session.title}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      );
                    })}

                    {sessions.length === 0 && !hasDraft ? (
                      <button type="button" className="project-empty-hint" onClick={() => handlePlus(project.id)}>
                        <Plus size={13} /> 还没有会话，点击 + 开始
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })
        )}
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
