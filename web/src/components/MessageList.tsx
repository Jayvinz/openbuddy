import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  FileText,
  FolderTree,
  Globe,
  Loader2,
  Search,
  Square,
  SquareTerminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { Harness, Message, ToolCall } from '../types';
import { formatArgsPreview, formatCost, formatDuration, formatTime, formatTokens, toolSummary } from '../format';
import { BrandMark } from './BrandMark';
import { KernelPill } from './Kernel';
import { Markdown } from './Markdown';

function toolIcon(name: string): LucideIcon {
  const n = name.toLowerCase();
  if (/(web|fetch|http|browse)/.test(n)) return Globe;
  if (/(list_files|list_dir|readdir)/.test(n)) return FolderTree;
  if (/(bash|shell|terminal|command|exec)/.test(n)) return SquareTerminal;
  if (/(grep|search|glob|find)/.test(n)) return Search;
  if (/(read|write|edit|patch|file)/.test(n)) return FileText;
  return Wrench;
}

function ThinkingBlock({ text, live, hasText }: { text: string; live: boolean; hasText: boolean }) {
  const [open, setOpen] = useState(live && !hasText);
  const toggledRef = useRef(false);

  useEffect(() => {
    if (!toggledRef.current) setOpen(live && !hasText);
  }, [live, hasText]);

  return (
    <div className={`thinking ${open ? 'open' : ''}`}>
      <button
        type="button"
        className="thinking-toggle"
        onClick={() => {
          toggledRef.current = true;
          setOpen((value) => !value);
        }}
        aria-expanded={open}
      >
        <Brain size={14} />
        <span>{live && !hasText ? '正在思考…' : '思考过程'}</span>
        {live ? <span className="thinking-live">LIVE</span> : null}
        <ChevronDown size={14} className="thinking-chevron" />
      </button>
      {open ? (
        <div className="thinking-content">
          {text}
          {live ? <span className="stream-caret" aria-hidden="true" /> : null}
        </div>
      ) : null}
    </div>
  );
}

