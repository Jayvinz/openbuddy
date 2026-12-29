import {
  ArrowRight,
  Cpu,
  FolderKanban,
  FolderPlus,
  Menu,
  MessagesSquare,
  Plus,
  ShieldAlert,
} from 'lucide-react';
import type { AppState } from '../types';
import { relativeTime } from '../format';
import { BrandMark } from './BrandMark';
import { KernelGlyph } from './Kernel';

interface WelcomeViewProps {
  state: AppState;
  onOpenSidebar: () => void;
  onNewProject: () => void;
  onSelectSession: (id: string) => void;
  onOpenKernelManager: () => void;
}

export function WelcomeView({ state, onOpenSidebar, onNewProject, onSelectSession, onOpenKernelManager }: WelcomeViewProps) {
  const recent = state.sessions.slice(0, 4);
  return (
    <main className="main-panel welcome-view">
      <header className="welcome-topbar">
        <button type="button" className="icon-btn mobile-menu-btn" onClick={onOpenSidebar} aria-label="打开项目列表">
          <Menu size={19} />
        </button>
        <span className="welcome-top-brand">
          <BrandMark size={22} /> OpenBuddy
        </span>
      </header>

      <div className="welcome-scroll">
        {state.projects.length === 0 ? (
          <div className="onboarding">
            <div className="onboarding-mark">
              <BrandMark size={52} />
            </div>
            <div className="ns-eyebrow">OPENBUDDY · MVP</div>
            <h1>
              把项目交给最合适的
              <br />
              <em>Agent 内核</em>
            </h1>
            <p className="onboarding-sub">
              OpenBuddy 是一个本地优先的 Agent 工作台：项目、会话转录与界面由它负责，真正的推理与执行交给可随时替换的内核——OMP、Claude Code、opencode、Codex，或内置的离线 Demo 内核。
            </p>
            <div className="onboarding-actions">
              <button type="button" className="primary-btn" onClick={onNewProject}>
                <FolderPlus size={17} /> 添加第一个项目
              </button>
              <button type="button" className="secondary-btn" onClick={onOpenKernelManager}>
                <Cpu size={16} /> 查看内核状态
              </button>
            </div>

            <div className="feature-grid">
              <div className="feature-card">
                <div className="feature-icon">
                  <FolderKanban size={18} />
                </div>
                <h3>项目即工作目录</h3>
                <p>每个项目对应本机一个目录。点击项目右侧的 +，就能在对应目录中开启新会话。</p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">
                  <Cpu size={18} />
                </div>
                <h3>内核自由替换</h3>
                <p>统一适配层把各 CLI 的事件流映射为同一套协议。每个会话在建立时选定内核，之后保持不变。</p>
              </div>
              <div className="feature-card">
                <div className="feature-icon">
                  <MessagesSquare size={18} />
                </div>
                <h3>过程完全可见</h3>
                <p>思考、工具调用、命令输出与 Markdown 回复实时呈现，每次运行都沉淀为可追溯的转录。</p>
              </div>
            </div>
          </div>
        ) : (
          <div className="welcome-inner">
            <div className="ns-eyebrow">WELCOME BACK</div>
            <h1>继续最近的工作</h1>
            <p className="welcome-sub">
              从左侧选择一个会话，或在项目旁点击 <Plus size={13} /> 开始新的会话。
            </p>

            {recent.length > 0 ? (
              <div className="recent-list">
                {recent.map((session) => {
                  const project = state.projects.find((p) => p.id === session.projectId);
                  const harness = state.harnesses.find((h) => h.id === session.harnessId);
                  return (
                    <button key={session.id} type="button" className="recent-card" onClick={() => onSelectSession(session.id)}>
                      <span className="recent-glyph">
                        <KernelGlyph harness={harness} size="md" />
                      </span>
                      <span className="recent-main">
                        <span className="recent-title">{session.title}</span>
                        <span className="recent-meta">
                          {project?.name || '未知项目'} · {harness?.name || session.harnessId} · {relativeTime(session.updatedAt)} ·{' '}
                          {session.messages.length} 条消息
                        </span>
                      </span>
                      <ArrowRight size={16} className="recent-arrow" />
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="welcome-blank">
                <p>左侧已有项目，但还没有会话。点击项目右侧的 + 开始第一段对话。</p>
              </div>
            )}

            <div className="welcome-kernels">
              <div className="wk-title">
                <Cpu size={14} /> 当前执行内核
              </div>
              <div className="wk-list">
                {state.harnesses.map((item) => (
                  <span
                    key={item.id}
                    className={`wk-chip ${item.available ? 'ok' : 'off'}`}
                    title={item.available ? item.tagline : item.reason || '不可用'}
                  >
                    <KernelGlyph harness={item} size="xs" />
                    {item.name}
                    <i />
                  </span>
                ))}
              </div>
            </div>

            <p className="trust-note">
              <ShieldAlert size={14} />
              <span>内核以自动批准模式在项目目录内运行；请只添加可信项目，并注意各内核的账号与额度。</span>
            </p>
          </div>
        )}
      </div>
    </main>
  );
}
