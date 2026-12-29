import {
  Fragment,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleDashed,
  Copy,
  ExternalLink,
  FileCode2,
  FileDiff,
  FileText,
  Folder,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Info,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRightClose,
  Plus,
  RefreshCw,
  RotateCw,
  Send,
  Square,
  SquareArrowOutUpRight,
  X,
} from 'lucide-react';
import { api } from '../api';
import { errorMessage } from '../format';
import type {
  ActiveRun,
  Artifact,
  ChangeSet,
  DirListing,
  FileKind,
  Harness,
  PanelTab,
  PanelTabKind,
  Project,
  ProjectFile,
  Session,
} from '../types';
import { Markdown } from './Markdown';
import { MessageList } from './MessageList';

/* ==========================================================================
   Helpers
   ========================================================================== */

function baseName(p: string): string {
  const parts = p.split('/');
  return parts[parts.length - 1] || p;
}

function dirName(p: string): string {
  const index = p.lastIndexOf('/');
  return index > 0 ? p.slice(0, index) : '';
}

function kindOfPath(p: string): Exclude<FileKind, 'dir'> {
  const lower = p.toLowerCase();
  if (/\.(md|mdx|markdown)$/.test(lower)) return 'markdown';
  if (/\.(png|jpe?g|gif|webp|bmp|ico|avif|svg)$/.test(lower)) return 'image';
  if (/\.(zip|gz|tar|7z|rar|exe|dll|so|dylib|bin|wasm|pdf|docx?|xlsx?|pptx?|mp3|wav|ogg|flac|mp4|mov|avi|mkv|webm|ttf|otf|woff2?|class|jar)$/.test(lower)) {
    return 'binary';
  }
  return 'text';
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(ms: number): string {
  if (!ms) return '';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit' });
}

function formatFullDate(ms: number): string {
  if (!ms) return '';
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { hour12: false });
}

/** Resolve a relative markdown image path against the markdown file's directory. */
function resolveRelativeFile(baseDir: string, raw: string): string | null {
  let value = raw.trim();
  if (!value) return null;
  try {
    value = decodeURIComponent(value);
  } catch {
    /* keep raw value */
  }
  const clean = value.split('#')[0].split('?')[0].replace(/\\/g, '/');
  const segments = [...(baseDir ? baseDir.split('/') : []), ...clean.replace(/^\/+/, '').split('/')];
  const stack: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') stack.pop();
    else stack.push(segment);
  }
  return stack.length ? stack.join('/') : null;
}

function normalizeUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  if (/^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(:|\/|$)/i.test(value)) return `http://${value}`;
  if (/^[\w-]+(\.[\w-]+)+/.test(value) && !/\s/.test(value)) return `https://${value}`;
  return `https://www.bing.com/search?q=${encodeURIComponent(value)}`;
}

function panelTabTitle(tab: PanelTab, sessions: Session[]): string {
  switch (tab.kind) {
    case 'new':
      return '新标签页';
    case 'browser': {
      if (!tab.target) return '浏览器';
      try {
        return new URL(tab.target).hostname || tab.target;
      } catch {
        return tab.target;
      }
    }
    case 'folder':
      return '文件夹';
    case 'changes':
      return '变更';
    case 'file':
      return baseName(tab.target || '文件');
    case 'scratch': {
      const session = tab.sessionId ? sessions.find((item) => item.id === tab.sessionId) : null;
      return session && session.title && session.title !== '新会话' ? session.title : '临时对话';
    }
    default:
      return '新标签页';
  }
}

/* ==========================================================================
   File type badge (MD teal / image blue / code gray), mirrors WorkBuddy icons
   ========================================================================== */

export function FileBadge({ kind, size = 18 }: { kind: FileKind; size?: number }) {
  if (kind === 'dir') {
    return <Folder size={size} className="rp-folder-ico" aria-hidden="true" />;
  }
  const iconSize = Math.round(size * 0.62);
  const content =
    kind === 'markdown' ? (
      'M↓'
    ) : kind === 'image' ? (
      <ImageIcon size={iconSize} strokeWidth={2.3} />
    ) : kind === 'binary' ? (
      <FileText size={iconSize} strokeWidth={2.1} />
    ) : (
      <FileCode2 size={iconSize} strokeWidth={2.1} />
    );
  return (
    <span
      className={`file-badge fb-${kind}`}
      style={{ width: size, height: size, fontSize: Math.max(7, Math.round(size * 0.42)) }}
      aria-hidden="true"
    >
      {content}
    </span>
  );
}

