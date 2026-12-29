import { useEffect, useState } from 'react';
import { Check, Folder, FolderPlus, Inbox } from 'lucide-react';
import type { Project } from '../types';
import { projectColor } from '../format';
import { Modal } from './Modal';
import { countGroupTasks } from '../sidebar-sections';
import type { Session } from '../types';

/**
 * Group picker for a task (docs §5).
 *
 * Top fixed row detaches the task into "recent"; the bottom row opens the full editor so a group
 * can be created inline. Moving never rewrites the task's `cwd`.
 */
export function MoveToGroupModal({
  open,
  session,
  projects,
  sessions,
  onClose,
  onMove,
  onCreateNew,
}: {
  open: boolean;
  session: Session | null;
  projects: Project[];
  sessions: Session[];
  onClose: () => void;
  onMove: (sessionId: string, projectId: string | null) => Promise<void>;
  onCreateNew: () => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (open) setBusy(null);
  }, [open]);

  if (!session) return null;

  const pick = async (projectId: string | null) => {
    if (busy) return;
    setBusy(projectId ?? 'none');
    try {
      await onMove(session.id, projectId);
    } finally {
      setBusy(null);
    }
  };

  const sorted = [...projects].sort((a, b) => {
    const bySort = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
    return bySort !== 0 ? bySort : a.name.localeCompare(b.name, 'zh-CN');
  });

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title="分组" width={420}>
      <div className="move-list">
        <button
          type="button"
          className={`move-row ${session.projectId === null ? 'is-current' : ''}`}
          onClick={() => void pick(null)}
          disabled={busy !== null}
        >
          <span className="move-icon is-inbox">
            <Inbox size={13} />
          </span>
          <span className="move-main">
            <span className="move-name">不选择分组</span>
            <span className="move-meta">任务会出现在「最近」</span>
          </span>
          {session.projectId === null ? <Check size={14} className="move-check" /> : null}
        </button>

        {sorted.length === 0 ? (
          <p className="move-empty">暂无分组</p>
        ) : (
          sorted.map((project) => {
            const isCurrent = session.projectId === project.id;
            return (
              <button
                type="button"
                key={project.id}
                className={`move-row ${isCurrent ? 'is-current' : ''}`}
                onClick={() => void pick(project.id)}
                disabled={busy !== null || isCurrent}
                title={project.path}
              >
                <span className="move-icon" style={{ background: projectColor(project.id) }}>
                  <Folder size={13} strokeWidth={2.2} />
                </span>
                <span className="move-main">
                  <span className="move-name">{project.name}</span>
                  <span className="move-meta">{countGroupTasks(sessions, project.id)} 个任务</span>
                </span>
                {isCurrent ? <Check size={14} className="move-check" /> : null}
              </button>
            );
          })
        )}
      </div>

      <div className="move-footer">
        <button
          type="button"
          className="move-row is-create"
          onClick={() => {
            onClose();
            onCreateNew();
          }}
          disabled={busy !== null}
        >
          <span className="move-icon is-create">
            <FolderPlus size={13} />
          </span>
          <span className="move-main">
            <span className="move-name">保存到新分组</span>
          </span>
        </button>
      </div>
    </Modal>
  );
}
