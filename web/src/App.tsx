import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { api } from './api';
import { applyEvent } from './events';
import { errorMessage } from './format';
import type { AppState, Draft, Project, ServerEvent, Session } from './types';
import { BrandMark } from './components/BrandMark';
import { ChatPanel } from './components/ChatPanel';
import { ConfirmDialog, KernelManagerModal, NewProjectModal, RenameProjectModal } from './components/Modals';
import { Sidebar } from './components/Sidebar';
import { WelcomeView } from './components/WelcomeView';

type ToastTone = 'info' | 'success' | 'error';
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
}

const FALLBACK_ORDER = ['omp', 'opencode', 'claude', 'codex', 'mock'];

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
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [kernelManagerOpen, setKernelManagerOpen] = useState(false);
  const [renameProject, setRenameProject] = useState<Project | null>(null);
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);
  const [probing, setProbing] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);

  const pushToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = (toastSeq.current += 1);
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    window.setTimeout(
      () => {
        setToasts((prev) => prev.filter((toast) => toast.id !== id));
      },
      tone === 'error' ? 5600 : 3200,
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
        setActiveSessionId((current) => current ?? next.sessions[0]?.id ?? null);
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

  // ---------- navigation ----------
  const handleSelectSession = (id: string) => {
    setDraft(null);
    setActiveSessionId(id);
    setSidebarOpen(false);
  };

  const handleSelectDraft = () => {
    setActiveSessionId(null);
    setSidebarOpen(false);
  };

  const handleNewSession = (projectId: string) => {
    if (!state) return;
    setDraft({ projectId, harnessId: pickDefaultHarness(state), model: '' });
    setActiveSessionId(null);
    setSidebarOpen(false);
  };

  // ---------- projects ----------
  const handleCreateProject = async (payload: { name?: string; path: string }) => {
    const res = await api.createProject(payload);
    setState((prev) => (prev ? applyEvent(prev, { type: 'project:created', project: res.project }) : prev));
    setNewProjectOpen(false);
    setSidebarOpen(false);
    pushToast(res.createdDirectory ? `已创建目录并添加项目「${res.project.name}」` : `已添加项目「${res.project.name}」`, 'success');
    if (state) {
      setDraft({ projectId: res.project.id, harnessId: pickDefaultHarness(state), model: '' });
      setActiveSessionId(null);
    }
  };

  const handleRenameProject = async (projectId: string, name: string) => {
    const res = await api.updateProject(projectId, { name });
    setState((prev) => (prev ? applyEvent(prev, { type: 'project:updated', project: res.project }) : prev));
    setRenameProject(null);
    pushToast('项目已重命名', 'success');
  };

  const requestDeleteProject = (project: Project) => {
    const count = state?.sessions.filter((s) => s.projectId === project.id).length || 0;
    setConfirm({
      title: '移除项目',
      description: `将从 OpenBuddy 移除项目「${project.name}」及其 ${count} 个会话记录。本地目录和文件不会被删除。`,
      confirmLabel: '移除项目',
      action: async () => {
        try {
          await api.deleteProject(project.id);
          if (activeSessionId && state?.sessions.some((s) => s.id === activeSessionId && s.projectId === project.id)) {
            setActiveSessionId(null);
          }
          if (draft?.projectId === project.id) setDraft(null);
          pushToast(`已移除项目「${project.name}」`, 'success');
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
      pushToast('已复制项目路径', 'success');
    } catch {
      pushToast('复制失败，请手动复制项目路径', 'error');
    }
  };

  // ---------- sessions ----------
  const requestDeleteSession = (session: Session) => {
    setConfirm({
      title: '删除会话',
      description: `将删除会话「${session.title}」及其全部 ${session.messages.length} 条消息记录。若会话正在运行，会先停止内核进程。`,
      confirmLabel: '删除会话',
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
    try {
      const created = await api.createSession({
        projectId: current.projectId,
        harnessId: current.harnessId,
        model: current.model || null,
      });
      createdId = created.session.id;
      setState((prev) => (prev ? applyEvent(prev, { type: 'session:created', session: created.session }) : prev));
      setDraft((prev) => (prev === current ? null : prev));
      setActiveSessionId(created.session.id);
      await api.sendMessage(created.session.id, content);
    } catch (error) {
      if (createdId) {
        pushToast(`会话已创建，但发送失败：${errorMessage(error)}`, 'error');
      } else {
        pushToast(errorMessage(error), 'error');
      }
      throw error;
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

  const activeSession = activeSessionId ? state.sessions.find((s) => s.id === activeSessionId) || null : null;
  const activeProject = activeSession ? state.projects.find((p) => p.id === activeSession.projectId) || null : null;
  const draftProject = draft ? state.projects.find((p) => p.id === draft.projectId) || null : null;
  const showDraft = Boolean(draft && draftProject && !activeSession);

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
        onNewProject={() => setNewProjectOpen(true)}
        onOpenKernelManager={() => setKernelManagerOpen(true)}
        onRenameProject={(project) => setRenameProject(project)}
        onDeleteProject={requestDeleteProject}
        onCopyPath={(project) => void handleCopyPath(project)}
        onDeleteSession={requestDeleteSession}
      />
      {sidebarOpen ? <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} aria-hidden="true" /> : null}

      <div className="workspace">
        {activeSession && activeProject ? (
          <ChatPanel
            key={`session:${activeSession.id}`}
            mode="session"
            project={activeProject}
            session={activeSession}
            harnesses={state.harnesses}
            running={Boolean(state.activeRuns[activeSession.id])}
            probing={probing}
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
            onOpenSidebar={() => setSidebarOpen(true)}
            onConfigure={configureDraft}
            onSend={sendDraft}
            onStop={() => {}}
            onProbe={handleProbe}
          />
        ) : (
          <WelcomeView
            state={state}
            onOpenSidebar={() => setSidebarOpen(true)}
            onNewProject={() => setNewProjectOpen(true)}
            onSelectSession={handleSelectSession}
            onOpenKernelManager={() => setKernelManagerOpen(true)}
          />
        )}
      </div>

      <NewProjectModal
        open={newProjectOpen}
        onClose={() => setNewProjectOpen(false)}
        workspaceRoot={state.app.workspaceRoot}
        existingCount={state.projects.length}
        onCreate={handleCreateProject}
      />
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
      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirm?.title || ''}
        description={confirm?.description || ''}
        confirmLabel={confirm?.confirmLabel || '确认'}
        onClose={() => setConfirm(null)}
        onConfirm={async () => {
          if (confirm) await confirm.action();
        }}
      />

      <div className="toast-stack" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className={`toast toast-${toast.tone}`} role="status">
            {toast.tone === 'success' ? (
              <CheckCircle2 size={16} />
            ) : toast.tone === 'error' ? (
              <AlertCircle size={16} />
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