/* ==========================================================================
   Shared states
   ========================================================================== */

function LoadingState({ label }: { label: string }) {
  return (
    <div className="rp-state">
      <Loader2 size={16} className="spin" />
      <span>{label}</span>
    </div>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="rp-state rp-state-error" role="alert">
      <AlertTriangle size={18} />
      <div>
        <strong>读取失败</strong>
        <p>{message}</p>
        {onRetry ? (
          <button type="button" className="rp-inline-btn" onClick={onRetry}>
            <RefreshCw size={12} /> 重试
          </button>
        ) : null}
      </div>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  text,
}: {
  icon: typeof Folder;
  title: string;
  text: string;
}) {
  return (
    <div className="rp-empty">
      <div className="rp-empty-icon">
        <Icon size={22} strokeWidth={1.6} />
      </div>
      <strong>{title}</strong>
      <p>{text}</p>
    </div>
  );
}

/* ==========================================================================
   New tab page: quick actions + artifacts
   ========================================================================== */

type QuickActionKey = 'browser' | 'folder' | 'changes' | 'scratch';

const QUICK_ACTIONS: { key: QuickActionKey; label: string; icon: typeof Globe }[] = [
  { key: 'browser', label: '打开浏览器', icon: Globe },
  { key: 'folder', label: '查看文件夹', icon: Folder },
  { key: 'changes', label: '查看变更', icon: FileDiff },
  { key: 'scratch', label: '新建临时对话', icon: CircleDashed },
];

