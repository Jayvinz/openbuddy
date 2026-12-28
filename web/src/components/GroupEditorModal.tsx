import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, FolderPlus, Star, Trash2 } from 'lucide-react';
import type { Project } from '../types';
import { errorMessage } from '../format';
import { Modal } from './Modal';
import { MAX_FOLDERS, checkGroupName, folderLabel, nameWidth } from '../group-rules';

interface DraftFolder {
  path: string;
  primary: boolean;
  exists: boolean;
}

export function GroupEditorModal({
  open,
  project,
  projects,
  workspaceRoot,
  onClose,
  onCreate,
  onSave,
  onValidate,
}: {
  open: boolean;
  /** `null` = create a new group. */
  project: Project | null;
  projects: Project[];
  workspaceRoot: string;
  onClose: () => void;
  onCreate: (payload: { name: string; folders: { path: string; primary: boolean }[] }) => Promise<void>;
  onSave: (projectId: string, payload: { name: string; folders: { path: string; primary: boolean }[] }) => Promise<void>;
  onValidate: (projectId: string) => Promise<{ path: string; primary: boolean; exists: boolean }[]>;
}) {
  const [name, setName] = useState('');
  const [folders, setFolders] = useState<DraftFolder[]>([]);
  const [pathInput, setPathInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [validating, setValidating] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isEdit = Boolean(project);

  useEffect(() => {
    if (!open) return;
    setName(project?.name ?? '');
    setFolders(
      (project?.folders ?? []).map((folder) => ({ path: folder.path, primary: Boolean(folder.primary), exists: true })),
    );
    setPathInput('');
    setError(null);
    setSubmitting(false);

    // Existing folders may have been deleted or moved while the app was closed, so ask the
    // server which ones are still real before showing them.
    if (project) {
      setValidating(true);
      onValidate(project.id)
        .then((checked) => {
          setFolders(
            checked.map((item) => ({
              path: item.path,
              primary: item.primary,
              exists: item.exists,
            })),
          );
        })
        .catch(() => {
          /* keep the un-validated list; saving is still allowed */
        })
        .finally(() => setValidating(false));
    }
    // `onValidate` is stable per render of the parent; re-running on it would re-fetch in a loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project]);

  const nameCheck = useMemo(() => checkGroupName(name, projects, project?.id ?? null), [name, projects, project]);

  const addFolder = () => {
    const value = pathInput.trim();
    if (!value) return;
    if (folders.length >= MAX_FOLDERS) {
      setError(`已达到 ${MAX_FOLDERS} 个文件夹上限`);
      return;
    }
    if (folders.some((f) => f.path.toLowerCase() === value.toLowerCase())) {
      setError('该文件夹已在列表中');
      return;
    }
    // Optimistically treat a typed path as valid; the server re-checks on save and reports
    // "文件夹不存在" if it is not.
    setFolders((prev) => [...prev, { path: value, primary: prev.length === 0, exists: true }]);
    setPathInput('');
    setError(null);
  };

  const setPrimary = (index: number) => {
    setFolders((prev) => prev.map((folder, i) => ({ ...folder, primary: i === index })));
  };

  const removeFolder = (index: number) => {
    setFolders((prev) => {
      const next = prev.filter((_, i) => i !== index);
      // Removing the primary promotes the first survivor so the list stays valid.
      if (next.length > 0 && !next.some((f) => f.primary)) next[0] = { ...next[0], primary: true };
      return next;
    });
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (!nameCheck.valid) {
      setError(nameCheck.message);
      return;
    }
    if (folders.length === 0) {
      setError('请至少关联一个文件夹');
      return;
    }
    setSubmitting(true);
    setError(null);
    const payload = {
      name: name.trim(),
      folders: folders.map((folder) => ({ path: folder.path, primary: folder.primary })),
    };
    try {
      if (project) await onSave(project.id, payload);
      else await onCreate(payload);
    } catch (err) {
      setError(errorMessage(err));
      setSubmitting(false);
    }
  };

  const widthUsed = nameWidth(name);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={isEdit ? '编辑分组' : '新建分组'}
      subtitle={
        isEdit
          ? undefined
          : '分组可用于整理你的任务列表，还可关联文件夹，让 OpenBuddy 参考已有资料，并将生成的产物文件保存到该文件夹'
      }
      width={560}
    >
      <form className="form-stack" onSubmit={submit}>
        <div className="field">
          <label htmlFor="group-name">分组名称</label>
          <input
            id="group-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="输入分组名称"
            autoComplete="off"
            autoFocus
            aria-invalid={!nameCheck.valid && name.length > 0}
          />
          <p className={`field-hint ${nameCheck.valid ? '' : 'is-error'}`}>
            {name.length > 0 && !nameCheck.valid
              ? nameCheck.message
              : `${widthUsed} / 32（半角字符计 1，汉字计 2）`}
          </p>
        </div>

        <div className="field">
          <label>
            关联本地文件夹
            <span className="field-count">
              {folders.length} / {MAX_FOLDERS}
            </span>
          </label>
          <p className="field-hint">OpenBuddy 可参考文件夹内已有资料，并将生成的产物文件优先保存到该文件夹内</p>

          <div className="folder-list">
            {folders.length === 0 ? <p className="folder-empty">还没有关联文件夹</p> : null}
            {folders.map((folder, index) => (
              <div className={`folder-row ${folder.exists ? '' : 'is-missing'}`} key={`${folder.path}-${index}`}>
                <span className="folder-icon">
                  <FolderPlus size={13} />
                </span>
                <span className="folder-main">
                  <span className="folder-name">
                    {folderLabel(folder.path)}
                    {folder.primary ? <span className="folder-badge">主要</span> : null}
                    {!folder.exists ? (
                      <span className="folder-badge is-warn">
                        <AlertTriangle size={10} /> 已失效
                      </span>
                    ) : null}
                  </span>
                  <span className="folder-path" title={folder.path}>
                    {folder.path}
                  </span>
                </span>
                {!folder.primary ? (
                  <button
                    type="button"
                    className="btn-mini ghost"
                    onClick={() => setPrimary(index)}
                    title="优先参考此文件夹，优先将生成的产物文件保存到此文件夹内"
                  >
                    设为主要
                  </button>
                ) : (
                  <span className="folder-primary-tag" title="优先参考此文件夹，优先将生成的产物文件保存到此文件夹内">
                    <Star size={12} fill="currentColor" />
                  </span>
                )}
                <button
                  type="button"
                  className="icon-btn folder-remove"
                  onClick={() => removeFolder(index)}
                  aria-label={`移除文件夹 ${folderLabel(folder.path)}`}
                  title="移除（不会删除该文件夹里的任务）"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
          </div>

          <div className="folder-add">
            <input
              ref={inputRef}
              className="mono-input"
              value={pathInput}
              onChange={(event) => setPathInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  addFolder();
                }
              }}
              placeholder="输入文件夹绝对路径后回车添加"
              spellCheck={false}
              autoComplete="off"
              disabled={folders.length >= MAX_FOLDERS}
            />
            <button
              type="button"
              className="btn-mini"
              onClick={addFolder}
              disabled={!pathInput.trim() || folders.length >= MAX_FOLDERS}
              title={folders.length >= MAX_FOLDERS ? `已达到 ${MAX_FOLDERS} 个文件夹上限` : undefined}
            >
              添加文件夹
            </button>
          </div>
          <div className="quick-paths">
            <button type="button" className="quick-chip" onClick={() => setPathInput(workspaceRoot)} title={workspaceRoot}>
              使用当前工作区
            </button>
          </div>
          {validating ? <p className="field-hint">正在检查文件夹是否仍然存在…</p> : null}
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
          <button type="submit" className="btn-primary" disabled={submitting || !nameCheck.valid}>
            {submitting ? '保存中…' : isEdit ? '保存' : '创建'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

