import { useEffect, useRef, useState, type RefObject } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Box,
  Check,
  ChevronDown,
  CircleAlert,
  FolderPlus,
  GitBranch,
  Loader2,
  Lock,
  Mic,
  Plus,
  Square,
} from 'lucide-react';
import { WorktreePicker } from './WorktreePicker';
import {
  WORKTREE_CREATING_HINT,
  WORKTREE_CREATING_TITLE,
  worktreeChipLabel,
} from '../worktree-rules';

export interface ComposerWorktree {
  /** Group primary folder: the repo a worktree would be created from. */
  cwd: string;
  enabled: boolean;
  baseBranch: string | null;
  currentBranch: string | null;
  /** Non-null disables the switch (not a git repo / limit reached). */
  blockReason: string | null;
  onToggle: (enabled: boolean) => void;
  onSelectBranch: (branch: string | null) => void;
  /** Refreshed when the picker opens, matching WorkBuddy's count refresh on panel open. */
  onCountChange?: (count: number, limit: number) => void;
}

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => Promise<void> | void;
  onStop: () => void;
  running: boolean;
  disabled: boolean;
  disabledReason?: string;
  placeholder: string;
  inputRef: RefObject<HTMLTextAreaElement>;
  projectPath: string;
  /** 当前生效模型：模型覆盖，或最近一次该内核回复实际使用的模型 */
  activeModel?: string;
  /** 用户配置的模型覆盖（空串表示跟随 CLI 默认） */
  modelOverride?: string;
  onModelChange?: (model: string) => void;
  autoFocus?: boolean;
  /** Only drafts get the chip: an existing task's checkout is fixed (docs §6.4). */
  worktree?: ComposerWorktree | null;
  /** True while the server is creating the checkout at send time. */
  worktreeCreating?: boolean;
}

