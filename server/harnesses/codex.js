import {
  contentToText,
  createLineReader,
  describeLaunchError,
  extractErrorMessage,
  formatExitError,
  killTree,
  probeVersion,
  runCapture,
  spawnCli,
} from './common.js';
import { capText, normalizeUsage } from '../util.js';

const TOOL_ITEM_TYPES = new Set(['command_execution', 'file_change', 'mcp_tool_call', 'web_search']);

function toolInfo(item) {
  switch (item.type) {
    case 'command_execution':
      return { name: 'shell', args: { command: item.command || '' } };
    case 'file_change':
      return { name: 'apply_patch', args: { changes: item.changes || [] } };
    case 'mcp_tool_call':
      return { name: `mcp.${item.tool || item.name || 'tool'}`, args: item.arguments ?? item.args ?? {} };
    case 'web_search':
      return { name: 'web_search', args: { query: item.query || '' } };
    default:
      return { name: item.type || 'tool', args: item.arguments ?? {} };
  }
}

function toolOutput(item) {
  if (item.type === 'command_execution') {
    let out = item.aggregated_output ?? item.output ?? '';
    if (typeof item.exit_code === 'number') out = `${out}${out && !out.endsWith('\n') ? '\n' : ''}[exit code ${item.exit_code}]`;
    return out;
  }
  if (item.type === 'file_change') {
    try {
      return JSON.stringify({ status: item.status, changes: item.changes }, null, 2);
    } catch {
      return '文件变更已应用';
    }
  }
  if (item.type === 'mcp_tool_call') {
    return contentToText(item.result?.content ?? item.result ?? item.error ?? '');
  }
  if (item.type === 'web_search') return item.query || JSON.stringify(item);
  return contentToText(item);
}

function toolFailed(item) {
  if (item.error) return true;
  if (item.status === 'failed' || item.status === 'declined') return true;
  if (typeof item.exit_code === 'number' && item.exit_code !== 0) return true;
  return false;
}

/**
 * Incremental parser for `codex exec --json` and `codex exec resume <id> --json`.
 * Emits events: thread.started, turn.started, item.started, item.updated, item.completed, turn.completed, turn.failed, error.
 */
export function createCodexParser({ emit, setHandle, fallbackModel = '' }) {
  const startedTools = new Set();
  const textByItem = new Map();
  let usage = null;
  let fatalError = null;
  let metaEmitted = false;
  const model = fallbackModel || null;

  function emitAgentText(item, full) {
    const id = item.id || 'agent_message';
    const prev = textByItem.get(id) || '';
    const text = typeof full === 'string' ? full : '';
    if (!text || text === prev) return;
    if (text.startsWith(prev)) {
      textByItem.set(id, text);
      const delta = text.slice(prev.length);
      if (delta) emit.text(delta);
    } else if (!prev) {
      textByItem.set(id, text);
      emit.text(text);
    }
  }

  function handleEvent(evt) {
    if (!evt || typeof evt !== 'object') return;
    switch (evt.type) {
      case 'thread.started': {
        if (evt.thread_id) setHandle(evt.thread_id);
        break;
      }
      case 'item.started': {
        const item = evt.item;
        if (!item || !TOOL_ITEM_TYPES.has(item.type)) break;
        const id = item.id || `codex_tool_${Date.now()}`;
        if (!startedTools.has(id)) {
          startedTools.add(id);
          const info = toolInfo(item);
          emit.toolStart({ id, name: info.name, args: info.args });
        }
        break;
      }
      case 'item.updated': {
        const item = evt.item;
        if (!item) break;
        if (item.type === 'agent_message') emitAgentText(item, item.text);
        else if (item.type === 'command_execution' && item.aggregated_output) {
          emit.toolUpdate({ id: item.id, output: item.aggregated_output });
        }
        break;
      }
      case 'item.completed': {
        const item = evt.item;
        if (!item) break;
        if (item.type === 'agent_message') {
          emitAgentText(item, item.text);
        } else if (item.type === 'reasoning') {
          const text = item.text || item.summary || '';
          if (text) emit.thinking(text);
        } else if (TOOL_ITEM_TYPES.has(item.type)) {
          const id = item.id || `codex_tool_${Date.now()}`;
          if (!startedTools.has(id)) {
            startedTools.add(id);
            const info = toolInfo(item);
            emit.toolStart({ id, name: info.name, args: info.args });
          }
          emit.toolEnd({ id, output: toolOutput(item), isError: toolFailed(item) });
        }
        break;
      }
      case 'turn.completed': {
        const u = evt.usage;
        if (u && typeof u === 'object') {
          const input = Number(u.input_tokens) || 0;
          const cached = Number(u.cached_input_tokens) || 0;
          const output = Number(u.output_tokens) || 0;
          usage = normalizeUsage({
            inputTokens: input,
            outputTokens: output,
            cacheReadTokens: cached,
            cacheWriteTokens: 0,
            totalTokens: input + output,
            costUsd: 0,
          });
        }
        break;
      }
      case 'turn.failed': {
        if (!fatalError) fatalError = extractErrorMessage(evt.error) || extractErrorMessage(evt) || 'Codex 回合失败';
        break;
      }
      case 'error': {
        if (!fatalError) fatalError = extractErrorMessage(evt) || extractErrorMessage(evt.error) || 'Codex 运行错误';
        break;
      }
      default:
        break;
    }
  }

  function finish() {
    if (!metaEmitted && (usage || model)) {
      metaEmitted = true;
      emit.meta({ model, usage });
    }
    return { fatalError, usage, model };
  }

  return { handleEvent, finish };
}

export const codexHarness = {
  id: 'codex',
  name: 'Codex',
  command: 'codex',
  tagline: 'exec --json · 工作区沙箱',
  description: 'OpenAI Codex CLI，使用 exec --json 事件流与工作区沙箱；需要先在本机完成 Codex 登录。',
  maturity: 'beta',
  accent: '#111827',
  builtin: false,
  capabilities: { streaming: true, tools: true, resume: true, thinking: true },

  async probe() {
    const base = await probeVersion('codex');
    if (!base.available) return base;
    const login = await runCapture('codex', ['login', 'status'], { timeoutMs: 5000 });
    const text = `${login.stdout || ''}\n${login.stderr || ''}`.trim();
    if (login.error) {
      return { ...base, available: false, reason: describeLaunchError('codex', login.error) };
    }
    if (!login.ok || /not logged in|未登录/i.test(text)) {
      return {
        ...base,
        available: false,
        reason: '已安装，但尚未登录（在终端运行 `codex login` 后再重新检测）',
      };
    }
    return base;
  },

  run(turn) {
    const { prompt, cwd, model, signal, emit, setHandle } = turn;
    let args;
    if (turn.handle) {
      args = ['exec', 'resume', turn.handle, '--json', '--skip-git-repo-check'];
      if (model) args.push('-m', model);
      args.push(prompt);
    } else {
      args = ['exec', '--json', '--skip-git-repo-check', '-C', cwd, '--sandbox', 'workspace-write'];
      if (model) args.push('-m', model);
      args.push(prompt);
    }

    return new Promise((resolve, reject) => {
      let aborted = signal.aborted;
      let child;
      try {
        child = spawnCli('codex', args, { cwd });
      } catch (error) {
        reject(new Error(describeLaunchError('codex', error)));
        return;
      }
      let stderr = '';
      const parser = createCodexParser({ emit, setHandle, fallbackModel: model || '' });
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
        reject(new Error(describeLaunchError('codex', error)));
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
          reject(new Error(formatExitError('codex', code, sig, stderr)));
          return;
        }
        resolve({ ok: true });
      });
    });
  },
};
