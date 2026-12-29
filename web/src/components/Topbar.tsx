import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Folder, Lock, Menu, PanelRight } from 'lucide-react';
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
  panelOpen: boolean;
  onTogglePanel: () => void;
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
  panelOpen,
  onTogglePanel,
  onOpenSidebar,
  onConfigure,
}: TopbarProps) {
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);

  /**
   * The kernel is chosen when the session is created and is frozen from then on (docs §2.3).
   * Only a draft — a conversation that has not been persisted yet — can still pick one, which is
   * why this is keyed on `isDraft` rather than on whether a kernel is already resolved: a draft
   * always has one preselected, and that preselection is exactly what stays editable.
   */
  const locked = !isDraft;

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

  const selectHarness = (next: Harness) => {
    if (!next.available) return;
    if (next.id === harness?.id) {
      setOpen(false);
      return;
    }
    setOpen(false);
    onConfigure({ harnessId: next.id });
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
        {locked ? (
          // Read-only: the kernel is bound at creation, so it is displayed as plain text with a
          // lock affordance instead of a dropdown that would only ever refuse the change.
          <span
            className="kernel-switch kernel-locked"
            title={`执行内核在建立会话时选定，本会话内不可更改${
              harness ? `（当前：${harness.name}）` : ''
            }。如需更换内核，请新建会话。`}
          >
            <KernelGlyph harness={harness} size="sm" />
            <span className="ks-name">{harness?.name || '内核不可用'}</span>
            <Lock size={12} className="ks-lock" aria-hidden="true" />
          </span>
        ) : (
          <div className="popover-anchor" ref={anchorRef}>
            <button
              type="button"
              className="kernel-switch"
              onClick={() => setOpen((value) => !value)}
              disabled={running}
              aria-haspopup="listbox"
              aria-expanded={open}
              title={running ? '正在运行，停止后可选择内核' : '选择执行内核（建立会话后不可更改）'}
            >
              <KernelGlyph harness={harness} size="sm" />
              <span className="ks-name">{harness?.name || '选择内核'}</span>
              <ChevronDown size={14} className={`chevron ${open ? 'up' : ''}`} />
            </button>

            {open ? (
              <div className="kernel-popover" role="listbox" aria-label="选择执行内核">
                <div className="kp-head">
                  <strong>选择执行内核</strong>
                  <p>
                    发送第一条消息即建立会话，内核随之绑定，<strong>本会话内不可再更改</strong>。
                    如需换内核，请新建会话。
                  </p>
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
                  <p className="kp-foot-note">模型可在建立会话后随时切换；内核不行。</p>
                </div>
              </div>
            ) : null}
          </div>
        )}

        <div className="panel-toggle-wrap">
          <button
            type="button"
            className={`icon-btn panel-toggle ${panelOpen ? 'active' : ''}`}
            onClick={onTogglePanel}
            aria-label={panelOpen ? '收起右侧面板' : '打开右侧面板'}
            aria-pressed={panelOpen}
          >
            <PanelRight size={19} strokeWidth={1.7} />
          </button>
          <span className="panel-tip" role="tooltip">
            {panelOpen ? '收起右侧面板' : '打开右侧面板'} <kbd>Ctrl+Shift+B</kbd>
          </span>
        </div>
      </div>
    </header>
  );
}
