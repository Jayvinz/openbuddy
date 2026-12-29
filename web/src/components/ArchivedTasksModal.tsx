import { useEffect, useMemo, useState } from 'react';
import { Archive, Search, Undo2 } from 'lucide-react';
import type { Project, Session } from '../types';
import { Modal } from './Modal';

/**
 * "已归档的任务" (docs §3.11).
 *
 * Batch archive is only honest if there is a way back out, so this view is part of the feature
 * rather than a follow-up: archived tasks leave every sidebar section, and without an entry point
 * they would be indistinguishable from deleted ones.
 */
export function ArchivedTasksModal({
  open,
  sessions,
  projects,
  onClose,
  onRestore,
  onDelete,
}: {
  open: boolean;
  sessions: Session[];
  projects: Project[];
  onClose: () => void;
  onRestore: (session: Session) => void;
  onDelete: (session: Session) => void;
}) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) setQuery('');
  }, [open]);

  const projectName = useMemo(() => {
    const map = new Map(projects.map((project) => [project.id, project.name]));
    return (id: string | null) => (id ? (map.get(id) ?? '未知分组') : '未分组');
  }, [projects]);

  const archived = useMemo(() => sessions.filter((session) => Boolean(session.archivedAt)), [sessions]);

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const filtered = needle
      ? archived.filter((session) => session.title.toLowerCase().includes(needle))
      : archived;
    // Most recently archived first: that is the order the user is most likely to want to undo.
    return [...filtered].sort((a, b) => {
      const at = new Date(b.archivedAt || 0).getTime();
      const bt = new Date(a.archivedAt || 0).getTime();
      return at !== bt ? at - bt : a.id < b.id ? -1 : 1;
    });
  }, [archived, query]);

  return (
    <Modal open={open} onClose={onClose} title="已归档的任务" subtitle="归档的任务不占用侧栏，可随时恢复" width={560}>
      <div className="archive-search">
        <Search size={14} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索已归档的任务"
          aria-label="搜索已归档的任务"
          autoFocus
        />
        <span className="archive-total">{archived.length}</span>
      </div>

      <div className="archive-list">
        {rows.length === 0 ? (
          <div className="archive-empty">
            <Archive size={20} />
            <p>{archived.length === 0 ? '还没有归档的任务' : '没有匹配的任务'}</p>
          </div>
        ) : (
          rows.map((session) => (
            <div className="archive-row" key={session.id}>
              <div className="archive-row-main">
                <span className="archive-row-title" title={session.title}>
                  {session.title}
                </span>
                <span className="archive-row-meta">
                  {projectName(session.projectId)} · 归档于 {formatArchivedAt(session.archivedAt)}
                </span>
              </div>
              <div className="archive-row-actions">
                <button type="button" className="archive-action" onClick={() => onRestore(session)} title="恢复到原分组">
                  <Undo2 size={13} /> 恢复
                </button>
                <button
                  type="button"
                  className="archive-action is-danger"
                  onClick={() => onDelete(session)}
                  title="永久删除"
                >
                  删除
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </Modal>
  );
}

function formatArchivedAt(iso?: string | null): string {
  if (!iso) return '未知时间';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '未知时间';
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
