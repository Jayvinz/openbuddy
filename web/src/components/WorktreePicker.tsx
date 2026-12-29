import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, GitBranch, Info, Loader2, RefreshCw, Search, X } from 'lucide-react';
import type { BranchEntry, BranchList } from '../types';
import { api } from '../api';
import { errorMessage } from '../format';
import {
  WORKTREE_SWITCH_HINT,
  displayBranchName,
  filterBranches,
  groupBranches,
} from '../worktree-rules';

/**
 * Branch picker + Worktree switch, shown from the composer's Worktree chip while a draft is open
 * (docs §6.4).
 *
 * Branches are loaded lazily on open and never fetched over the network unless the user presses
 * 「拉取更新」 — opening a picker should not block on a slow remote.
 */
export function WorktreePicker({
  cwd,
  enabled,
  baseBranch,
  currentBranch,
  blockReason,
  onToggle,
  onSelectBranch,
  onCountChange,
  onClose,
}: {
  cwd: string;
  enabled: boolean;
  baseBranch: string | null;
  currentBranch: string | null;
  /** Non-null disables the switch and is shown as an explanation. */
  blockReason: string | null;
  onToggle: (enabled: boolean) => void;
  onSelectBranch: (branch: string | null) => void;
  /** Refreshed on open so the 25-reminder / 50-ceiling see the current count. */
  onCountChange?: (count: number, limit: number) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [listing, setListing] = useState<BranchList | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetching, setFetching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .listBranches(cwd)
      .then((res) => {
        if (cancelled) return;
        setListing(res);
        setError(null);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [cwd]);

  // WorkBuddy's chip refreshes `countWorktrees` whenever this panel opens: the linked-worktree
  // count is independent of OpenBuddy state, so a stale value from draft-open would misreport the
  // 25 soft reminder and the 50 ceiling.
  useEffect(() => {
    if (!onCountChange) return;
    let cancelled = false;
    api
      .getWorktreeCount(cwd)
      .then((res) => {
        if (!cancelled && typeof res.count === 'number') onCountChange(res.count, res.limit);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [cwd, onCountChange]);

  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) onClose();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [onClose]);

  useEffect(() => {
    searchRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const filtered = useMemo(() => filterBranches(listing?.branches ?? [], query), [listing, query]);
  const { local, remote } = useMemo(() => groupBranches(filtered), [filtered]);
  const effectiveCurrent = listing?.currentBranch ?? currentBranch ?? null;
  const selected = baseBranch || effectiveCurrent;

  const pull = async () => {
    setFetching(true);
    try {
      const res = await api.fetchBranches(cwd);
      setListing(res);
      setError(null);
      setToast('分支列表已更新');
    } catch {
      setToast('拉取分支失败，请重试。');
    } finally {
      setFetching(false);
    }
  };

  const renderRow = (branch: BranchEntry) => {
    const name = displayBranchName(branch.name);
    const isSelected = Boolean(selected) && displayBranchName(selected || '') === name;
    return (
      <button
        key={`${branch.type}:${branch.name}`}
        type="button"
        className={`wt-branch-row ${isSelected ? 'is-selected' : ''}`}
        onClick={() => onSelectBranch(branch.name)}
        title={branch.occupied ? `${name}（已被某个 Worktree 使用，仍可作为基线）` : name}
      >
        <GitBranch size={13} className="wt-branch-icon" />
        <span className="wt-branch-name">{name}</span>
        {branch.current ? <span className="wt-branch-tag">当前</span> : null}
        {isSelected ? <Check size={13} className="wt-branch-check" /> : null}
      </button>
    );
  };

  return (
    <div className="wt-picker" role="dialog" aria-label="Worktree 分支选择" ref={boxRef}>
      <div className="wt-search">
        <Search size={13} />
        <input
          ref={searchRef}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜索分支…"
          spellCheck={false}
          autoComplete="off"
          aria-label="搜索分支"
        />
        <button type="button" className="wt-search-clear" onClick={onClose} aria-label="关闭">
          <X size={13} />
        </button>
      </div>

      <button type="button" className="wt-pull" onClick={() => void pull()} disabled={fetching}>
        <RefreshCw size={12} className={fetching ? 'spin' : ''} />
        <span>{fetching ? '正在拉取…' : '拉取更新'}</span>
      </button>

      <div className="wt-branch-scroll">
        {loading ? (
          <div className="wt-state">
            <Loader2 size={14} className="spin" />
            <span>正在读取分支…</span>
          </div>
        ) : error ? (
          <div className="wt-state is-error">{error}</div>
        ) : filtered.length === 0 ? (
          <div className="wt-state">未找到分支</div>
        ) : (
          <>
            {local.length > 0 ? (
              <div className="wt-group">
                <div className="wt-group-title">本地分支</div>
                {local.map(renderRow)}
              </div>
            ) : null}
            {remote.length > 0 ? (
              <div className="wt-group">
                <div className="wt-group-title">远程分支</div>
                {remote.map(renderRow)}
              </div>
            ) : null}
          </>
        )}
      </div>

      <div className="wt-switch-block">
        <div className="wt-switch-head">
          <span className="wt-switch-title">
            <GitBranch size={13} />
            本次使用 Worktree
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="本次使用 Worktree"
            className={`wt-switch ${enabled ? 'is-on' : ''}`}
            disabled={Boolean(blockReason)}
            onClick={() => onToggle(!enabled)}
            title={blockReason || WORKTREE_SWITCH_HINT}
          >
            <span className="wt-switch-knob" />
          </button>
        </div>
        <p className={`wt-switch-hint ${blockReason ? 'is-warn' : ''}`}>
          <Info size={12} />
          <span>{blockReason || WORKTREE_SWITCH_HINT}</span>
        </p>
      </div>

      {toast ? <div className="wt-toast">{toast}</div> : null}
    </div>
  );
}
