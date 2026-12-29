import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDown,
  CheckCircle2,
  Compass,
  Cpu,
  ListChecks,
  Lock,
  Plug,
  RefreshCw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import type { Draft, Harness, Project, Session } from '../types';
import { cleanVersion } from '../format';
import { BrandMark } from './BrandMark';
import { Composer, type ComposerWorktree } from './Composer';
import { KernelGlyph, MaturityBadge } from './Kernel';
import { MessageList } from './MessageList';
import { Topbar } from './Topbar';

const SUGGESTIONS = [
  { icon: Compass, text: '带我快速了解这个项目的结构' },
  { icon: Search, text: '找出最近改动中的潜在问题' },
  { icon: ListChecks, text: '把一个想法拆成可执行的步骤' },
];

interface ChatPanelProps {
  mode: 'draft' | 'session';
  project: Project;
  session?: Session | null;
  draft?: Draft | null;
  harnesses: Harness[];
  running: boolean;
  probing: boolean;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onOpenSidebar: () => void;
  onConfigure: (patch: { harnessId?: string; model?: string }) => void;
  onSend: (content: string) => Promise<void>;
  onStop: () => void;
  onProbe: () => Promise<void>;
  /** Draft-only Worktree state (docs §6.4); `null` hides the chip entirely. */
  worktree?: ComposerWorktree | null;
  worktreeCreating?: boolean;
}

function NewSessionHome({
  project,
  harnesses,
  selectedId,
  onSelect,
  onProbe,
  probing,
  onSuggestion,
}: {
  project: Project;
  harnesses: Harness[];
  selectedId: string;
  onSelect: (id: string) => void;
  onProbe: () => Promise<void>;
  probing: boolean;
  onSuggestion: (text: string) => void;
}) {
  const availableCount = harnesses.filter((h) => h.available).length;
  return (
    <div className="new-session">
      <div className="ns-hero">
        <div className="ns-mark">
          <BrandMark size={44} />
        </div>
        <div className="ns-eyebrow">NEW SESSION · {project.name}</div>
        <h2>
          今天想让 OpenBuddy
          <br className="br-wide" />
          在项目里完成什么？
        </h2>
        <p className="ns-sub">
          先选一个执行内核。它会在 <code>{project.path}</code> 中读写文件、运行命令，并把思考、工具调用与回复实时流式返回。
        </p>
      </div>

      <section className="kernel-panel" aria-label="选择执行内核">
        <div className="kernel-panel-head">
          <div>
            <div className="kp-title">
              <Cpu size={15} /> 执行内核
              <span className="kp-count">
                {availableCount}/{harnesses.length} 可用
              </span>
            </div>
            <div className="kp-desc">内核是可替换的执行引擎。现在选定，发第一条消息后即绑定，本会话内不可更改。</div>
          </div>
          <button type="button" className="probe-btn" onClick={() => void onProbe()} disabled={probing}>
            <RefreshCw size={13} className={probing ? 'spin' : ''} />
            {probing ? '检测中…' : '重新检测'}
          </button>
        </div>

        <div className="kernel-grid">
          {harnesses.map((item) => {
            const selected = item.id === selectedId;
            return (
              <button
                key={item.id}
                type="button"
                className={`kernel-card ${selected ? 'selected' : ''} ${!item.available ? 'unavailable' : ''}`}
                style={{ '--kernel-accent': item.accent } as CSSProperties}
                onClick={() => {
                  if (item.available) onSelect(item.id);
                }}
                disabled={!item.available}
                aria-pressed={selected}
                title={item.available ? item.description : item.reason || '不可用'}
              >
                <div className="kc-top">
                  <KernelGlyph harness={item} size="md" />
                  <div className="kc-titles">
                    <div className="kc-name-row">
                      <span className="kc-name">{item.name}</span>
                      <MaturityBadge maturity={item.maturity} />
                    </div>
                    <div className="kc-tagline">{item.tagline}</div>
                  </div>
                  {selected ? <CheckCircle2 size={18} className="kc-check" /> : null}
                </div>
                <p className="kc-desc">{item.description}</p>
                <div className={`kc-status ${item.available ? 'ok' : 'off'}`}>
                  {item.available ? (
                    <>
                      <span className="kc-dot" />
                      <span>{item.builtin ? '内置离线内核' : `v${cleanVersion(item.version)}`} · 就绪</span>
                    </>
                  ) : (
                    <>
                      <Lock size={11} />
                      <span className="kc-reason">{item.reason || '当前不可用'}</span>
                    </>
                  )}
                </div>
              </button>
            );
          })}
          <div className="kernel-card kernel-card-info" aria-label="接入自定义内核">
            <div className="kc-top">
              <span className="kc-info-icon">
                <Plug size={19} />
              </span>
              <div className="kc-titles">
                <div className="kc-name-row">
                  <span className="kc-name">接入自定义内核</span>
                  <span className="maturity maturity-info">扩展点</span>
                </div>
                <div className="kc-tagline">统一的 Harness Adapter 接口</div>
              </div>
            </div>
            <p className="kc-desc">
              实现探测、启动与事件解析，即可接入任意 CLI Agent；界面与会话逻辑无需改动。
            </p>
            <div className="kc-status kc-info-foot">
              <span>docs/DESIGN.md · Kernel Adapter</span>
            </div>
          </div>
        </div>
      </section>

      <div className="suggestions">
        {SUGGESTIONS.map((item) => (
          <button key={item.text} type="button" className="suggestion-chip" onClick={() => onSuggestion(item.text)}>
            <item.icon size={14} />
            {item.text}
          </button>
        ))}
      </div>

      <p className="trust-note">
        <ShieldAlert size={14} />
        <span>
          MVP 说明：内核以自动批准模式在项目目录内运行，可能读写文件或执行命令。请只添加你信任的项目，并确认所选内核的账号与额度可用。
        </span>
      </p>
    </div>
  );
}

