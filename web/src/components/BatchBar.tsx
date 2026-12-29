import { Archive, Check, Trash2, X } from 'lucide-react';
import type { Session } from '../types';
import { BATCH_EMPTY_ERROR, selectedActionCount, type BatchAction } from '../sidebar-batch';

/**
 * The batch bar that replaces the sidebar footer while selection mode is on (docs §3.11).
 *
 * Layout follows WorkBuddy's `conversation-batch-bar`: a select-all row on top, then either the
 * two action buttons or the progress line — never both. While a batch runs, the actions are
 * replaced by 「正在处理，请勿关闭页面（completed/total）」 plus a cancel button, because a second
 * action during a batch is meaningless and a hidden one is worse than an absent one.
 */
export function BatchBar({
  sessions,
  selected,
  allSelected,
  indeterminate,
  isRunning,
  operatingAction,
  progress,
  onToggleSelectAll,
  onExit,
  onArchive,
  onDelete,
  onClearSelection,
  onCancel,
  archiveDisabledReason,
}: {
  sessions: Pick<Session, 'id' | 'status'>[];
  selected: ReadonlySet<string>;
  allSelected: boolean;
  indeterminate: boolean;
  isRunning: (id: string) => boolean;
  operatingAction: BatchAction | null;
  progress: { completed: number; total: number } | null;
  onToggleSelectAll: () => void;
  onExit: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onClearSelection: () => void;
  onCancel: () => void;
  /** Copy for the archive tooltip when archive is disabled; empty when it is usable. */
  archiveDisabledReason: string;
}) {
  const selectedCount = selected.size;
  const operating = operatingAction !== null;
  const showProgress = operating && progress !== null;

  const archiveCount = selectedActionCount(sessions, selected, isRunning);
  const archiveDisabled = operating || selectedCount === 0 || archiveCount === 0;
  const deleteCount = selectedActionCount(sessions, selected, isRunning);
  const deleteDisabled = operating || selectedCount === 0 || deleteCount === 0;

  return (
    <div className="batch-bar" role="region" aria-label="批量操作">
      <div className="batch-bar-top">
        <label className={`batch-select-all ${operating ? 'is-disabled' : ''}`}>
          <span className={`batch-checkbox ${allSelected ? 'is-checked' : ''} ${indeterminate ? 'is-indeterminate' : ''}`}>
            {allSelected ? <Check size={11} strokeWidth={3} /> : indeterminate ? <span className="batch-dash" /> : null}
          </span>
          <input
            type="checkbox"
            className="batch-checkbox-input"
            checked={allSelected}
            disabled={operating}
            onChange={onToggleSelectAll}
            aria-label="全选"
          />
          <span className="batch-select-all-text">全选</span>
          {selectedCount > 0 ? <span className="batch-select-all-count">({selectedCount})</span> : null}
        </label>
        <button
          type="button"
          className="batch-exit"
          onClick={onExit}
          disabled={operating}
          title="退出批量操作 · Esc"
          aria-label="退出批量操作"
        >
          <X size={15} />
        </button>
      </div>

      {showProgress ? (
        <div className="batch-progress" role="status">
          <span className="batch-progress-text">
            正在处理，请勿关闭页面（{progress.completed}/{progress.total}）
          </span>
          <button type="button" className="btn-secondary batch-cancel" onClick={onCancel}>
            取消
          </button>
        </div>
      ) : (
        <div className="batch-actions">
          <button
            type="button"
            className="btn-secondary batch-action batch-action-archive"
            onClick={onArchive}
            disabled={archiveDisabled}
            title={archiveDisabled && archiveCount === 0 && selectedCount > 0 ? archiveDisabledReason : ''}
            data-track-id="task_batch_archive_click"
          >
            <Archive size={15} />
            归档
          </button>
          <button
            type="button"
            className="btn-secondary batch-action batch-action-delete is-danger"
            onClick={onDelete}
            disabled={deleteDisabled}
            data-track-id="task_batch_delete_click"
          >
            <Trash2 size={15} />
            删除
          </button>
        </div>
      )}

      {!operating && selectedCount === 0 ? (
        <p className="batch-hint">选择任务后可批量归档或删除</p>
      ) : null}
    </div>
  );
}

export interface BatchConfirmCopy {
  title: string;
  content: string;
  okLabel: string;
  tone: 'danger' | 'primary';
}

/** Confirm-dialog copy, including the "empty after filtering" case (docs §3.11). */
export function batchConfirmCopy(action: BatchAction, count: number): BatchConfirmCopy {
  if (count === 0) {
    return { title: '无法执行', content: BATCH_EMPTY_ERROR, okLabel: '确定', tone: 'primary' };
  }
  if (action === 'delete') {
    return {
      title: `确认删除 ${count} 项任务？`,
      content: '删除后，这些任务及其对话记录将无法恢复。若任务带有独立工作区，其文件与分支会保留。',
      okLabel: '删除',
      tone: 'danger',
    };
  }
  return {
    title: `确认归档 ${count} 项任务？`,
    // Archive keeps the transcript, and this app has its own restore entry (unlike WorkBuddy,
    // which points users at 设置 · 数据管理), so the copy names ours.
    content: '归档不会删除对话记录。归档后，可在左侧栏「已归档的任务」中查看或恢复。',
    okLabel: '归档',
    tone: 'primary',
  };
}
