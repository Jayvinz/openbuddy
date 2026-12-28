import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HttpError } from './util.js';
import { runCapture } from './harnesses/common.js';

/** Directories that would bury the panel in noise; never listed in the folder view. */
const HIDDEN_ENTRIES = new Set(['node_modules', '.git']);

const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
};

const MARKDOWN_EXT = new Set(['.md', '.mdx', '.markdown']);

const BINARY_EXT = new Set([
  '.zip', '.gz', '.tar', '.7z', '.rar', '.exe', '.dll', '.so', '.dylib', '.bin', '.wasm',
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.mp3', '.wav', '.ogg', '.flac',
  '.mp4', '.mov', '.avi', '.mkv', '.webm', '.ttf', '.otf', '.woff', '.woff2', '.ico', '.class', '.jar',
]);

const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_ENTRIES = 600;
const MAX_ARTIFACTS = 60;

function toPosix(p) {
  return p.split(path.sep).join('/');
}

function kindForName(name) {
  const ext = path.extname(name).toLowerCase();
  if (MARKDOWN_EXT.has(ext)) return 'markdown';
  if (IMAGE_MIME[ext]) return 'image';
  if (BINARY_EXT.has(ext)) return 'binary';
  return 'text';
}

/** Convert a client-supplied relative path into an absolute path constrained to root. */
export function resolveInside(root, rawPath = '') {
  const rootAbs = path.resolve(root);
  let clean = String(rawPath ?? '').replace(/\\/g, '/').trim();
  if (clean.includes('\0')) throw new HttpError(400, '路径包含非法字符');
  while (clean.startsWith('./')) clean = clean.slice(2);
  clean = clean.replace(/^\/+/, '');
  if (!clean) return { abs: rootAbs, rel: '' };
  if (path.isAbsolute(clean) || /^[a-zA-Z]:/.test(clean)) {
    throw new HttpError(400, '只允许访问项目内的相对路径');
  }
  const abs = path.resolve(rootAbs, clean);
  const relToRoot = path.relative(rootAbs, abs);
  if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) {
    throw new HttpError(400, '路径超出项目目录');
  }
  return { abs, rel: toPosix(relToRoot) };
}

/** Resolve a path and make sure symlinks cannot escape the project root. */
function realInside(rootAbs, abs) {
  let realRoot;
  let real;
  try {
    realRoot = fs.realpathSync.native(rootAbs);
    real = fs.realpathSync.native(abs);
  } catch {
    throw new HttpError(404, '文件或目录不存在');
  }
  const rel = path.relative(realRoot, real);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new HttpError(400, '路径超出项目目录');
  return real;
}

function entryInfo(rootAbs, abs, rel, dirent) {
  const name = dirent.name;
  const full = path.join(abs, name);
  let stat = null;
  try {
    stat = dirent.isSymbolicLink() ? fs.statSync(full) : null;
  } catch {
    stat = null;
  }
  if (!stat) {
    try {
      stat = fs.lstatSync(full);
    } catch {
      stat = null;
    }
  }
  const isDir = dirent.isDirectory();
  const relPath = rel ? `${rel}/${name}` : name;
  return {
    name,
    path: relPath,
    type: isDir ? 'dir' : 'file',
    kind: isDir ? 'dir' : kindForName(name),
    size: stat ? stat.size : 0,
    mtimeMs: stat ? Math.round(stat.mtimeMs) : 0,
  };
}

/** One directory level, folders first, hidden/noisy folders filtered out. */
export function listDirectory(root, rawPath = '') {
  const { abs, rel } = resolveInside(root, rawPath);
  const real = realInside(root, abs);
  let stat;
  try {
    stat = fs.statSync(real);
  } catch {
    throw new HttpError(404, '目录不存在');
  }
  if (!stat.isDirectory()) throw new HttpError(400, '目标路径不是文件夹');
  let dirents;
  try {
    dirents = fs.readdirSync(real, { withFileTypes: true });
  } catch (error) {
    throw new HttpError(403, `无法读取目录：${error.message}`);
  }
  const entries = dirents
    .filter((d) => !HIDDEN_ENTRIES.has(d.name))
    .map((d) => entryInfo(root, real, rel, d))
    .filter((entry) => entry.type === 'dir' || entry.kind !== 'dir')
    .sort((a, b) => {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' });
    })
    .slice(0, MAX_ENTRIES);
  return { path: rel, entries };
}