export function ChatPanel({
  mode,
  project,
  session,
  draft,
  harnesses,
  running,
  probing,
  panelOpen,
  onTogglePanel,
  onOpenSidebar,
  onConfigure,
  onSend,
  onStop,
  onProbe,
  worktree = null,
  worktreeCreating = false,
}: ChatPanelProps) {
  const isDraft = mode === 'draft';
  const harnessId = isDraft ? draft?.harnessId || '' : session?.harnessId || '';
  const model = isDraft ? draft?.model || '' : session?.model || '';
  const harness = harnesses.find((h) => h.id === harnessId) || null;
  const messages = isDraft ? [] : session?.messages || [];
  const title = isDraft ? '新会话' : session?.title || '会话';

  const unavailable = !harness || !harness.available;
  /**
   * A draft can still pick a different kernel; an existing session cannot, so the advice has to
   * differ. Saying "在右上角重新选择内核" on a locked session would point at a control that no
   * longer exists — the honest answer there is that this session cannot continue.
   */
  const disabledReason = !harness
    ? isDraft
      ? '当前内核不存在或尚未就绪，请在右上角重新选择内核。'
      : '本会话的内核已不存在，无法继续；请新建会话。'
    : !harness.available
      ? isDraft
        ? `内核 ${harness.name} 当前不可用：${harness.reason || '未通过检测'}。请在右上角切换其他内核后继续。`
        : `内核 ${harness.name} 当前不可用：${harness.reason || '未通过检测'}。执行内核在建立会话时绑定、不可更改，因此本会话暂时无法继续；恢复该内核后可继续使用，或新建会话选择其他内核。`
      : '';

  const [input, setInput] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const nearBottomRef = useRef(true);
  const [showScrollDown, setShowScrollDown] = useState(false);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    // Existing sessions open at the latest message; the new-session page always opens at the top.
    element.scrollTop = messages.length > 0 ? element.scrollHeight : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const last = messages[messages.length - 1];
  const progressKey =
    messages.length === 0
      ? 'empty'
      : `${messages.length}|${last?.id}|${last?.content?.length || 0}|${last?.thinking?.length || 0}|${(last?.toolCalls || [])
          .map((tool) => `${tool.id}:${tool.status}:${tool.output.length}`)
          .join(',')}|${last?.status || ''}`;

  useEffect(() => {
    if (messages.length === 0 || !nearBottomRef.current) return;
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [progressKey]);

  const handleScroll = () => {
    const element = scrollRef.current;
    if (!element) return;
    const near = element.scrollHeight - element.scrollTop - element.clientHeight < 140;
    nearBottomRef.current = near;
    setShowScrollDown(!near && messages.length > 0);
  };

  const scrollToBottom = (smooth = false) => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTo({ top: element.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    nearBottomRef.current = true;
    setShowScrollDown(false);
  };

  const handleSubmit = async () => {
    const text = input.trim();
    if (!text || running || unavailable) return;
    nearBottomRef.current = true;
    setShowScrollDown(false);
    await onSend(text);
    setInput('');
    window.requestAnimationFrame(() => scrollToBottom());
  };

  const handleSuggestion = (text: string) => {
    setInput(text);
    window.requestAnimationFrame(() => {
      const element = inputRef.current;
      if (!element) return;
      element.focus();
      element.setSelectionRange(text.length, text.length);
    });
  };

  const placeholder = unavailable
    ? isDraft
      ? '当前内核不可用，请先选择内核'
      : '当前内核不可用，本会话无法继续'
    : running
      ? 'OpenBuddy 正在执行，可点击右侧按钮停止…'
      : '今天帮你做些什么？@ 添加上下文，/调用技能与指令';

  // 模型选择器展示「当前生效模型」：优先用户覆盖，其次是当前内核最近一次回复实际使用的模型。
  const lastAssistantModel = [...messages]
    .reverse()
    .find((message) => message.role === 'assistant' && message.model && (!message.harnessId || message.harnessId === harnessId))
    ?.model;
  const activeModel = model || lastAssistantModel || '';

  return (
    <main className="main-panel">
      <Topbar
        title={title}
        project={project}
        harness={harness}
        harnesses={harnesses}
        isDraft={isDraft}
        running={running}
        panelOpen={panelOpen}
        onTogglePanel={onTogglePanel}
        onOpenSidebar={onOpenSidebar}
        onConfigure={onConfigure}
      />

      <div className="chat-scroll" ref={scrollRef} onScroll={handleScroll}>
        {messages.length === 0 && isDraft ? (
          <NewSessionHome
            project={project}
            harnesses={harnesses}
            selectedId={harnessId}
            onSelect={(id) => onConfigure({ harnessId: id })}
            onProbe={onProbe}
            probing={probing}
            onSuggestion={handleSuggestion}
          />
        ) : messages.length === 0 ? (
          <div className="session-empty">
            <p>这个会话还没有消息。在下方输入第一条消息，开始对话吧。</p>
          </div>
        ) : (
          <MessageList messages={messages} harnesses={harnesses} />
        )}
        {showScrollDown ? (
          <div className="scroll-down-row">
            <button type="button" className="scroll-down-btn" onClick={() => scrollToBottom(true)}>
              <ArrowDown size={14} /> 回到底部
            </button>
          </div>
        ) : null}
      </div>

      <Composer
        value={input}
        onChange={setInput}
        onSubmit={handleSubmit}
        onStop={onStop}
        running={running}
        disabled={unavailable}
        disabledReason={disabledReason}
        placeholder={placeholder}
        inputRef={inputRef}
        projectPath={project.path}
        activeModel={activeModel}
        modelOverride={model}
        onModelChange={(next) => onConfigure({ model: next })}
        autoFocus={isDraft}
        worktree={worktree}
        worktreeCreating={worktreeCreating}
      />
    </main>
  );
}
