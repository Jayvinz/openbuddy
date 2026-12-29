import { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Loader2, Pin, Search, X } from 'lucide-react';
import type { Project, Session } from '../types';
import { collapse, normalize, searchTasks, SEARCH_LIMIT } from '../sidebar-search';
import { kernelShortLabel } from './Kernel';

interface TaskSearchModalProps {
  open: boolean;
  sessions: Session[];
  projects: Project[];
  activeRuns: Record<string, unknown>;
  onClose: () => void;
  onOpen: (session: Session) => void;
}

/**
 * Task search dialog (docs §3.1 gap #15).
 *
 * Shaped like WorkBuddy's global search: a centered overlay with a fixed input and a scrolling
 * result list, opened from the sidebar button or `Ctrl+K`. A dialog rather than an in-place list
 * filter is deliberate — a hit inside a collapsed group would otherwise be unreachable.
 */
export function TaskSearchModal({ open, sessions, projects, activeRuns, onClose, onOpen }: TaskSearchModalProps) {
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  // Kept in a ref so the keydown listener does not need to re-bind on every keystroke.
  const resultRef = useRef<{ hits: { session: Session }[] }>({ hits: [] });

  const result = useMemo(() => searchTasks(query, sessions, projects), [query, sessions, projects]);
  resultRef.current = result;

  // Reset on open: a stale query would make the dialog open in a confusing state.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  // Keep the highlighted row in view when moving with the arrow keys.
  useEffect(() => {
    if (!open) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-search-index="${cursor}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }, [cursor, open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      const hits = resultRef.current.hits;
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        if (hits.length === 0) return;
        // Wrapping beats clamping here: a search list is short, and stopping dead feels broken.
        setCursor((prev) => (prev + 1) % hits.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        if (hits.length === 0) return;
        setCursor((prev) => (prev - 1 + hits.length) % hits.length);
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        const hit = hits[cursor];
        if (hit) onOpen(hit.session);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, cursor, onClose, onOpen]);

  if (!open) return null;

  const hasQuery = normalize(query).length > 0;

  return (
    <div
      className="modal-backdrop search-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="search-panel" role="dialog" aria-modal="true" aria-label="搜索任务">
        <div className="search-field">
          <Search size={16} className="search-field-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            placeholder="搜索任务"
            aria-label="搜索任务"
            onChange={(event) => {
              setQuery(event.target.value);
              // Any edit invalidates the old position; start again from the best hit.
              setCursor(0);
            }}
            onKeyDown={(event) => {
              // The dialog-level listener already handles these; stoping them here would break
              // it, so only guard against the browser's own find-in-page styling.
              if (event.key === 'Enter') event.preventDefault();
            }}
          />
          {query ? (
            <button
              type="button"
              className="search-clear"
              onClick={() => {
                setQuery('');
                setCursor(0);
                inputRef.current?.focus();
              }}
              aria-label="清空搜索"
            >
              <X size={14} />
            </button>
          ) : (
            <span className="search-esc-hint">Esc</span>
          )}
        </div>

        <div className="search-meta">
          {hasQuery ? (
            <span>搜索到 {result.total} 个任务</span>
          ) : (
            <span>最近任务</span>
          )}
          {result.truncated ? <span className="search-meta-note">仅显示前 {SEARCH_LIMIT} 个</span> : null}
        </div>

        <div className="search-results" ref={listRef} role="listbox" aria-label="搜索结果">
          {result.hits.length === 0 ? (
            <div className="search-empty">
              <p className="search-empty-title">{hasQuery ? '没有匹配的任务' : '还没有任务'}</p>
              <p className="search-empty-desc">
                {hasQuery ? '换个关键词试试，搜索只匹配任务标题。' : '新建一个任务后，就可以在这里快速找到了。'}
              </p>
            </div>
          ) : (
            result.hits.map((hit, index) => {
              const session = hit.session;
              const running = Boolean(activeRuns[session.id]);
              const harness = session.harnessId;
              return (
                <button
                  type="button"
                  key={session.id}
                  role="option"
                  aria-selected={index === cursor}
                  data-search-index={index}
                  className={`search-row ${index === cursor ? 'is-active' : ''}`}
                  onMouseMove={() => setCursor(index)}
                  onClick={() => onOpen(session)}
                >
                  {running ? (
                    <Loader2 size={13} className="session-spinner" />
                  ) : (
                    <span className="search-row-dot" />
                  )}
                  <span className="search-row-main">
                    <span className="search-row-title">
                      <Highlighted text={session.title} ranges={hit.ranges} />
                    </span>
                    <span className="search-row-sub">
                      {hit.groupName ? <span className="search-row-group">{hit.groupName}</span> : <span className="search-row-ungrouped">最近</span>}
                    </span>
                  </span>
                  {session.pinned ? <Pin size={11} className="search-row-pin" aria-label="已置顶" /> : null}
                  <span className="search-row-kernel">{kernelShortLabel(undefined, harness)}</span>
                  {index === cursor ? <CornerDownLeft size={12} className="search-row-enter" aria-hidden="true" /> : null}
                </button>
              );
            })
          )}
        </div>

        <div className="search-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> 上下切换</span>
          <span><kbd>Enter</kbd> 打开</span>
          <span><kbd>Esc</kbd> 关闭</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Renders `text` with the matched ranges wrapped in `<mark>`.
 *
 * `ranges` are offsets into the *normalized* title, so the text must be normalized the same way
 * before slicing — otherwise collapsing double spaces would shift every highlight.
 */
function Highlighted({ text, ranges }: { text: string; ranges: [number, number][] }) {
  // Ranges index into `collapse(text)` — NOT into a lowercased copy. Rendering must keep the
  // original case, otherwise searching for "MIGRATE" rewrites the title to "migrate the store".
  const display = collapse(text);
  if (ranges.length === 0) return <>{display}</>;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], index) => {
    if (start > cursor) nodes.push(<span key={`plain-${index}`}>{display.slice(cursor, start)}</span>);
    nodes.push(<mark key={`mark-${index}`}>{display.slice(start, end)}</mark>);
    cursor = end;
  });
  if (cursor < display.length) nodes.push(<span key="plain-tail">{display.slice(cursor)}</span>);
  return <>{nodes}</>;
}