function NewTabView({
  project,
  session,
  activityKey,
  onQuickAction,
  onOpenFile,
}: {
  project: Project;
  session: Session | null;
  activityKey: string;
  onQuickAction: (key: QuickActionKey) => void;
  onOpenFile: (path: string) => void;
}) {
  const [artifacts, setArtifacts] = useState<Artifact[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getProjectArtifacts(project.id, session?.id)
      .then((res) => {
        if (cancelled) return;
        setArtifacts(res.artifacts);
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
  }, [project.id, project.updatedAt, session?.id, activityKey]);

  return (
    <div className="rp-newtab" role="tabpanel" aria-label="新标签页">
      <div className="rp-quick" role="group" aria-label="快捷操作">
        {QUICK_ACTIONS.map((action, index) => (
          <Fragment key={action.key}>
            {index > 0 ? <div className="rp-rule" aria-hidden="true" /> : null}
            <button
              type="button"
              className={`rp-quick-item ${action.key === 'scratch' ? 'is-dashed' : ''}`}
              onClick={() => onQuickAction(action.key)}
            >
              <action.icon size={19} strokeWidth={1.7} />
              <span>{action.label}</span>
            </button>
          </Fragment>
        ))}
      </div>

      <section className="rp-artifacts" aria-label="产物">
        <button
          type="button"
          className="rp-artifacts-head"
          onClick={() => setCollapsed((value) => !value)}
          aria-expanded={!collapsed}
        >
          <span>产物 ({artifacts.length})</span>
          <ChevronDown size={14} className={collapsed ? 'collapsed' : ''} />
        </button>

        {collapsed ? null : loading && artifacts.length === 0 ? (
          <div className="rp-hint">正在读取产物…</div>
        ) : error ? (
          <div className="rp-hint rp-hint-error">{error}</div>
        ) : artifacts.length === 0 ? (
          <div className="rp-hint">还没有产物。内核写入或修改的文件会显示在这里。</div>
        ) : (
          <ul className="rp-artifact-list">
            {artifacts.map((artifact) => (
              <li key={artifact.path}>
                <button
                  type="button"
                  className="rp-artifact"
                  onClick={() => onOpenFile(artifact.path)}
                  title={artifact.path}
                >
                  <FileBadge kind={artifact.kind} size={18} />
                  <span className="rp-artifact-name">{artifact.name}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

/* ==========================================================================
   Folder view
   ========================================================================== */

function FolderView({
  project,
  tab,
  sessionId,
  onUpdateTab,
  onOpenFile,
}: {
  project: Project;
  tab: PanelTab;
  /** Worktree tasks are rooted at their own checkout (docs §6.7). */
  sessionId: string;
  onUpdateTab: (patch: Partial<PanelTab>) => void;
  onOpenFile: (path: string) => void;
}) {
  const dir = tab.target || '';
  const [data, setData] = useState<DirListing | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getProjectTree(project.id, dir, sessionId)
      .then((res) => {
        if (!cancelled) setData(res);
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
  }, [project.id, dir, sessionId, tick]);

  const segments = dir ? dir.split('/') : [];
  const crumbs = [
    { label: project.name, path: '' },
    ...segments.map((segment, index) => ({ label: segment, path: segments.slice(0, index + 1).join('/') })),
  ];
  const ready = data && data.path === dir;

  return (
    <div className="rp-view">
      <div className="rp-subbar">
        <div className="rp-crumbs" aria-label="当前目录">
          {crumbs.map((crumb, index) => (
            <Fragment key={crumb.path || 'root'}>
              {index > 0 ? <span className="rp-crumb-sep">/</span> : null}
              <button
                type="button"
                className={`rp-crumb ${index === crumbs.length - 1 ? 'current' : ''}`}
                onClick={() => onUpdateTab({ target: crumb.path })}
                disabled={index === crumbs.length - 1}
              >
                {crumb.label}
              </button>
            </Fragment>
          ))}
        </div>
        <button
          type="button"
          className="rp-icon-btn"
          title="刷新文件夹"
          aria-label="刷新文件夹"
          onClick={() => setTick((value) => value + 1)}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
        </button>
      </div>

      <div className="rp-scroll">
        {error ? (
          <ErrorState message={error} onRetry={() => setTick((value) => value + 1)} />
        ) : !ready ? (
          <LoadingState label="正在读取目录…" />
        ) : data.entries.length === 0 && !dir ? (
          <EmptyState icon={FolderOpen} title="空文件夹" text="这个项目目录里还没有文件。" />
        ) : (
          <div className="rp-list">
            {dir ? (
              <button
                type="button"
                className="rp-row"
                onClick={() => onUpdateTab({ target: segments.slice(0, -1).join('/') })}
              >
                <FolderOpen size={17} className="rp-folder-ico" />
                <span className="rp-row-name">..</span>
                <span className="rp-row-meta">上一级</span>
              </button>
            ) : null}
            {data.entries.length === 0 ? (
              <div className="rp-hint rp-hint-pad">这个文件夹是空的。</div>
            ) : null}
            {data.entries.map((entry) =>
              entry.type === 'dir' ? (
                <button
                  key={entry.path}
                  type="button"
                  className="rp-row"
                  onClick={() => onUpdateTab({ target: entry.path })}
                  title={entry.path}
                >
                  <Folder size={17} className="rp-folder-ico" />
                  <span className="rp-row-name">{entry.name}</span>
                  <span className="rp-row-meta">{formatDate(entry.mtimeMs)}</span>
                </button>
              ) : (
                <button
                  key={entry.path}
                  type="button"
                  className="rp-row"
                  onClick={() => onOpenFile(entry.path)}
                  title={entry.path}
                >
                  <FileBadge kind={entry.kind} size={18} />
                  <span className="rp-row-name">{entry.name}</span>
                  <span className="rp-row-meta">{formatBytes(entry.size)}</span>
                </button>
              ),
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ==========================================================================
   Changes view (git status)
   ========================================================================== */

function ChangesView({
  project,
  sessionId,
  onOpenFile,
}: {
  project: Project;
  sessionId: string;
  onOpenFile: (path: string) => void;
}) {
  const [data, setData] = useState<ChangeSet | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .getProjectChanges(project.id, sessionId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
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
  }, [project.id, sessionId, tick]);

  return (
    <div className="rp-view">
      <div className="rp-subbar">
        <span className="rp-chg-branch">
          <FileDiff size={14} />
          <span>{data?.isRepo ? data.branch || 'HEAD' : '变更'}</span>
        </span>
        {data?.isRepo ? <span className="rp-chg-count">{data.files.length} 个文件</span> : null}
        <span className="rp-subbar-spacer" />
        <button
          type="button"
          className="rp-icon-btn"
          title="刷新变更"
          aria-label="刷新变更"
          onClick={() => setTick((value) => value + 1)}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
        </button>
      </div>

      <div className="rp-scroll">
        {loading && !data ? (
          <LoadingState label="正在读取 git 状态…" />
        ) : error ? (
          <ErrorState message={error} onRetry={() => setTick((value) => value + 1)} />
        ) : data && !data.isRepo ? (
          <EmptyState
            icon={FileDiff}
            title="不是 Git 仓库"
            text={data.error || '当前项目目录还没有初始化 git，因此无法查看变更。'}
          />
        ) : data && data.files.length === 0 ? (
          <EmptyState icon={Check} title="工作区干净" text="当前没有未提交的变更。" />
        ) : (
          <div className="rp-list">
            {data?.files.map((file) => (
              <button
                key={file.path}
                type="button"
                className="rp-row rp-chg-row"
                disabled={file.code === 'D'}
                onClick={() => onOpenFile(file.path)}
                title={file.code === 'D' ? `${file.path}（已删除）` : file.path}
              >
                <FileBadge kind={kindOfPath(file.path)} size={18} />
                <span className="rp-row-name">
                  {dirName(file.path) ? <span className="rp-dir-part">{dirName(file.path)}/</span> : null}
                  {baseName(file.path)}
                </span>
                <span className="rp-chg-stats">
                  {file.additions !== null ? <span className="add">+{file.additions}</span> : null}
                  {file.deletions !== null ? <span className="del">-{file.deletions}</span> : null}
                </span>
                <span className={`chg-badge chg-${file.code}`} title={file.label}>
                  {file.code}
                </span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/* ==========================================================================
   File preview view
   ========================================================================== */

function FileView({ project, tab, sessionId }: { project: Project; tab: PanelTab; sessionId: string }) {
  const filePath = tab.target || '';
  const [file, setFile] = useState<ProjectFile | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .readProjectFile(project.id, filePath, sessionId)
      .then((res) => {
        if (!cancelled) setFile(res.file);
      })
      .catch((err) => {
        if (!cancelled) {
          setFile(null);
          setError(errorMessage(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, filePath, sessionId, tick]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(filePath);
      setCopied(true);
    } catch {
      /* clipboard may be unavailable */
    }
  };

  const currentKind = file?.kind || kindOfPath(filePath);
  const baseDir = dirName(filePath);
  const resolveImage = (src: string): string => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(src) || src.startsWith('/api/')) return src;
    const resolved = resolveRelativeFile(baseDir, src);
    if (!resolved) return src;
    const version = file ? `&v=${file.mtimeMs}` : '';
    return `/api/projects/${encodeURIComponent(project.id)}/raw?path=${encodeURIComponent(resolved)}${version}`;
  };

  return (
    <div className="rp-view">
      <div className="rp-subbar">
        <FileBadge kind={currentKind} size={16} />
        <span className="rp-file-path" title={filePath}>
          {filePath}
        </span>
        {file ? <span className="rp-file-size">{formatBytes(file.size)}</span> : null}
        <button
          type="button"
          className="rp-icon-btn"
          title={copied ? '已复制路径' : '复制路径'}
          aria-label="复制路径"
          onClick={() => void copyPath()}
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
        <button
          type="button"
          className="rp-icon-btn"
          title="重新读取"
          aria-label="重新读取"
          onClick={() => setTick((value) => value + 1)}
        >
          <RefreshCw size={14} className={loading ? 'spin' : ''} />
        </button>
      </div>

      <div className="rp-file-body">
        {error ? (
          <ErrorState message={error} onRetry={() => setTick((value) => value + 1)} />
        ) : loading && !file ? (
          <LoadingState label="正在读取文件…" />
        ) : file ? (
          file.kind === 'markdown' ? (
            <div className="rp-file rp-markdown">
              <Markdown resolveImage={resolveImage}>{file.content || ''}</Markdown>
              {file.truncated ? <div className="rp-trunc">文件较大，仅显示前 1 MB 内容。</div> : null}
            </div>
          ) : file.kind === 'image' ? (
            <div className="rp-image-wrap">
              <img src={file.rawUrl} alt={file.name} />
              <div className="rp-image-meta">
                {formatBytes(file.size)} · {formatFullDate(file.mtimeMs)}
              </div>
            </div>
          ) : file.kind === 'text' ? (
            <div className="rp-file">
              <pre className="rp-file-pre">{file.content || ''}</pre>
              {file.truncated ? <div className="rp-trunc">文件较大，仅显示前 1 MB 内容。</div> : null}
            </div>
          ) : (
            <EmptyState
              icon={FileText}
              title="暂不支持预览"
              text={`${file.name} 是二进制文件（${formatBytes(file.size)}）。`}
            />
          )
        ) : null}
      </div>
    </div>
  );
}

/* ==========================================================================
   Browser view
   ========================================================================== */

function BrowserView({
  tab,
  onUpdateTab,
}: {
  tab: PanelTab;
  onUpdateTab: (patch: Partial<PanelTab>) => void;
}) {
  const target = tab.target || '';
  const [input, setInput] = useState(target);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    setInput(target);
  }, [target]);

  const go = (raw?: string) => {
    const next = normalizeUrl(raw ?? input);
    if (!next) return;
    if (next === target) setReloadTick((value) => value + 1);
    else onUpdateTab({ target: next });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    go();
  };

  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])/i.test(target);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:4826';
  const quickLinks = [
    { label: 'OpenBuddy 界面', url: origin },
    { label: 'GitHub', url: 'https://github.com' },
    { label: 'Bing', url: 'https://www.bing.com' },
  ];

  return (
    <div className="rp-view rp-browser">
      <form className="rp-subbar rp-browser-bar" onSubmit={submit}>
        <Globe size={14} className="rp-url-ico" />
        <input
          className="rp-url-input"
          value={input}
          onChange={(event) => setInput(event.target.value)}
          placeholder="输入网址或搜索内容，回车打开"
          spellCheck={false}
          aria-label="网址"
        />
        <button type="submit" className="rp-icon-btn" title="前往" aria-label="前往">
          <ArrowUpRight size={15} />
        </button>
        {target ? (
          <button
            type="button"
            className="rp-icon-btn"
            title="刷新页面"
            aria-label="刷新页面"
            onClick={() => setReloadTick((value) => value + 1)}
          >
            <RotateCw size={14} />
          </button>
        ) : null}
        {target ? (
          <a
            className="rp-icon-btn"
            href={target}
            target="_blank"
            rel="noreferrer noopener"
            title="在新窗口打开"
            aria-label="在新窗口打开"
          >
            <ExternalLink size={14} />
          </a>
        ) : null}
      </form>

      {target ? (
        <div className="rp-browser-frame">
          <iframe
            key={`${target}|${reloadTick}`}
            title="内置浏览器"
            src={target}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
            referrerPolicy="no-referrer"
          />
          {!isLocal ? (
            <div className="rp-browser-note">
              <Info size={13} /> 部分网站不允许被嵌入。如果页面空白，请点击右上角在新窗口打开。
            </div>
          ) : null}
        </div>
      ) : (
        <div className="rp-browser-home">
          <div className="rp-browser-orb">
            <Globe size={28} strokeWidth={1.6} />
          </div>
          <h3>内置浏览器</h3>
          <p>输入网址或搜索词，在当前标签页中打开网页。</p>
          <div className="rp-browser-quick">
            {quickLinks.map((item) => (
              <button key={item.url} type="button" onClick={() => go(item.url)}>
                {item.label}
              </button>
            ))}
          </div>
          <p className="rp-browser-tip">需要登录或禁止嵌入的站点，请使用“在新窗口打开”。</p>
        </div>
      )}
    </div>
  );
}

/* ==========================================================================
   Scratch conversation (temporary session, removed when the tab closes)
   ========================================================================== */

function ScratchView({
  project,
  tab,
  harness,
  harnesses,
  sessions,
  activeRuns,
  onUpdateTab,
  onToast,
}: {
  project: Project;
  tab: PanelTab;
  harness: Harness | null;
  harnesses: Harness[];
  sessions: Session[];
  activeRuns: Record<string, ActiveRun>;
  onUpdateTab: (patch: Partial<PanelTab>) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const session = tab.sessionId ? sessions.find((item) => item.id === tab.sessionId) || null : null;
  const sid = session?.id || tab.sessionId || null;
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messages = session?.messages || [];
  const running = Boolean(sid && activeRuns[sid]) || busy;
  const last = messages[messages.length - 1];
  const progressKey = `${messages.length}|${last?.id || ''}|${last?.content?.length || 0}|${last?.status || ''}|${
    (last?.toolCalls || []).length
  }`;

  useEffect(() => {
    const element = scrollRef.current;
    if (element) element.scrollTop = element.scrollHeight;
  }, [progressKey]);

  useEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${Math.min(140, Math.max(42, element.scrollHeight))}px`;
  }, [input]);

  const submit = async () => {
    const text = input.trim();
    if (!text || running) return;
    if (!harness || !harness.available) {
      onToast(`当前没有可用内核：${harness?.reason || '请先在主界面选择内核'}`, 'error');
      return;
    }
    setInput('');
    setBusy(true);
    try {
      let useSid = sid;
      if (!useSid || !session) {
        const created = await api.createSession({ projectId: project.id, harnessId: harness.id, temporary: true });
        useSid = created.session.id;
        onUpdateTab({ sessionId: useSid });
      }
      await api.sendMessage(useSid, text);
    } catch (error) {
      setInput(text);
      onToast(errorMessage(error), 'error');
    } finally {
      setBusy(false);
    }
  };

  const stop = async () => {
    if (!sid) return;
    try {
      await api.stopRun(sid);
    } catch (error) {
      const message = errorMessage(error);
      if (!/没有正在运行/.test(message)) onToast(message, 'error');
    }
  };

  return (
    <div className="rp-view rp-scratch">
      <div className="rp-scratch-note">
        <CircleDashed size={13} />
        <span>临时对话不会出现在左侧列表，关闭标签页后自动删除。</span>
        {harness ? <span className="rp-scratch-kernel">{harness.name}</span> : null}
      </div>

      <div className="rp-scratch-scroll" ref={scrollRef}>
        {messages.length === 0 ? (
          <div className="rp-scratch-empty">
            <div className="rp-scratch-mark">
              <CircleDashed size={26} strokeWidth={1.6} />
            </div>
            <h3>临时对话</h3>
            <p>
              用来快速问一个问题，或让 {harness?.name || '内核'} 在 <code>{project.name}</code>{' '}
              里做一次小尝试。记录不会写入左侧会话列表。
            </p>
          </div>
        ) : (
          <MessageList messages={messages} harnesses={harnesses} />
        )}
      </div>

      <div className="rp-scratch-composer">
        <textarea
          ref={textareaRef}
          value={input}
          rows={1}
          placeholder={running ? '正在执行，可点击右侧按钮停止…' : '输入临时对话内容，Enter 发送…'}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void submit();
            }
          }}
          aria-label="临时对话输入"
        />
        <div className="rp-scratch-actions">
          <span className="rp-scratch-hint">Enter 发送 · Shift+Enter 换行</span>
          {running ? (
            <button type="button" className="rp-send-btn stop" onClick={() => void stop()} title="停止" aria-label="停止">
              <Square size={11} fill="currentColor" />
            </button>
          ) : (
            <button
              type="button"
              className="rp-send-btn"
              onClick={() => void submit()}
              disabled={!input.trim()}
              title="发送"
              aria-label="发送"
            >
              <Send size={14} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/* ==========================================================================
   Right panel shell
   ========================================================================== */

interface RightPanelProps {
  project: Project;
  session: Session | null;
  harnesses: Harness[];
  sessions: Session[];
  activeRuns: Record<string, ActiveRun>;
  tabs: PanelTab[];
  activeTabId: string | null;
  maximized: boolean;
  width: number;
  onSelectTab: (id: string) => void;
  onAddTab: () => void;
  onCloseTab: (id: string) => void;
  onUpdateTab: (id: string, patch: Partial<PanelTab>) => void;
  onQuickAction: (key: QuickActionKey) => void;
  onOpenFile: (path: string) => void;
  onToggleMax: () => void;
  onClosePanel: () => void;
  onResizeStart: (event: ReactPointerEvent<HTMLDivElement>) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

function TabGlyph({ tab }: { tab: PanelTab }) {
  if (tab.kind === 'file') return <FileBadge kind={kindOfPath(tab.target || '')} size={14} />;
  if (tab.kind === 'browser') return <Globe size={14} strokeWidth={1.8} />;
  if (tab.kind === 'folder') return <Folder size={14} strokeWidth={1.8} />;
  if (tab.kind === 'changes') return <FileDiff size={14} strokeWidth={1.8} />;
  if (tab.kind === 'scratch') return <CircleDashed size={14} strokeWidth={1.8} />;
  return <SquareArrowOutUpRight size={14} strokeWidth={1.8} />;
}

export function RightPanel({
  project,
  session,
  harnesses,
  sessions,
  activeRuns,
  tabs,
  activeTabId,
  maximized,
  width,
  onSelectTab,
  onAddTab,
  onCloseTab,
  onUpdateTab,
  onQuickAction,
  onOpenFile,
  onToggleMax,
  onClosePanel,
  onResizeStart,
  onToast,
}: RightPanelProps) {
  const activeTab = tabs.find((tab) => tab.id === activeTabId) || tabs[0] || null;
  const activeRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeTabId]);

  const last = session?.messages[session.messages.length - 1];
  const artifactKey = session
    ? `${session.messages.length}|${last?.status || ''}|${(last?.toolCalls || [])
        .map((tool) => `${tool.name}:${tool.status}`)
        .join(',')}`
    : 'draft';
  const scratchHarness =
    harnesses.find((item) => item.id === session?.harnessId) || harnesses.find((item) => item.available) || null;
  const updateActive = (patch: Partial<PanelTab>) => {
    if (activeTab) onUpdateTab(activeTab.id, patch);
  };

  /**
   * Root session for the workspace views. A worktree task's files live in its own checkout, so the
   * panel asks the server for that root instead of the group's primary folder.
   */
  const sessionId = session?.id || '';

  let body = (
    <EmptyState icon={SquareArrowOutUpRight} title="没有打开的标签页" text="点击上方的 + 新建一个标签页。" />
  );
  if (activeTab) {
    switch (activeTab.kind) {
      case 'new':
        body = (
          <NewTabView
            project={project}
            session={session}
            activityKey={artifactKey}
            onQuickAction={onQuickAction}
            onOpenFile={onOpenFile}
          />
        );
        break;
      case 'folder':
        body = (
          <FolderView
            project={project}
            tab={activeTab}
            sessionId={sessionId}
            onUpdateTab={updateActive}
            onOpenFile={onOpenFile}
          />
        );
        break;
      case 'changes':
        body = <ChangesView project={project} sessionId={sessionId} onOpenFile={onOpenFile} />;
        break;
      case 'file':
        body = <FileView project={project} tab={activeTab} sessionId={sessionId} />;
        break;
      case 'browser':
        body = <BrowserView tab={activeTab} onUpdateTab={updateActive} />;
        break;
      case 'scratch':
        body = (
          <ScratchView
            project={project}
            tab={activeTab}
            harness={scratchHarness}
            harnesses={harnesses}
            sessions={sessions}
            activeRuns={activeRuns}
            onUpdateTab={updateActive}
            onToast={onToast}
          />
        );
        break;
      default:
        break;
    }
  }

  return (
    <aside
      className={`right-panel ${maximized ? 'is-max' : ''}`}
      style={{ '--rp-w': `${width}px` } as CSSProperties}
      aria-label="右侧工作台"
    >
      <div
        className="rp-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="调整右侧面板宽度"
        onPointerDown={onResizeStart}
      />

      <div className="rp-tabbar">
        <div className="rp-tabs" role="tablist" aria-label="右侧面板标签页">
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            const title = panelTabTitle(tab, sessions);
            return (
              <div
                key={tab.id}
                ref={active ? activeRef : undefined}
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                className={`rp-tab ${active ? 'active' : ''}`}
                title={title}
                onClick={() => onSelectTab(tab.id)}
                onAuxClick={(event) => {
                  if (event.button === 1) {
                    event.preventDefault();
                    onCloseTab(tab.id);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSelectTab(tab.id);
                  }
                }}
              >
                <span className="rp-tab-icon">
                  <TabGlyph tab={tab} />
                </span>
                <span className="rp-tab-title">{title}</span>
                <button
                  type="button"
                  className="rp-tab-close"
                  aria-label={`关闭 ${title}`}
                  title="关闭标签页"
                  onClick={(event) => {
                    event.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}
          <button type="button" className="rp-new-tab" onClick={onAddTab} title="新标签页" aria-label="新标签页">
            <Plus size={16} />
          </button>
        </div>
        <div className="rp-actions">
          <button
            type="button"
            className="rp-icon-btn"
            onClick={onToggleMax}
            title={maximized ? '还原分栏' : '最大化面板'}
            aria-label={maximized ? '还原分栏' : '最大化面板'}
          >
            {maximized ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
          </button>
          <button
            type="button"
            className="rp-icon-btn"
            onClick={onClosePanel}
            title="收起右侧面板 (Ctrl+Shift+B)"
            aria-label="收起右侧面板"
          >
            <PanelRightClose size={15} />
          </button>
        </div>
      </div>

      <div className="rp-body">{body}</div>
    </aside>
  );
}
