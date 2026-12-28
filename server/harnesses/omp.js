import crypto from 'node:crypto';
import {
  contentToText,
  createLineReader,
  describeLaunchError,
  extractErrorMessage,
  formatExitError,
  killTree,
  probeVersion,
  spawnCli,
} from './common.js';
import { capText, normalizeUsage } from '../util.js';

function normalizeOmpUsage(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const input = Number(raw.input) || 0;
  const output = Number(raw.output) || 0;
  const cacheRead = Number(raw.cacheRead) || 0;
  const cacheWrite = Number(raw.cacheWrite) || 0;
  const total = Number(raw.totalTokens) || input + output + cacheRead + cacheWrite;
  const cost = raw.cost && typeof raw.cost === 'object' ? raw.cost.total : raw.cost;
  return normalizeUsage({
    inputTokens: input,
    outputTokens: output,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: cacheWrite,
    totalTokens: total,
    costUsd: Number(cost) || 0,
  });
}

/**
 * Incremental parser for `omp -p --mode json`. One JSON object per line.
 * Exported separately so the event mapping can be unit-tested without spawning a process.
 */
export function createOmpParser({ emit, setHandle }) {
  let sawTextDelta = false;
  let lastAssistantText = '';
  let fatalError = null;
  let usage = null;
  let model = null;
  let provider = null;
  let metaEmitted = false;
  let done = false;

  function flushMeta() {
    if (metaEmitted) return;
    if (usage || model || provider) {
      metaEmitted = true;
      emit.meta({ model, provider, usage });
    }
  }

  function handleEvent(evt) {
    if (!evt || typeof evt !== 'object') return;
    switch (evt.type) {
      case 'session': {
        if (evt.id) setHandle(evt.id);
        break;
      }
      case 'message_start':
      case 'message_end': {
        const m = evt.message;
        if (!m || m.role !== 'assistant') break;
        if (m.model) model = m.model;
        if (m.provider) provider = m.provider;
        if (evt.type === 'message_end') {
          const texts = Array.isArray(m.content)
            ? m.content.filter((c) => c && c.type === 'text' && typeof c.text === 'string').map((c) => c.text).join('')
            : '';
          if (texts) lastAssistantText = texts;
          if (m.stopReason === 'error' && !fatalError) {
            fatalError = m.errorMessage || m.error?.message || 'OMP 模型返回错误';
          }
          const u = normalizeOmpUsage(m.usage);
          if (u && u.totalTokens > 0) usage = u;
        }
        break;
      }
      case 'message_update': {
        const e = evt.assistantMessageEvent;
        if (!e) break;
        if (e.type === 'text_delta' && e.delta) {
          sawTextDelta = true;
          emit.text(e.delta);
        } else if (e.type === 'thinking_delta' && e.delta) {
          emit.thinking(e.delta);
        }
        break;
      }
      case 'tool_execution_start': {
        emit.toolStart({
          id: evt.toolCallId || `omp_tool_${Date.now()}`,
          name: evt.toolName || 'tool',
          args: evt.args ?? {},
        });
        break;
      }
      case 'tool_execution_update': {
        const output = contentToText(evt.partialResult?.content);
        if (output) emit.toolUpdate({ id: evt.toolCallId, output });
        break;
      }
      case 'tool_execution_end': {
        emit.toolEnd({
          id: evt.toolCallId,
          output: contentToText(evt.result?.content),
          isError: Boolean(evt.isError),
        });
        break;
      }
      case 'turn_end': {
        const m = evt.message;
        if (m && m.role === 'assistant') {
          if (m.model) model = m.model;
          const u = normalizeOmpUsage(m.usage);
          if (u) usage = u;
        }
        break;
      }
      case 'agent_end': {
        done = true;
        break;
      }
      case 'error': {
        const message = extractErrorMessage(evt) || extractErrorMessage(evt.error) || 'OMP 运行错误';
        if (!fatalError) fatalError = message;
        break;
      }
      case 'auto_retry_end': {
        if (evt.success === false) {
          const message = extractErrorMessage(evt.finalError) || 'OMP 重试后仍然失败';
          if (!fatalError) fatalError = message;
        }
        break;
      }
      default:
        break;
    }
  }

  function finish() {
    if (!sawTextDelta && lastAssistantText) {
      sawTextDelta = true;
      emit.text(lastAssistantText);
    }
    flushMeta();
    return { fatalError, done, model, provider, usage };
  }

  return { handleEvent, finish };
}

export const ompHarness = {
  id: 'omp',
  name: 'OMP',
  command: 'omp',
  tagline: '流式 JSON · 工具事件 · 多轮续聊',
  description: '终端编码代理 OMP，支持 JSON 事件流、工具调用与原生会话续聊；本机已验证完整链路。',
  maturity: 'verified',
  accent: '#0f7a5a',
  builtin: false,
  capabilities: { streaming: true, tools: true, resume: true, thinking: true },

  createHandle() {
    return crypto.randomUUID();
  },

  async probe() {
    return probeVersion('omp');
  },

  run(turn) {
    const { prompt, cwd, model, signal, emit, setHandle } = turn;
    const handle = turn.handle || crypto.randomUUID();
    if (!turn.handle) setHandle(handle);

    const args = ['-p', '--mode', 'json', '--auto-approve', '--cwd', cwd, '--session-id', handle];
    if (model) args.push('--model', model);
    args.push(prompt);

    return new Promise((resolve, reject) => {
      let aborted = signal.aborted;
      let child;
      try {
        child = spawnCli('omp', args, { cwd });
      } catch (error) {
        reject(new Error(describeLaunchError('omp', error)));
        return;
      }
      let stderr = '';
      const parser = createOmpParser({ emit, setHandle });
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
        reject(new Error(describeLaunchError('omp', error)));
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
          reject(new Error(formatExitError('omp', code, sig, stderr)));
          return;
        }
        resolve({ ok: true });
      });
    });
  },
};
