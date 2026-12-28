import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Folder, Menu } from 'lucide-react';
import type { Harness, Project } from '../types';
import { cleanVersion } from '../format';
import { KernelGlyph, MaturityBadge } from './Kernel';

interface TopbarProps {
  title: string;
  project: Project | null;
  harness: Harness | null;
  harnesses: Harness[];
  isDraft: boolean;
  running: boolean;
  needsContext: boolean;
  model: string;
  onOpenSidebar: () => void;
  onConfigure: (patch: { harnessId?: string; model?: string }) => void;
}

export function Topbar({
  title,
  project,
  harness,
  harnesses,
  isDraft,
  running,
  needsContext,
  model,
  onOpenSidebar,
  onConfigure,
}: TopbarProps) {
  const [open, setOpen] = useState(false);
  const [modelInput, setModelInput] = useState(model || '');
  const anchorRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) setModelInput(model || '');
  }, [open, model]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!anchorRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const dirtyModel = modelInput.trim() !== (model || '').trim();

  const selectHarness = (next: Harness) => {
    if (!next.available) return;
    if (next.id === harness?.id) {
      setOpen(false);
      return;
    }
    setOpen(false);
    onConfigure({ harnessId: next.id });
  };

  const applyModel = () => {
    if (!dirtyModel) return;
    setOpen(false);
    onConfigure({ model: modelInput.trim() });
  };

  return (
    <header className="topbar">
      <button type="button" className="icon-btn mobile-menu-btn" onClick={onOpenSidebar} aria-label="打开项目列表">
        <Menu size={19} />
      </button>

      <div className="topbar-info">
        <div className="topbar-title-row">
          <h1 title={title}>{title}</h1>
          {isDraft ? <span className="draft-badge">草稿</span> : null}
          {!isDraft && needsContext ? (
            <span className="context-badge" title="此会话已切换内核，下一轮会自动携带此前上下文">
              上下文待迁移
            </span>
          ) : null}
          {running ? (
            <span className="running-badge">
              <span className="running-dot" />
              运行中
            </span>
          ) : null}
        </div>
        {project ? (
          <div className="topbar-crumb">
            <Folder size={12} />
            <span className="crumb-name">{project.name}</span>
            <span className="crumb-sep">/</span>
            <span className="crumb-path" title={project.path}>
              {project.path}
            </span>
          </div>
        ) : null}
      </div>

      <div className="topbar-actions">
        <div className="popover-anchor" ref={anchorRef}>
          <button
            type="button"
            className="kernel-switch"
            onClick={() => setOpen((value) => !value)}
            disabled={running}
            aria-haspopup="listbox"
            aria-expanded={open}
            title={running ? '正在运行，停止后可切换内核' : '切换执行内核'}
          >
            <KernelGlyph harness={harness} size="sm" />
            <span className="ks-name">{harness?.name || '选择内核'}</span>
            {model ? <span className="ks-tag">{model}</span> : null}
            <ChevronDown size={14} className={`chevron ${open ? 'up' : ''}`} />
          </button>

          {open ? (
            <div className="kernel-popover" role="listbox" aria-label="选择执行内核">
              <div className="kp-head">
                <strong>切换执行内核</strong>
                <p>会话记录完整保留。切换后下一轮会把此前对话摘要交给新内核，不改动历史消息。</p>
              </div>
              <div className="kp-list">
                {harnesses.map((item) => {
                  const selected = item.id === harness?.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      className={`kernel-option ${selected ? 'selected' : ''}`}
                      disabled={!item.available}
                      onClick={() => selectHarness(item)}
                      title={!item.available ? item.reason || '不可用' : item.description}
                    >
                      <KernelGlyph harness={item} size="sm" />
                      <span className="ko-main">
                        <span className="ko-name-row">
                          <span className="ko-name">{item.name}</span>
                          <MaturityBadge maturity={item.maturity} />
                          {selected ? <Check size={14} className="ko-check" /> : null}
                        </span>
                        {item.available ? (
                          <span className="ko-sub">
                            {item.tagline}
                            {item.version ? ` · ${cleanVersion(item.version)}` : ''}
                          </span>
                        ) : (
                          <span className="ko-reason">{item.reason || '当前不可用'}</span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="kp-foot">
                <label className="model-label" htmlFor="kernel-model-input">
                  模型覆盖
                </label>
                <div className="model-row">
                  <input
                    id="kernel-model-input"
                    value={modelInput}
                    onChange={(event) => setModelInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        applyModel();
                      }
                    }}
                    placeholder="留空使用 CLI 默认模型"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <button type="button" className="btn-mini" disabled={!dirtyModel} onClick={applyModel}>
                    应用
                  </button>
                </div>
                <p className="model-hint">原样传给内核的模型参数；留空跟随 CLI 默认，切换内核时会自动清空。</p>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