/** Stat + security checks for a single project file. */
export function statProjectFile(root, rawPath) {
  if (!String(rawPath ?? '').trim()) throw new HttpError(400, '缺少文件路径');
  const { abs, rel } = resolveInside(root, rawPath);
  const real = realInside(root, abs);
  let stat;
  try {
    stat = fs.statSync(real);
  } catch {
    throw new HttpError(404, '文件不存在');
  }
  if (!stat.isFile()) throw new HttpError(400, '目标路径不是文件');
  const ext = path.extname(real).toLowerCase();
  return {
    abs: real,
    rel,
    stat,
    ext,
    mime: IMAGE_MIME[ext] || 'application/octet-stream',
    isImage: Boolean(IMAGE_MIME[ext]),
  };
}

function looksBinary(buffer) {
  const len = Math.min(buffer.length, 4096);
  for (let i = 0; i < len; i += 1) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

/** Read a file for the preview tab. Images are served through /raw instead of inlined. */
export function readProjectFile(root, rawPath) {
  const info = statProjectFile(root, rawPath);
  const { abs, rel, stat, ext, isImage } = info;
  const base = {
    path: rel,
    name: path.basename(rel),
    size: stat.size,
    mtimeMs: Math.round(stat.mtimeMs),
  };
  if (isImage) {
    return { ...base, kind: 'image', mime: info.mime, content: null, truncated: false };
  }
  if (BINARY_EXT.has(ext)) {
    return { ...base, kind: 'binary', content: null, truncated: false };
  }
  const truncated = stat.size > MAX_TEXT_BYTES;
  let buffer;
  try {
    const fd = fs.openSync(abs, 'r');
    try {
      buffer = Buffer.alloc(Math.min(stat.size, MAX_TEXT_BYTES));
      fs.readSync(fd, buffer, 0, buffer.length, 0);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    throw new HttpError(403, `无法读取文件：${error.message}`);
  }
  if (!truncated && looksBinary(buffer)) {
    return { ...base, kind: 'binary', content: null, truncated: false };
  }
  const kind = MARKDOWN_EXT.has(ext) ? 'markdown' : 'text';
  return { ...base, kind, content: buffer.toString('utf8'), truncated };
}

const STATUS_LABEL = {
  M: '修改',
  A: '新增',
  D: '删除',
  R: '重命名',
  C: '复制',
  U: '未跟踪',
  T: '类型变更',
};

function parseNumstat(stdout) {
  const map = new Map();
  for (const line of String(stdout || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [add, del, ...rest] = line.split('\t');
    const file = rest.join('\t');
    if (!file) continue;
    const additions = add === '-' ? null : Number(add);
    const deletions = del === '-' ? null : Number(del);
    map.set(file.replace(/\\/g, '/'), {
      additions: Number.isFinite(additions) ? additions : null,
      deletions: Number.isFinite(deletions) ? deletions : null,
    });
  }
  return map;
}

/** `git status` + diff numstat for the changes tab. Never throws for non-git folders. */
export async function gitChanges(root) {
  const base = { isRepo: false, branch: null, files: [], error: null };
  let inside;
  try {
    inside = await runCapture('git', ['-C', root, 'rev-parse', '--is-inside-work-tree'], { timeoutMs: 8000 });
  } catch (error) {
    return { ...base, error: `无法执行 git：${error.message}` };
  }
  if (!inside.ok || inside.stdout.trim() !== 'true') {
    const detail = String(inside.stderr || '').trim();
    return {
      ...base,
      error: inside.error ? '未找到 git 命令' : detail && !/not a git repository/i.test(detail) ? detail.split(/\r?\n/)[0] : null,
    };
  }

  const [branchRes, statusRes, numstatRes] = await Promise.all([
    runCapture('git', ['-C', root, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeoutMs: 6000 }),
    runCapture('git', ['-C', root, '-c', 'core.quotepath=false', 'status', '--porcelain=v1', '-uall'], { timeoutMs: 8000 }),
    runCapture('git', ['-C', root, '-c', 'core.quotepath=false', 'diff', '--numstat', 'HEAD'], { timeoutMs: 8000 }),
  ]);
  if (!statusRes.ok) {
    return { ...base, isRepo: true, error: '读取 git 状态失败' };
  }
  const branch = branchRes.ok ? branchRes.stdout.trim() || null : null;
  const stats = numstatRes.ok ? parseNumstat(numstatRes.stdout) : new Map();

  const files = [];
  for (const line of statusRes.stdout.split(/\r?\n/)) {
    if (line.length < 4) continue;
    const xy = line.slice(0, 2);
    let filePath = line.slice(3).trim();
    if (!filePath) continue;
    let oldPath = null;
    if (xy.includes('R') || xy.includes('C')) {
      const parts = filePath.split(' -> ');
      if (parts.length === 2) {
        oldPath = parts[0];
        filePath = parts[1];
      }
    }
    filePath = filePath.replace(/\\/g, '/');
    const untracked = xy === '??';
    const rawCode = untracked ? 'U' : (xy[0] !== ' ' ? xy[0] : xy[1]);
    const code = STATUS_LABEL[rawCode] ? rawCode : 'M';
    const stat = stats.get(filePath);
    files.push({
      path: filePath,
      oldPath,
      code,
      raw: xy.trim(),
      label: STATUS_LABEL[code],
      additions: stat ? stat.additions : null,
      deletions: stat ? stat.deletions : null,
    });
  }
  return { isRepo: true, branch, files, error: null };
}

const PATH_ARG_KEYS = [
  'file_path',
  'filePath',
  'filepath',
  'path',
  'filename',
  'file_name',
  'target_file',
  'notebook_path',
  'absolute_path',
  'target',
  'file',
];

function resolveToolPath(rootAbs, raw) {
  if (typeof raw !== 'string') return null;
  let value = raw.trim();
  if (!value || value.length > 600 || /[\r\n\0]/.test(value)) return null;
  if (value.startsWith('file://')) {
    try {
      value = fileURLToPath(value);
    } catch {
      return null;
    }
  }
  const abs = path.isAbsolute(value) ? path.resolve(value) : path.resolve(rootAbs, value);
  const rel = path.relative(rootAbs, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return { abs, rel: toPosix(rel) };
}

/**
 * Artifacts shown in the right panel: files touched by the session's tool calls plus
 * uncommitted files in the project. Only existing files are returned.
 */
export async function collectArtifacts(root, session = null) {
  const rootAbs = path.resolve(root);
  const seen = new Set();
  const order = [];

  const addAbs = (abs, rel) => {
    if (!rel) return;
    const key = process.platform === 'win32' ? rel.toLowerCase() : rel;
    if (seen.has(key)) return;
    try {
      const real = fs.realpathSync.native(abs);
      const realRoot = fs.realpathSync.native(rootAbs);
      const relReal = path.relative(realRoot, real);
      if (relReal.startsWith('..') || path.isAbsolute(relReal)) return;
      const stat = fs.statSync(real);
      if (!stat.isFile()) return;
      seen.add(key);
      order.push({
        path: rel,
        name: path.basename(rel),
        kind: kindForName(rel),
        size: stat.size,
        mtimeMs: Math.round(stat.mtimeMs),
      });
    } catch {
      /* file vanished or unreadable */
    }
  };

  // 1) Files referenced by tool calls, most recently touched first.
  if (session && Array.isArray(session.messages)) {
    for (let m = session.messages.length - 1; m >= 0; m -= 1) {
      const message = session.messages[m];
      if (message.role !== 'assistant' || !Array.isArray(message.toolCalls)) continue;
      for (let t = message.toolCalls.length - 1; t >= 0; t -= 1) {
        const args = message.toolCalls[t]?.args;
        if (!args || typeof args !== 'object') continue;
        for (const key of PATH_ARG_KEYS) {
          if (typeof args[key] !== 'string') continue;
          const hit = resolveToolPath(rootAbs, args[key]);
          if (hit) addAbs(hit.abs, hit.rel);
        }
      }
    }
  }

  // 2) Uncommitted workspace files as a fallback / supplement.
  try {
    const changes = await gitChanges(rootAbs);
    if (changes.isRepo) {
      const existing = [];
      for (const file of changes.files) {
        if (file.code === 'D') continue;
        const hit = resolveToolPath(rootAbs, file.path);
        if (!hit) continue;
        try {
          const stat = fs.statSync(hit.abs);
          if (stat.isFile()) existing.push({ ...hit, mtimeMs: stat.mtimeMs });
        } catch {
          /* ignore */
        }
      }
      existing.sort((a, b) => b.mtimeMs - a.mtimeMs);
      for (const item of existing) addAbs(item.abs, item.rel);
    }
  } catch {
    /* git is optional */
  }

  return order.slice(0, MAX_ARTIFACTS);
}
