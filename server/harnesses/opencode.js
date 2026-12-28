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
import { capText, normalizeUsage, randomHex } from '../util.js';

function emitGrowingPart(map, key, fullText, emitFn) {
  if (typeof fullText !== 'string' || fullText.length === 0) return;
  const prev = map.get(key) || '';
  if (fullText === prev) return;
  if (fullText.startsWith(prev)) {
    map.set(key, fullText);
    emitFn(fullText.slice(prev.length));
  } else if (!prev) {
    map.set(key, fullText);
    emitFn(fullText);
  }
  // A non-prefix rewrite is ignored on purpose: emitting it would duplicate text.
}

function emptyUsage() {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0, costUsd: 0 };
}

/**
 * Incremental parser for `opencode run --format json`.
 * Events: step_start, text, reasoning, tool_use, step_finish, error.
 */
export function createOpencodeParser({ emit, setHandle, fallbackModel = '' }) {
  const textParts = new Map();
  const thinkParts = new Map();
  const tools = new Map();
  const usage = emptyUsage();
  let sawUsage = false;
  let fatalError = null;
  let model = fallbackModel || null;
  let metaEmitted = false;

  function handleEvent(evt) {
    if (!evt || typeof evt !== 'object') return;
    if (evt.sessionID) setHandle(evt.sessionID);
    switch (evt.type) {
      case 'text': {
        const part = evt.part || {};
        const key = part.id || part.messageID || 'text';
        const text = typeof part.text === 'string' ? part.text : evt.text;
        emitGrowingPart(textParts, key, text, emit.text);
        break;
      }
      case 'reasoning': {
        const part = evt.part || {};
        const key = part.id || part.messageID || 'reasoning';
        const text = typeof part.text === 'string' ? part.text : evt.text;
        emitGrowingPart(thinkParts, key, text, emit.thinking);
        break;
      }
      case 'tool_use': {
        const part = evt.part || {};
        const id = part.callID || part.id || evt.callID || `oc_tool_${Date.now()}`;
        const state = part.state || {};
        const name = part.tool || part.name || 'tool';
        const status = state.status || 'running';
        if (!tools.has(id)) {
          tools.set(id, { name, status });
          emit.toolStart({ id, name, args: state.input ?? state.args ?? {} });
        }
        if (status === 'completed' || status === 'error') {
          const output = status === 'error' ? state.error ?? state.output ?? '' : state.output ?? '';
          emit.toolEnd({ id, output: contentToText(output), isError: status === 'error' });
        } else if (state.output !== undefined && state.output !== null) {
          emit.toolUpdate({ id, output: contentToText(state.output) });
        }
        break;
      }
      case 'step_finish': {
        const part = evt.part || {};
        if (part.model && typeof part.model === 'string') model = part.model;
        if (typeof part.model === 'object' && part.model?.id) model = part.model.id;
        const t = part.tokens;
        if (t && typeof t === 'object') {
          sawUsage = true;
          const cache = t.cache || {};
          const cacheRead = Number(cache.read) || 0;
          const cacheWrite = Number(cache.write) || 0;
          const input = Number(t.input) || 0;
          const output = Number(t.output) || 0;
          const reasoning = Number(t.reasoning) || 0;
          usage.inputTokens += input + cacheRead + cacheWrite;
          usage.outputTokens += output + reasoning;
          usage.cacheReadTokens += cacheRead;
          usage.cacheWriteTokens += cacheWrite;
          usage.totalTokens += input + output + reasoning + cacheRead + cacheWrite;
          usage.costUsd += Number(part.cost) || 0;
        }
        break;
      }
      case 'error': {
        const message = extractErrorMessage(evt.error) || extractErrorMessage(evt) || 'opencode 运行错误';
        if (!fatalError) fatalError = message;
        break;
      }
      default:
        break;
    }
  }

  function finish() {
    if (!metaEmitted && (sawUsage || model)) {
      metaEmitted = true;
      emit.meta({ model, usage: sawUsage ? normalizeUsage(usage) : null });
    }
    return { fatalError, usage: sawUsage ? normalizeUsage(usage) : null, model };
  }

  return { handleEvent, finish };
}

export const opencodeHarness = {
  id: 'opencode',
  name: 'opencode',
  command: 'opencode',
  tagline: 'JSON 事件流 · 多提供商',
  description: '开源终端编码代理 opencode，通过 JSON 事件流接入；模型与账号额度跟随本机 opencode 配置。',
  maturity: 'beta',
  accent: '#4f46e5',
  builtin: false,
  capabilities: { streaming: true, tools: true, resume: true, thinking: true },

  createHandle() {
    return `ses_openbuddy_${randomHex(12)}`;
  },

  async probe() {
    return probeVersion('opencode');
  },

  run(turn) {
    const { prompt, cwd, model, signal, emit, setHandle } = turn;
    const handle = turn.handle || opencodeHarness.createHandle();
    if (!turn.handle) setHandle(handle);

    const args = ['run', '--format', 'json', '--auto', '--session', handle];
    if (model) args.push('--model', model);
    args.push(prompt);

    return new Promise((resolve, reject) => {
      let aborted = signal.aborted;
      let child;
      try {
        child = spawnCli('opencode', args, { cwd });
      } catch (error) {
        reject(new Error(describeLaunchError('opencode', error)));
        return;
      }
      let stderr = '';
      const parser = createOpencodeParser({ emit, setHandle, fallbackModel: model || '' });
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
        reject(new Error(describeLaunchError('opencode', error)));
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
          reject(new Error(formatExitError('opencode', code, sig, stderr)));
          return;
        }
        resolve({ ok: true });
      });
    });
  },
};
