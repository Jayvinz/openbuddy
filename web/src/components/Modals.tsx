import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, FolderPlus, Layers, RefreshCw, Star } from 'lucide-react';
import type { Harness, Project } from '../types';
import { cleanVersion, errorMessage } from '../format';
import { KernelGlyph, MaturityBadge } from './Kernel';
import { Modal } from './Modal';

export function NewProjectModal({
  open,
  onClose,
  workspaceRoot,
  existingCount,
  onCreate,
}: {
  open: boolean;
  onClose: () => void;
  workspaceRoot: string;
  existingCount: number;
  onCreate: (payload: { name?: string; path: string }) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [pathValue, setPathValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName('');
    setPathValue('');
    setError(null);
    setSubmitting(false);
  }, [open]);

  const sep = workspaceRoot.includes('\\') ? '\\' : '/';
  const root = workspaceRoot.replace(/[\\/]+$/, '');
  const examplePath = `${root}${sep}playground${sep}demo`;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    const trimmedPath = pathValue.trim();
    if (!trimmedPath) {
      setError('请填写工作目录，或点击下方「使用当前工作区」。');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onCreate({ name: name.trim() || undefined, path: trimmedPath });
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title="新建项目"
      subtitle="一个项目对应本机的一个工作目录，会话会在该目录中运行。"
      width={540}
    >
      <form className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="project-name">项目名称</label>
          <input
            id="project-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="可选，留空则使用文件夹名"
            maxLength={60}
            autoComplete="off"
          />
        </div>

        <div className="field">
          <label htmlFor="project-path">工作目录</label>
          <input
            id="project-path"
            className="mono-input"
            value={pathValue}
            onChange={(event) => setPathValue(event.target.value)}
            placeholder="绝对路径，或相对工作区根目录的路径"
            spellCheck={false}
            autoComplete="off"
          />
          <div className="quick-paths">
            <button
              type="button"
              className="quick-chip"
              onClick={() => setPathValue(workspaceRoot)}
              title={workspaceRoot}
            >
              使用当前工作区
            </button>
            <button
              type="button"
              className="quick-chip"
              onClick={() => {
                setPathValue(examplePath);
                if (!name.trim()) setName('demo-playground');
              }}
              title={examplePath}
            >
              新建示例目录
            </button>
          </div>
          <p className="field-hint">
            目录不存在时会自动创建；相对路径基于工作区根目录解析。
            {existingCount > 0 ? ' 同一目录不能重复添加为项目。' : ''}
          </p>
        </div>

        <div className="form-callout">
          <FolderPlus size={15} />
          <span>
            内核将在该目录内读写文件并执行命令；移除项目只会删除 OpenBuddy 中的会话记录，不会删除本地文件。
          </span>
        </div>

        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}

        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
            取消
          </button>
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? '正在创建…' : '创建项目'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function KernelManagerModal({
  open,
  onClose,
  harnesses,
  defaultHarnessId,
  probing,
  onProbe,
  onSetDefault,
}: {
  open: boolean;
  onClose: () => void;
  harnesses: Harness[];
  defaultHarnessId: string;
  probing: boolean;
  onProbe: () => Promise<void>;
  onSetDefault: (id: string) => Promise<void>;
}) {
  const [settingId, setSettingId] = useState<string | null>(null);

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="内核管理"
      subtitle="执行引擎是可替换的：OpenBuddy 负责项目、会话与事件流，内核负责推理、工具调用和真实执行。"
      width={680}
      footer={
        <div className="modal-actions">
          <button type="button" className="btn-secondary" onClick={() => void onProbe()} disabled={probing}>
            <RefreshCw size={14} className={probing ? 'spin' : ''} />
            {probing ? '检测中…' : '重新检测全部内核'}
          </button>
          <button type="button" className="btn-primary" onClick={onClose}>
            <Check size={15} /> 完成
          </button>
        </div>
      }
    >
      <div className="km-note">
        <Layers size={15} />
        <span>
          默认内核用于新建会话。每个内核通过统一的适配器接口接入：探测可用性、启动进程、解析事件、映射回同一套思考 / 文本 /
          工具 / 用量事件。
        </span>
      </div>

      <div className="km-list">
        {harnesses.map((item) => {
          const isDefault = item.id === defaultHarnessId;
          return (
            <div key={item.id} className={`km-row ${item.available ? '' : 'off'}`}>
              <KernelGlyph harness={item} size="md" />
              <div className="km-main">
                <div className="km-name-row">
                  <strong>{item.name}</strong>
                  <MaturityBadge maturity={item.maturity} />
                  {item.available ? (
                    <span className="km-ready">
                      <i /> 就绪
                    </span>
                  ) : (
                    <span className="km-down">
                      <i /> 不可用
                    </span>
                  )}
                </div>
                <p className="km-desc">{item.description}</p>
                <div className="km-meta">
                  <code>{item.command}</code>
                  {item.version ? <span>v{cleanVersion(item.version)}</span> : null}
                  {item.available && item.path ? (
                    <span className="km-path" title={item.path}>
                      {item.path}
                    </span>
                  ) : null}
                </div>
                {!item.available ? <p className="km-reason">{item.reason || '未通过检测'}</p> : null}
              </div>
              <div className="km-action">
                {isDefault ? (
                  <span className="km-default">
                    <Star size={13} fill="currentColor" /> 默认
                  </span>
                ) : (
                  <button
                    type="button"
                    className="btn-mini ghost"
                    disabled={!item.available || settingId !== null}
                    onClick={async () => {
                      setSettingId(item.id);
                      try {
                        await onSetDefault(item.id);
                      } finally {
                        setSettingId(null);
                      }
                    }}
                  >
                    {settingId === item.id ? '设置中…' : item.available ? '设为默认' : '不可用'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}

export function RenameProjectModal({
  project,
  onClose,
  onRename,
}: {
  project: Project | null;
  onClose: () => void;
  onRename: (projectId: string, name: string) => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!project) return;
    setName(project.name);
    setError(null);
    setSubmitting(false);
  }, [project]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!project || submitting) return;
    const trimmed = name.trim();
    if (!trimmed) {
      setError('项目名称不能为空');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onRename(project.id, trimmed);
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  };

  return (
    <Modal open={Boolean(project)} onClose={onClose} title="重命名项目" width={430}>
      <form className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="rename-project-input">项目名称</label>
          <input
            id="rename-project-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            autoFocus
            autoComplete="off"
          />
          <p className="field-hint field-hint-path">{project?.path}</p>
        </div>
        {error ? (
          <div className="form-error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onClose} disabled={submitting}>
            取消
          </button>
          <button type="submit" className="btn-primary" disabled={submitting}>
            {submitting ? '保存中…' : '保存名称'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  tone = 'danger',
  extra,
  disabled = false,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  tone?: 'danger' | 'primary';
  /** Extra content between the copy and the buttons (e.g. the Worktree cleanup checkbox). */
  extra?: ReactNode;
  disabled?: boolean;
  onClose: () => void;
  onConfirm: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setBusy(false);
  }, [open]);

  const handleConfirm = async () => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={title} width={460}>
      <p className="confirm-text">{description}</p>
      {extra}
      <div className="form-actions">
        <button type="button" className="btn-secondary" onClick={onClose} disabled={busy}>
          取消
        </button>
        <button
          type="button"
          className={tone === 'danger' ? 'btn-danger' : 'btn-primary'}
          onClick={() => void handleConfirm()}
          disabled={busy || disabled}
        >
          {busy ? '处理中…' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
