import { spawn as nodeSpawn } from 'node:child_process';
import spawn from 'cross-spawn';
import which from 'which';

/** Locate an executable on PATH. Returns an absolute path or null. */
export async function resolveCommand(command) {
  try {
    return await which(command, { nothrow: true });
  } catch {
    return null;
  }
}

function firstLine(text, max = 90) {
  const line = String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean);
  if (!line) return '';
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

/**
 * Decode captured output. Most CLIs speak UTF-8, but Windows shims (e.g. .cmd wrappers)
 * sometimes emit output in the system code page (GBK on Chinese Windows).
 */
function decodeBuffer(buffer) {
  const utf8 = buffer.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  for (const encoding of ['gb18030', 'gbk']) {
    try {
      const alt = new TextDecoder(encoding).decode(buffer);
      if (alt && !alt.includes('\uFFFD')) return alt;
    } catch {
      /* encoding not available in this runtime */
    }
  }
  return utf8.replace(/\uFFFD+/g, '');
}

/**
 * Run a command briefly and capture stdout/stderr. Never throws.
 */
export function runCapture(command, args = [], { timeoutMs = 6000, cwd, env, input } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const outChunks = [];
    const errChunks = [];
    let child;
    const snapshot = () => ({
      stdout: decodeBuffer(Buffer.concat(outChunks)).slice(-16000),
      stderr: decodeBuffer(Buffer.concat(errChunks)).slice(-16000),
    });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ ...snapshot(), ...result });
    };
    try {
      child = spawn(command, args, {
        cwd,
        env: env || process.env,
        windowsHide: true,
        stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ ok: false, code: null, stdout: '', stderr: '', error });
      return;
    }
    timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        /* ignore */
      }
      finish({ ok: false, code: null, timedOut: true, error: new Error('timeout') });
    }, timeoutMs);
    if (input !== undefined) {
      try {
        child.stdin.end(input);
      } catch {
        /* ignore */
      }
    }
    const push = (chunks, chunk) => {
      chunks.push(chunk);
      while (chunks.length > 400) chunks.shift();
    };
    child.stdout?.on('data', (d) => push(outChunks, d));
    child.stderr?.on('data', (d) => push(errChunks, d));
    child.on('error', (error) => finish({ ok: false, code: null, error }));
    child.on('close', (code) => finish({ ok: code === 0, code }));
  });
}

export function describeLaunchError(command, error) {
  const code = error?.code;
  if (code === 'ENOENT') return `未找到可执行命令 \`${command}\`，请确认已安装并在 PATH 中。`;
  if (code === 'EACCES' || code === 'EPERM') return `无法启动 \`${command}\`：系统拒绝访问（${code}）。请检查可执行文件权限或重新安装。`;
  return `无法启动 \`${command}\`：${error?.message || String(error)}`;
}

/**
 * Probe `<command> --version`. Returns {available, version, path, reason, detail}.
 */
export async function probeVersion(command, args = ['--version'], { timeoutMs = 6000 } = {}) {
  const resolved = await resolveCommand(command);
  if (!resolved) {
    return { available: false, version: null, path: null, reason: `未安装：PATH 中找不到 \`${command}\`` };
  }
  const res = await runCapture(resolved, args, { timeoutMs });
  if (res.timedOut) {
    return { available: false, version: null, path: resolved, reason: `检测超时：\`${command} ${args.join(' ')}\` 超过 ${Math.round(timeoutMs / 1000)} 秒未返回` };
  }
  if (res.error) {
    return { available: false, version: null, path: resolved, reason: describeLaunchError(command, res.error) };
  }
  const output = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.code !== 0) {
    const detail = firstLine(output);
    return {
      available: false,
      version: null,
      path: resolved,
      reason: `\`${command} ${args.join(' ')}\` 退出码 ${res.code}${detail ? `：${detail}` : ''}`,
    };
  }
  return { available: true, version: firstLine(output) || 'unknown', path: resolved, reason: null };
}

/** Spawn a CLI with pipes; caller wires stdout/stderr/close/error. */
export function spawnCli(command, args, { cwd, env } = {}) {
  return spawn(command, args, {
    cwd,
    env: { ...process.env, ...(env || {}) },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** Best-effort process-tree kill that also works for `.cmd` shims on Windows. */
export function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = nodeSpawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {
        try {
          child.kill();
        } catch {
          /* ignore */
        }
      });
      return;
    } catch {
      /* fall through */
    }
  }
  try {
    child.kill('SIGTERM');
    setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }, 1500).unref?.();
  } catch {
    /* ignore */
  }
}

/** Line-buffered reader for JSONL streams. */
export function createLineReader(onLine) {
  let buffer = '';
  return {
    push(chunk) {
      buffer += chunk;
      let idx;
      while ((idx = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, idx).replace(/\r$/, '');
        buffer = buffer.slice(idx + 1);
        if (line.trim()) onLine(line);
      }
    },
    flush() {
      const line = buffer.replace(/\r$/, '');
      buffer = '';
      if (line.trim()) onLine(line);
    },
  };
}

/** Normalize tool result content (string | array of text parts) to plain text. */
export function contentToText(content) {
  if (content === null || content === undefined) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        if (part && typeof part.content === 'string') return part.content;
        return '';
      })
      .filter(Boolean)
      .join('\n');
  }
  if (typeof content === 'object') {
    if (typeof content.text === 'string') return content.text;
    try {
      return JSON.stringify(content);
    } catch {
      return String(content);
    }
  }
  return String(content);
}

export function extractErrorMessage(value) {
  if (!value) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    if (typeof value.message === 'string' && value.message) return value.message;
    if (value.error) {
      const nested = extractErrorMessage(value.error);
      if (nested) return nested;
    }
    if (Array.isArray(value.errors)) {
      const joined = value.errors.map(extractErrorMessage).filter(Boolean).join('; ');
      if (joined) return joined;
    }
  }
  return '';
}

export function formatExitError(command, code, signal, stderr) {
  const tail = String(stderr || '').trim().split(/\r?\n/).slice(-12).join('\n');
  const status = signal ? `signal ${signal}` : `退出码 ${code}`;
  return `\`${command}\` 运行失败（${status}）${tail ? `：\n${tail}` : ''}`;
}
