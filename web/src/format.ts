const PROJECT_COLORS = ['#0f7a5a', '#b45309', '#4f46e5', '#be3455', '#0e7490', '#7c3aed', '#a16207', '#15803d'];

export function projectColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

export function formatTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function relativeTime(iso?: string | null): string {
  if (!iso) return '';
  const date = new Date(iso).getTime();
  if (Number.isNaN(date)) return '';
  const diff = Date.now() - date;
  if (diff < 60_000) return '刚刚';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  return new Date(date).toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

export function formatDuration(ms?: number | null): string {
  if (ms === null || ms === undefined) return '';
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const minutes = Math.floor(ms / 60_000);
  const seconds = Math.round((ms % 60_000) / 1000);
  return `${minutes}m ${seconds}s`;
}

export function formatTokens(tokens?: number | null): string {
  if (!tokens) return '';
  return `${new Intl.NumberFormat('en-US').format(Math.round(tokens))} tokens`;
}

export function formatCost(usd?: number | null): string {
  if (!usd || usd <= 0) return '';
  if (usd < 0.0001) return '<$0.0001';
  if (usd < 1) return `$${usd.toFixed(4)}`;
  return `$${usd.toFixed(2)}`;
}

export function cleanVersion(version?: string | null): string {
  if (!version) return '';
  const match = String(version).match(/(\d+\.\d+(?:\.\d+)?(?:[-+][\w.]+)?)/);
  return match ? match[1] : String(version).slice(0, 24);
}

export function errorMessage(error: unknown): string {
  if (error && typeof error === 'object' && 'message' in error) return String((error as { message: unknown }).message);
  return String(error ?? '未知错误');
}

export function formatArgsPreview(args: Record<string, unknown>): string {
  try {
    return JSON.stringify(args ?? {}, null, 2);
  } catch {
    return String(args);
  }
}

export function toolSummary(toolName: string, args: Record<string, unknown>): string {
  const a = args || {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const command = str(a.command) || str(a.cmd);
  if (command) return command.replace(/\s+/g, ' ').trim();
  const filePath = str(a.file_path) || str(a.path) || str(a.filePath);
  if (filePath) {
    const pattern = str(a.pattern);
    return pattern ? `${filePath} · ${pattern}` : filePath;
  }
  const query = str(a.query) || str(a.url) || str(a.pattern);
  if (query) return query;
  if (Array.isArray(a.changes)) return `${a.changes.length} 个文件变更`;
  try {
    const json = JSON.stringify(a);
    if (json === '{}') return '无参数';
    return json.length > 110 ? `${json.slice(0, 110)}…` : json;
  } catch {
    return toolName;
  }
}
