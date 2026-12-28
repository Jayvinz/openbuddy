import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  contentToText,
  createLineReader,
  describeLaunchError,
  extractErrorMessage,
  formatExitError,
  killTree,
  resolveCommand,
  runCapture,
  spawnCli,
} from './common.js';
import { capText, normalizeUsage } from '../util.js';

function blocksOf(message) {
  return Array.isArray(message?.content) ? message.content : [];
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
 * Extra places where a runnable Claude Code native binary may live when the `claude`
 * shim on PATH is missing or blocked by endpoint security. Newest first.
 */
function discoverFallbackBinaries() {
  const found = [];
  const add = (p) => {
    if (p && !found.includes(p)) found.push(p);
  };
  if (process.platform !== 'win32') return found;
  try {
    const dir = path.join(os.homedir(), '.claude', 'downloads');
    const entries = fs
      .readdirSync(dir)
      .filter((name) => /^claude.*\.exe$/i.test(name))
      .map((name) => {
        const full = path.join(dir, name);
        let mtime = 0;
        try {
          mtime = fs.statSync(full).mtimeMs;
        } catch {
          /* ignore */
        }
        return { full, mtime };
      })
      .sort((a, b) => b.mtime - a.mtime);
    for (const entry of entries) add(entry.full);
  } catch {
    /* directory absent: nothing to discover */
  }
  const appData = process.env.APPDATA;
  if (appData) {
    add(
      path.join(
        appData,
        'npm',
        'node_modules',
        '@anthropic-ai',
        'claude-code',
        'node_modules',
        '@anthropic-ai',
        `claude-code-win32-${process.arch}`,
        'claude.exe',
      ),
    );
  }
  return found;
}

async function checkClaudeBinary(target) {
  const res = await runCapture(target, ['--version'], { timeoutMs: 15000 });
  if (res.error) return { ok: false, error: res.error };
  if (res.timedOut) return { ok: false, timedOut: true };
  const output = `${res.stdout || ''}\n${res.stderr || ''}`.trim();
  if (res.code !== 0) return { ok: false, code: res.code, detail: firstLine(output) };
  return { ok: true, version: firstLine(output) || 'unknown' };
}

let cachedBinary = null;

/**
 * Pick a Claude Code executable that can actually start on this machine:
 * `OPENBUDDY_CLAUDE_BIN` override → `claude` on PATH → auto-discovered native binaries.
 */
async function resolveClaudeBinary() {
  if (cachedBinary) {
    // The cached executable can disappear (uninstall / upgrade / cleanup); never trust it blindly.
    if (fs.existsSync(cachedBinary.bin)) return cachedBinary;
    cachedBinary = null;
  }
  const attempts = [];
  const override = (process.env.OPENBUDDY_CLAUDE_BIN || '').trim();
  const entries = [];
  if (override) entries.push({ bin: override, kind: 'override' });
  entries.push({ bin: 'claude', kind: 'path' });
  for (const fallback of discoverFallbackBinaries()) entries.push({ bin: fallback, kind: 'fallback' });

  for (const entry of entries) {
    let target = entry.bin;
    if (entry.kind === 'path') {
      target = await resolveCommand('claude');
      if (!target) {
        attempts.push({ ...entry, missing: true });
        continue;
      }
    } else if (!fs.existsSync(target)) {
      continue;
    }
    const res = await checkClaudeBinary(target);
    if (res.ok) {
      cachedBinary = { ok: true, bin: target, kind: entry.kind, version: res.version, attempts };
      return cachedBinary;
    }
    attempts.push({ ...entry, target, res });
  }
  return { ok: false, bin: null, kind: null, version: null, attempts };
}

function failureReason(attempts) {
  const primary = attempts.find((a) => a.kind === 'path') || attempts[0];
  if (!primary) return '未安装：找不到可用的 Claude Code 可执行文件';
  if (primary.missing) return '未安装：PATH 中找不到 `claude`';
  const res = primary.res || {};
  let base;
  if (res.timedOut) {
    base = '检测超时：`claude --version` 超过 15 秒未返回';
  } else if (res.error) {
    base = describeLaunchError('claude', res.error);
  } else {
    base = `\`claude --version\` 退出码 ${res.code}${res.detail ? `：${res.detail}` : ''}`;
  }
  const tried = attempts.length > 1 ? `（已尝试 ${attempts.length} 个候选可执行文件，均无法启动）` : '';
  if (res.error && /EPERM|EACCES/.test(res.error.code || '')) {
    return `${base}${tried}请检查安全软件/系统策略是否拦截了 claude 可执行文件，或重新安装 Claude Code；也可以用 OPENBUDDY_CLAUDE_BIN 指定可执行文件路径。`;
  }
  return `${base}${tried}`;
}

/**
 * Incremental parser for `claude -p --output-format stream-json --verbose --include-partial-messages`.
 */
export function createClaudeParser({ emit, setHandle }) {
  let sawTextDelta = false;
  let sawThinkingDelta = false;
  const fallbackText = [];
  const fallbackThinking = [];
  const toolsStarted = new Set();
  const rawToolEnds = new Map();
  let usage = null;
  let model = null;
  let resultError = null;
  let resultText = '';
  let durationMs = null;
  let metaEmitted = false;

  function handleEvent(evt) {
    if (!evt || typeof evt !== 'object') return;
    switch (evt.type) {
      case 'system': {
        if (evt.subtype === 'init') {
          if (evt.session_id) setHandle(evt.session_id);
          if (evt.model) model = evt.model;
        }
        break;
      }
      case 'stream_event': {
        const e = evt.event;
        if (!e || typeof e !== 'object') break;
        if (e.type === 'message_start' && e.message?.model) model = e.message.model;
        if (e.type === 'content_block_delta' && e.delta) {
          if (e.delta.type === 'text_delta' && e.delta.text) {
            sawTextDelta = true;
            emit.text(e.delta.text);
          } else if (e.delta.type === 'thinking_delta' && e.delta.thinking) {
            sawThinkingDelta = true;
            emit.thinking(e.delta.thinking);
          }
        }
        break;
      }
      case 'assistant': {
        const m = evt.message || {};
        if (m.model) model = m.model;
        for (const block of blocksOf(m)) {
          if (!block) continue;
          if (block.type === 'text' && typeof block.text === 'string' && block.text) {
            if (!sawTextDelta) fallbackText.push(block.text);
          } else if (block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking) {
            if (!sawThinkingDelta) fallbackThinking.push(block.thinking);
          } else if (block.type === 'tool_use' && block.id) {
            if (!toolsStarted.has(block.id)) {
              toolsStarted.add(block.id);
              emit.toolStart({ id: block.id, name: block.name || 'tool', args: block.input ?? {} });
              const pending = rawToolEnds.get(block.id);
              if (pending) emit.toolEnd(pending);
            }
          }
        }
        break;
      }
      case 'user': {
        for (const block of blocksOf(evt.message)) {
          if (block && block.type === 'tool_result' && block.tool_use_id) {
            const payload = {
              id: block.tool_use_id,
              output: contentToText(block.content),
              isError: Boolean(block.is_error),
            };
            if (!toolsStarted.has(block.tool_use_id)) {
              rawToolEnds.set(block.tool_use_id, payload);
            } else {
              emit.toolEnd(payload);
            }
          }
        }
        break;
      }
      case 'result': {
        if (evt.session_id) setHandle(evt.session_id);
        if (evt.model && typeof evt.model === 'string') model = evt.model;
        if (typeof evt.duration_ms === 'number') durationMs = evt.duration_ms;
        if (typeof evt.result === 'string') resultText = evt.result;
        const u = evt.usage;
        if (u && typeof u === 'object') {
          const input = Number(u.input_tokens) || 0;
          const output = Number(u.output_tokens) || 0;
          const cacheRead = Number(u.cache_read_input_tokens) || 0;
          const cacheWrite = Number(u.cache_creation_input_tokens) || 0;
          usage = normalizeUsage({
            inputTokens: input + cacheRead + cacheWrite,
            outputTokens: output,
            cacheReadTokens: cacheRead,
            cacheWriteTokens: cacheWrite,
            totalTokens: input + output + cacheRead + cacheWrite,
            costUsd: Number(evt.total_cost_usd) || 0,
          });
        }
        const failed = evt.is_error === true || (typeof evt.subtype === 'string' && evt.subtype !== 'success');
        if (failed) {
          const detail =
            extractErrorMessage(evt) ||
            extractErrorMessage(evt.errors) ||
            (typeof evt.result === 'string' && evt.result.trim()) ||
            `Claude Code 运行结束但返回错误（${evt.subtype || 'unknown'}）`;
          resultError = detail;
        }
        break;
      }
      default:
        break;
    }
  }

  function finish() {
    if (!sawTextDelta) {
      const text = fallbackText.join('') || resultText;
      if (text) {
        sawTextDelta = true;
        emit.text(text);
      }
    }
    if (!sawThinkingDelta && fallbackThinking.length) {
      emit.thinking(fallbackThinking.join('\n'));
    }
    if (!metaEmitted && (usage || model)) {
      metaEmitted = true;
      emit.meta({ model, usage });
    }
    return { fatalError: resultError, usage, model, durationMs };
  }

  return { handleEvent, finish };
}

export const claudeHarness = {
  id: 'claude',
  name: 'Claude Code',
  command: 'claude',
  tagline: 'stream-json · Claude 工具链',
  description: 'Anthropic Claude Code CLI，通过 stream-json 流式接入，保留原生会话并支持断点续聊。',
  maturity: 'beta',
  accent: '#c2663d',
  builtin: false,
  capabilities: { streaming: true, tools: true, resume: true, thinking: true },

  createHandle() {
    return crypto.randomUUID();
  },

  async probe() {
    const resolved = await resolveClaudeBinary();
    if (resolved.ok) {
      return { available: true, version: resolved.version, path: resolved.bin, reason: null };
    }
    return {
      available: false,
      version: null,
      path: resolved.attempts.find((a) => a.target)?.target ?? null,
      reason: failureReason(resolved.attempts),
    };
  },

  async run(turn) {
    const resolved = await resolveClaudeBinary();
    if (!resolved.ok) throw new Error(failureReason(resolved.attempts));
    const { prompt, cwd, model, signal, setHandle } = turn;
    const handle = turn.handle || claudeHarness.createHandle();

    let producedOutput = false;
    const emit = new Proxy(turn.emit, {
      get(target, prop, receiver) {
        const value = Reflect.get(target, prop, receiver);
        if (typeof value !== 'function') return value;
        if (prop === 'text' || prop === 'thinking' || prop === 'toolStart') {
          return (...args) => {
            producedOutput = true;
            return value.apply(target, args);
          };
        }
        return value.bind(target);
      },
    });

    const buildArgs = (resume) => {
      const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--dangerously-skip-permissions'];
      if (resume) args.push('--resume', handle);
      else args.push('--session-id', handle);
      if (model) args.push('--model', model);
      args.push(prompt);
      return args;
    };

    const launch = (args) => new Promise((resolve, reject) => {
      let aborted = signal.aborted;
      let child;
      try {
        child = spawnCli(resolved.bin, args, { cwd });
      } catch (error) {
        reject(new Error(describeLaunchError('claude', error)));
        return;
      }
      let stderr = '';
      const parser = createClaudeParser({ emit, setHandle });
      const onAbort = () => {
        aborted = true;
        killTree(child);
      };
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });

      const reader = createLineReader((line) => {
        let evt;
        try {
          evt = JSON.parse(line);
        } catch {
          return;
        }
        parser.handleEvent(evt);
      });
      child.stdout?.on('data', (d) => reader.push(d.toString('utf8')));
      child.stderr?.on('data', (d) => {
        stderr = capText(stderr + d.toString('utf8'), 6000);
      });
      child.on('error', (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(new Error(describeLaunchError('claude', error)));
      });
      child.on('close', (code, sig) => {
        signal.removeEventListener('abort', onAbort);
        reader.flush();
        const { fatalError } = parser.finish();
        if (aborted) {
          resolve({ aborted: true });
          return;
        }
        if (fatalError) {
          reject(new Error(fatalError));
          return;
        }
        if (code !== 0) {
          reject(new Error(formatExitError('claude', code, sig, stderr)));
          return;
        }
        resolve({ ok: true });
      });
    });

    // A pre-assigned handle can only be resumed once a run of this kernel actually established
    // its native session; otherwise the first turn has to create it via --session-id.
    const resume = Boolean(turn.resumable && turn.handle);
    try {
      return await launch(buildArgs(resume));
    } catch (error) {
      // The native session may exist even though we never saw its init event (e.g. stopped early).
      if (!resume && !producedOutput && /already in use/i.test(String(error?.message || ''))) {
        return await launch(buildArgs(true));
      }
      throw error;
    }
  },
};