type MenuKind = 'add' | 'perm' | 'model' | 'worktree' | null;

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return scope.SpeechRecognition || scope.webkitSpeechRecognition || null;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  disabled,
  disabledReason,
  placeholder,
  inputRef,
  projectPath,
  activeModel = '',
  modelOverride = '',
  onModelChange,
  autoFocus = false,
  worktree = null,
  worktreeCreating = false,
}: ComposerProps) {
  const [submitting, setSubmitting] = useState(false);
  const [menu, setMenu] = useState<MenuKind>(null);
  const [modelInput, setModelInput] = useState(modelOverride);
  const [recording, setRecording] = useState(false);
  const [speechAvailable] = useState(() => getSpeechRecognitionCtor() !== null);
  const boxRef = useRef<HTMLDivElement>(null);
  const speechRef = useRef<SpeechRecognitionLike | null>(null);
  const speechBaseRef = useRef('');

  useEffect(() => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(element.scrollHeight, 200)}px`;
  }, [value, inputRef]);

  useEffect(() => {
    // Only autofocus on desktop: on mobile it would scroll the new-session page down to the composer,
    // hiding the hero and kernel cards behind the keyboard.
    if (autoFocus && window.matchMedia('(min-width: 901px)').matches) {
      inputRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!menu) return;
    const onPointerDown = (event: PointerEvent) => {
      // The worktree picker closes itself (it owns a text input the user is typing into), so it is
      // excluded here rather than being unmounted on the first click inside the branch list.
      if (menu === 'worktree') return;
      if (!boxRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);

  useEffect(
    () => () => {
      try {
        speechRef.current?.abort();
      } catch {
        /* ignore */
      }
    },
    [],
  );

  const canSend = !disabled && !submitting && !running && !worktreeCreating && value.trim().length > 0;

  const submit = async () => {
    if (!canSend) return;
    setSubmitting(true);
    try {
      await onSubmit();
    } catch {
      /* The parent surfaces the error as a toast; keep the draft text in the box. */
    } finally {
      setSubmitting(false);
    }
  };

  const toggleMenu = (kind: Exclude<MenuKind, null>) => {
    setMenu((prev) => {
      const next = prev === kind ? null : kind;
      if (next === 'model') setModelInput(modelOverride);
      return next;
    });
  };

  const insertText = (text: string) => {
    const element = inputRef.current;
    const start = element?.selectionStart ?? value.length;
    const end = element?.selectionEnd ?? value.length;
    onChange(`${value.slice(0, start)}${text}${value.slice(end)}`);
    setMenu(null);
    window.requestAnimationFrame(() => {
      const target = inputRef.current;
      if (!target) return;
      target.focus();
      const caret = start + text.length;
      target.setSelectionRange(caret, caret);
    });
  };

  const applyModel = () => {
    const next = modelInput.trim();
    setMenu(null);
    if (next === modelOverride.trim()) return;
    onModelChange?.(next);
  };

  const toggleMic = () => {
    if (recording) {
      speechRef.current?.stop();
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || disabled || running) return;
    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Ctor();
    } catch {
      return;
    }
    recognition.lang = typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'zh-CN';
    recognition.continuous = true;
    recognition.interimResults = true;
    speechBaseRef.current = value;
    recognition.onresult = (event) => {
      let finalText = '';
      let interimText = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const result = event.results[i];
        const text = result[0]?.transcript || '';
        if (result.isFinal) finalText += text;
        else interimText += text;
      }
      const spoken = `${finalText}${interimText}`.trim();
      const base = speechBaseRef.current;
      if (!spoken) {
        onChange(base);
        return;
      }
      if (!base) {
        onChange(spoken);
        return;
      }
      const glue = /\s$/.test(base) ? '' : ' ';
      onChange(`${base}${glue}${spoken}`);
    };
    recognition.onerror = () => {
      setRecording(false);
      speechRef.current = null;
    };
    recognition.onend = () => {
      setRecording(false);
      speechRef.current = null;
    };
    speechRef.current = recognition;
    try {
      recognition.start();
      setRecording(true);
      setMenu(null);
    } catch {
      setRecording(false);
      speechRef.current = null;
    }
  };

  const dirtyModel = modelInput.trim() !== modelOverride.trim();
  const modelLabel = activeModel || '默认模型';
  const modelTitle = modelOverride
    ? `模型覆盖：${modelOverride}（点击修改）`
    : activeModel
      ? `当前使用：${activeModel}（跟随 CLI 默认，点击可覆盖）`
      : '跟随 CLI 默认模型（点击可覆盖）';

  return (
    <div className="composer-dock">
      <div className="composer-wrap">
        {disabled && !running && disabledReason ? (
          <div className="composer-warning" role="status">
            <AlertTriangle size={14} />
            <span>{disabledReason}</span>
          </div>
        ) : null}
        {worktreeCreating ? (
          <div className="wt-creating" role="status" aria-live="polite">
            <Loader2 size={14} className="spin" />
            <span className="wt-creating-main">
              <span className="wt-creating-title">{WORKTREE_CREATING_TITLE}</span>
              <span className="wt-creating-hint">{WORKTREE_CREATING_HINT}</span>
            </span>
          </div>
        ) : null}
        <div
          ref={boxRef}
          className={`composer-box ${disabled && !running ? 'is-disabled' : ''} ${running ? 'is-running' : ''}`}
        >
          <textarea
            ref={inputRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onFocus={() => setMenu(null)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                void submit();
              }
            }}
            placeholder={placeholder}
            rows={1}
            disabled={disabled && !running}
            aria-label="输入消息"
            spellCheck={false}
          />

          <div className="composer-toolbar">
            <div className="ct-left">
              <div className="popover-anchor">
                <button
                  type="button"
                  className={`ct-btn ct-add ${menu === 'add' ? 'is-open' : ''}`}
                  onClick={() => toggleMenu('add')}
                  title="添加上下文"
                  aria-label="添加上下文"
                  aria-haspopup="dialog"
                  aria-expanded={menu === 'add'}
                >
                  <Plus size={20} strokeWidth={1.9} />
                </button>
                {menu === 'add' ? (
                  <div className="ct-pop ct-pop-add" role="dialog" aria-label="添加上下文">
                    <div className="ct-pop-title">添加上下文</div>
                    <button type="button" className="ct-pop-row" onClick={() => insertText(`@${projectPath} `)}>
                      <FolderPlus size={15} />
                      <span className="ct-pop-main">
                        <span className="ct-pop-name">插入当前项目路径</span>
                        <span className="ct-pop-desc ct-pop-mono">{projectPath}</span>
                      </span>
                    </button>
                    <p className="ct-pop-note">
                      在输入框用 <code>@</code> 引用项目路径；附件与文件选择器将在后续版本支持。
                    </p>
                  </div>
                ) : null}
              </div>

              <div className="popover-anchor">
                <button
                  type="button"
                  className={`ct-perm ${menu === 'perm' ? 'is-open' : ''}`}
                  onClick={() => toggleMenu('perm')}
                  title="工具权限：内核以自动批准模式运行"
                  aria-haspopup="dialog"
                  aria-expanded={menu === 'perm'}
                >
                  <CircleAlert size={15} />
                  <span>允许完全访问</span>
                  <ChevronDown size={13} className={`ct-chevron ${menu === 'perm' ? 'up' : ''}`} />
                </button>
                {menu === 'perm' ? (
                  <div className="ct-pop ct-pop-perm" role="dialog" aria-label="工具权限">
                    <div className="ct-pop-title">工具权限</div>
                    <div className="ct-pop-item is-active">
                      <CircleAlert size={15} />
                      <span className="ct-pop-main">
                        <span className="ct-pop-name">
                          允许完全访问
                          <Check size={13} className="ct-pop-check" />
                        </span>
                        <span className="ct-pop-desc">自动批准全部工具调用，可在项目目录内读写文件、执行命令。</span>
                      </span>
                    </div>
                    <div className="ct-pop-item is-disabled" aria-disabled="true">
                      <Lock size={15} />
                      <span className="ct-pop-main">
                        <span className="ct-pop-name">逐次确认</span>
                        <span className="ct-pop-desc">每次工具调用前询问 · 规划中（P1）</span>
                      </span>
                    </div>
                    <p className="ct-pop-note">当前 MVP 仅支持自动批准模式，请只添加你信任的项目。</p>
                  </div>
                ) : null}
              </div>

              {/* Worktree chip: drafts only. Flipping it never creates anything — the checkout is
                  made when the first message is sent (docs §6.7). */}
              {worktree ? (
                <div className="popover-anchor">
                  <button
                    type="button"
                    className={`ct-worktree ${worktree.enabled ? 'is-on' : ''} ${menu === 'worktree' ? 'is-open' : ''}`}
                    onClick={() => toggleMenu('worktree')}
                    title={
                      worktree.enabled
                        ? `本次使用 Worktree（基线：${worktreeChipLabel(worktree.baseBranch, true)}）`
                        : '为本次任务创建独立工作区'
                    }
                    aria-haspopup="dialog"
                    aria-expanded={menu === 'worktree'}
                  >
                    <GitBranch size={14} />
                    <span className="ct-worktree-label">{worktreeChipLabel(worktree.baseBranch, worktree.enabled)}</span>
                    <ChevronDown size={12} className={`ct-chevron ${menu === 'worktree' ? 'up' : ''}`} />
                  </button>
                  {menu === 'worktree' ? (
                    <WorktreePicker
                      cwd={worktree.cwd}
                      enabled={worktree.enabled}
                      baseBranch={worktree.baseBranch}
                      currentBranch={worktree.currentBranch}
                      blockReason={worktree.blockReason}
                      onCountChange={worktree.onCountChange}
                      onToggle={worktree.onToggle}
                      onSelectBranch={(branch) => {
                        // Choosing a base branch *is* the intent to use a worktree, so the switch
                        // turns on with it and the popover closes — otherwise every task would
                        // need two extra clicks (pick branch, toggle, close).
                        worktree.onSelectBranch(branch);
                        setMenu(null);
                      }}
                      onClose={() => setMenu(null)}
                    />
                  ) : null}
                </div>
              ) : null}
            </div>

            <div className="ct-right">
              <span
                className={`ct-ring ${running ? 'is-running' : ''}`}
                title={running ? '正在运行' : '空闲'}
                aria-hidden="true"
              />
              <div className="popover-anchor">
                <button
                  type="button"
                  className={`ct-model ${menu === 'model' ? 'is-open' : ''}`}
                  onClick={() => toggleMenu('model')}
                  title={modelTitle}
                  aria-haspopup="dialog"
                  aria-expanded={menu === 'model'}
                >
                  <Box size={15} />
                  <span className="ct-model-name">{modelLabel}</span>
                  <ChevronDown size={13} className={`ct-chevron ${menu === 'model' ? 'up' : ''}`} />
                </button>
                {menu === 'model' ? (
                  <div className="ct-pop ct-pop-model" role="dialog" aria-label="模型设置">
                    <div className="ct-pop-title">模型</div>
                    <div className="model-row">
                      <input
                        value={modelInput}
                        onChange={(event) => setModelInput(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter') {
                            event.preventDefault();
                            applyModel();
                          }
                        }}
                        placeholder="留空跟随 CLI 默认模型"
                        spellCheck={false}
                        autoComplete="off"
                        aria-label="模型覆盖"
                      />
                      <button type="button" className="btn-mini" disabled={!dirtyModel} onClick={applyModel}>
                        应用
                      </button>
                    </div>
                    {activeModel ? (
                      <p className="ct-pop-current">
                        当前生效：<code>{activeModel}</code>
                        {modelOverride ? '（覆盖）' : '（最近一次回复）'}
                      </p>
                    ) : null}
                    <p className="model-hint">
                      原样传给内核的 <code>--model</code> / <code>-m</code>；留空跟随 CLI 默认模型，切换内核时会自动清空。
                    </p>
                    {modelOverride ? (
                      <button
                        type="button"
                        className="ct-pop-reset"
                        onClick={() => {
                          setMenu(null);
                          onModelChange?.('');
                        }}
                      >
                        恢复使用 CLI 默认模型
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <button
                type="button"
                className={`ct-btn ct-mic ${recording ? 'is-recording' : ''}`}
                onClick={toggleMic}
                disabled={!speechAvailable || disabled || running}
                title={
                  !speechAvailable
                    ? '当前浏览器不支持语音输入'
                    : recording
                      ? '停止语音输入'
                      : '语音输入'
                }
                aria-label={recording ? '停止语音输入' : '语音输入'}
                aria-pressed={recording}
              >
                <Mic size={17} />
              </button>

              {running ? (
                <button type="button" className="send-btn stop" onClick={onStop} title="停止生成" aria-label="停止生成">
                  <Square size={11} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  className="send-btn send"
                  disabled={!canSend}
                  onClick={() => void submit()}
                  title="发送（Enter）"
                  aria-label="发送消息"
                >
                  {submitting ? <Loader2 size={16} className="spin" /> : <ArrowUp size={17} strokeWidth={2.5} />}
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
