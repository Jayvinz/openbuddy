import { useEffect, useState, type RefObject } from 'react';
import { AlertTriangle, ArrowUp, Loader2, Square } from 'lucide-react';
import type { Harness } from '../types';
import { KernelGlyph } from './Kernel';

interface ComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => Promise<void> | void;
  onStop: () => void;
  running: boolean;
  disabled: boolean;
  disabledReason?: string;
  harness: Harness | null;
  placeholder: string;
  inputRef: RefObject<HTMLTextAreaElement>;
  projectPath: string;
  autoFocus?: boolean;
}

export function Composer({
  value,
  onChange,
  onSubmit,
  onStop,
  running,
  disabled,
  disabledReason,
  harness,
  placeholder,
  inputRef,
  projectPath,
  autoFocus = false,
}: ComposerProps) {
  const [submitting, setSubmitting] = useState(false);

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

  const canSend = !disabled && !submitting && !running && value.trim().length > 0;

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

  return (
    <div className="composer-dock">
      <div className="composer-wrap">
        {disabled && !running && disabledReason ? (
          <div className="composer-warning" role="status">
            <AlertTriangle size={14} />
            <span>{disabledReason}</span>
          </div>
        ) : null}
        <div className={`composer-box ${disabled && !running ? 'is-disabled' : ''} ${running ? 'is-running' : ''}`}>
          <textarea
            ref={inputRef}
            value={value}
            onChange={(event) => onChange(event.target.value)}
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
              {submitting ? <Loader2 size={17} className="spin" /> : <ArrowUp size={18} strokeWidth={2.5} />}
            </button>
          )}
        </div>
        <div className="composer-meta">
          <span className="composer-kernel">
            {harness ? <KernelGlyph harness={harness} size="xs" /> : null}
            <span>{harness?.name || '未选择内核'}</span>
            <span className="cm-sep">·</span>
            <span>工具自动批准</span>
            <span className="cm-sep cm-hide-sm">·</span>
            <span className="cm-path cm-hide-sm" title={projectPath}>
              {projectPath}
            </span>
          </span>
          <span className="composer-hint composer-hint-wide">{running ? '正在运行 · 可随时停止' : 'Enter 发送 · Shift+Enter 换行'}</span>
        </div>
      </div>
    </div>
  );
}