function ToolCard({ tool }: { tool: ToolCall }) {
  const [open, setOpen] = useState(tool.status === 'error');
  const running = tool.status === 'running';
  const Icon = toolIcon(tool.name);
  const summary = toolSummary(tool.name, tool.args || {});
  const liveTail = tool.output.length > 300 ? `…${tool.output.slice(-300)}` : tool.output;

  useEffect(() => {
    if (tool.status === 'error') setOpen(true);
  }, [tool.status]);

  return (
    <div className={`tool-card tool-${tool.status}`}>
      <button type="button" className="tool-head" onClick={() => setOpen((value) => !value)} aria-expanded={open}>
        <span className="tool-icon">
          <Icon size={13} />
        </span>
        <span className="tool-name">{tool.name}</span>
        <span className="tool-summary">{summary}</span>
        <span className={`tool-state tool-state-${tool.status}`}>
          {running ? (
            <Loader2 size={14} className="spin" />
          ) : tool.status === 'done' ? (
            <CheckCircle2 size={14} />
          ) : tool.status === 'error' ? (
            <XCircle size={14} />
          ) : (
            <Square size={12} />
          )}
        </span>
        <ChevronDown size={14} className={`tool-chevron ${open ? 'open' : ''}`} />
      </button>
      {!open && running && tool.output ? <pre className="tool-live">{liveTail}</pre> : null}
      {open ? (
        <div className="tool-detail">
          <div className="tool-section-label">参数</div>
          <pre className="tool-pre">{formatArgsPreview(tool.args || {})}</pre>
          <div className="tool-section-label">输出</div>
          {tool.output ? (
            <pre className="tool-pre tool-output">{tool.output}</pre>
          ) : (
            <div className="tool-pending">{running ? '等待输出…' : '没有输出'}</div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function ErrorCard({ error, kernelName }: { error: string; kernelName?: string }) {
  return (
    <div className="error-card" role="alert">
      <AlertTriangle size={17} />
      <div className="error-body">
        <div className="error-title">{kernelName || '内核'} 运行失败</div>
        <pre className="error-text">{error}</pre>
        <p className="error-hint">请检查该内核的登录状态、额度或可用性后重试。执行内核在建立会话时绑定、不可更改；如需换内核请新建会话。</p>
      </div>
    </div>
  );
}

function MessageMeta({ message }: { message: Message }) {
  const usage = message.usage;
  const parts: { key: string; label: string; title?: string }[] = [];
  if (usage?.totalTokens) {
    parts.push({
      key: 'tokens',
      label: formatTokens(usage.totalTokens),
      title: `输入 ${usage.inputTokens || 0} · 输出 ${usage.outputTokens || 0}${
        usage.cacheReadTokens ? ` · 缓存读取 ${usage.cacheReadTokens}` : ''
      }`,
    });
  }
  if (usage?.costUsd) parts.push({ key: 'cost', label: formatCost(usage.costUsd), title: '本次运行的模型费用（由内核上报）' });
  if (message.durationMs !== null && message.durationMs !== undefined) {
    parts.push({ key: 'duration', label: formatDuration(message.durationMs), title: '本次运行耗时' });
  }
  if (parts.length === 0) return null;
  return (
    <div className="msg-meta">
      {parts.map((part) => (
        <span key={part.key} title={part.title}>
          {part.label}
        </span>
      ))}
    </div>
  );
}

function UserMessage({ message }: { message: Message }) {
  return (
    <div className="msg msg-user">
      <div className="user-bubble">{message.content}</div>
      <time className="user-time" title={new Date(message.createdAt).toLocaleString('zh-CN')}>
        {formatTime(message.createdAt)}
      </time>
    </div>
  );
}

function AssistantMessage({ message, harness }: { message: Message; harness: Harness | null }) {
  const streaming = message.status === 'streaming';
  const thinking = message.thinking || '';
  const tools = message.toolCalls || [];
  const content = message.content || '';
  const runningTool = tools.some((tool) => tool.status === 'running');
  const kernelName = harness?.name || message.kernelName || '内核';

  return (
    <div className="msg msg-assistant">
      <div className="assistant-avatar">
        <BrandMark size={28} />
      </div>
      <div className="assistant-body">
        <div className="assistant-head">
          <span className="assistant-name">OpenBuddy</span>
          <KernelPill harness={harness} fallbackName={message.kernelName || message.harnessId || '内核'} />
          {message.model ? (
            <span className="model-chip" title={message.provider ? `${message.provider} / ${message.model}` : message.model}>
              {message.model}
            </span>
          ) : null}
          <time className="assistant-time" title={new Date(message.createdAt).toLocaleString('zh-CN')}>
            {formatTime(message.createdAt)}
          </time>
        </div>

        {thinking ? <ThinkingBlock text={thinking} live={streaming} hasText={Boolean(content)} /> : null}

        {tools.length > 0 ? (
          <div className="tool-list">
            {tools.map((tool) => (
              <ToolCard key={tool.id} tool={tool} />
            ))}
          </div>
        ) : null}

        {content ? <Markdown>{content}</Markdown> : null}
        {streaming && content ? <span className="stream-caret block-caret" aria-hidden="true" /> : null}

        {streaming && !content ? (
          <div className="typing-row">
            <span className="typing-orbit" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span>
              {runningTool
                ? '正在执行工具…'
                : thinking
                  ? '正在思考并组织回复…'
                  : `正在等待 ${kernelName} 响应…`}
            </span>
          </div>
        ) : null}

        {message.error ? <ErrorCard error={message.error} kernelName={message.kernelName || kernelName} /> : null}

        {message.status === 'stopped' ? (
          <div className="stopped-pill">
            <Square size={10} /> 已手动停止
          </div>
        ) : null}

        {!streaming && message.status === 'done' ? <MessageMeta message={message} /> : null}
      </div>
    </div>
  );
}

export function MessageList({ messages, harnesses }: { messages: Message[]; harnesses: Harness[] }) {
  return (
    <div className="thread">
      {messages.map((message) =>
        message.role === 'user' ? (
          <UserMessage key={message.id} message={message} />
        ) : (
          <AssistantMessage
            key={message.id}
            message={message}
            harness={harnesses.find((h) => h.id === message.harnessId) || null}
          />
        ),
      )}
    </div>
  );
}
