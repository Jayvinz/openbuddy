import path from 'node:path';
import { HttpError, capText, deriveTitle, newId, normalizeUsage, nowIso, truncate } from './util.js';
import { getAdapter, getCachedStatus } from './harnesses/index.js';

const REPLAY_TOTAL_BUDGET = 5200;
const REPLAY_PER_MESSAGE = 900;

/**
 * Build a bounded transcript digest used when a session switches kernels mid-conversation.
 * The new kernel receives this as context on its first turn, then continues with its own native session.
 */
export function buildReplayContext(history) {
  const entries = [];
  let used = 0;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (!msg) continue;
    let line = '';
    if (msg.role === 'user') {
      line = `用户：${truncate(String(msg.content || '').trim(), REPLAY_PER_MESSAGE)}`;
    } else if (msg.role === 'assistant') {
      const text = String(msg.content || '').trim();
      if (!text || msg.error) continue;
      const who = msg.kernelName || msg.harnessId || '其他内核';
      line = `助手（${who}）：${truncate(text, REPLAY_PER_MESSAGE)}`;
    }
    if (!line) continue;
    if (used + line.length > REPLAY_TOTAL_BUDGET && entries.length > 0) break;
    entries.push(line);
    used += line.length;
  }
  if (!entries.length) return '';
  entries.reverse();
  return [
    '[OpenBuddy 上下文迁移]',
    '这个会话此前由其他内核处理。下面是从 OpenBuddy 转录中提取的历史摘要，请把它当作已经发生的对话上下文，继续完成用户的新消息，不要重复历史内容，也不要复述本说明。',
    '',
    entries.join('\n\n'),
    '',
    '[历史结束]',
  ].join('\n');
}

function formatError(error) {
  const message = String(error?.message || error || '未知错误').trim();
  return capText(message || '未知错误', 1800);
}

export class RunManager {
  constructor({ store, bus }) {
    this.store = store;
    this.bus = bus;
    this.active = new Map();
  }

  isRunning(sessionId) {
    return this.active.has(sessionId);
  }

  activeSummary() {
    const out = {};
    for (const [sessionId, run] of this.active) {
      out[sessionId] = { runId: run.runId, startedAt: run.startedAt, messageId: run.messageId };
    }
    return out;
  }

  stop(sessionId) {
    const run = this.active.get(sessionId);
    if (!run) throw new HttpError(404, '当前会话没有正在运行的任务');
    if (!run.controller.signal.aborted) run.controller.abort();
    return { ok: true, runId: run.runId };
  }

  stopAll() {
    for (const run of this.active.values()) {
      if (!run.controller.signal.aborted) run.controller.abort();
    }
  }

  /**
   * Start a turn. Persists the user message and an assistant placeholder, emits `run:start`,
   * then drives the harness asynchronously. Returns immediately with the new run identifiers.
   */
  start({ sessionId, content }) {
    const text = String(content ?? '').trim();
    if (!text) throw new HttpError(400, '消息不能为空');
    if (text.length > 60000) throw new HttpError(400, '消息过长（最多 60000 字符）');
    if (this.active.has(sessionId)) throw new HttpError(409, '当前会话正在运行，请先停止或等待本轮完成');

    const session = this.store.getSession(sessionId);
    if (!session) throw new HttpError(404, '会话不存在');
    // A session does not need to belong to a group: "remove group, keep tasks" leaves sessions
    // with `projectId: null` in the recent section, and they must still be runnable.
    const project = this.store.getProject(session.projectId);
    const cwd = this.store.resolveSessionCwd(session);
    if (!cwd) throw new HttpError(409, '该任务没有可用的工作目录，请先把它移动到某个分组');
    const harness = getAdapter(session.harnessId);
    if (!harness) throw new HttpError(400, `未知内核：${session.harnessId}`);
    const status = getCachedStatus(session.harnessId);
    if (status && status.available === false) {
      throw new HttpError(409, `内核 ${harness.name} 当前不可用：${status.reason || '未通过检测'}`);
    }

    const now = nowIso();
    const userMessage = {
      id: newId('msg'),
      role: 'user',
      content: text,
      createdAt: now,
    };
    if (!session.title || session.title === '新会话') {
      session.title = deriveTitle(text);
    }
    const assistantMessage = {
      id: newId('msg'),
      role: 'assistant',
      content: '',
      thinking: '',
      toolCalls: [],
      status: 'streaming',
      harnessId: session.harnessId,
      kernelName: harness.name,
      model: session.model || null,
      provider: null,
      usage: null,
      durationMs: null,
      error: null,
      createdAt: nowIso(),
    };
    session.messages.push(userMessage, assistantMessage);
    session.updatedAt = nowIso();
    this.store.touchProjectActivity(session.projectId, session.updatedAt);

    const runId = newId('run');
    const controller = new AbortController();
    const active = {
      runId,
      controller,
      sessionId,
      messageId: assistantMessage.id,
      startedAt: Date.now(),
      assistantMessage,
      session,
      persistTimer: null,
    };
    this.active.set(sessionId, active);
    // Status drives the sidebar filter (docs §3.10), so it flips as soon as the turn starts.
    this.store.setSessionStatus(sessionId, 'working');
    this.store.persist();

    this.bus.emit('run:start', {
      sessionId,
      runId,
      userMessage,
      assistantMessage: { ...assistantMessage },
      session: this.store.sessionMeta(session),
    });

    this.#execute(active, harness, project, cwd, text).catch((error) => {
      // #execute is designed not to throw; this is a last-resort guard so a bug never crashes the server.
      console.error('[runs] 未捕获的运行错误：', error);
      this.active.delete(sessionId);
    });

    return { runId, sessionId, messageId: assistantMessage.id };
  }

  #touch(active) {
    this.store.schedulePersist(350);
  }

  async #execute(active, harness, project, cwd, rawPrompt) {
    const { session, assistantMessage, controller } = active;
    const sessionId = session.id;
    const messageId = assistantMessage.id;
    const history = session.messages.slice(0, -2);
    let migrated = Boolean(session.needsContext) && history.length > 0;
    let prompt = rawPrompt;
    if (migrated) {
      const replay = buildReplayContext(history);
      if (replay) prompt = `${replay}\n\n---\n\n用户的新消息：\n${rawPrompt}`;
      else migrated = false;
    }

    const emit = {
      text: (delta) => {
        if (!delta) return;
        assistantMessage.content += delta;
        this.bus.emit('assistant:delta', { sessionId, messageId, delta });
        this.#touch(active);
      },
      thinking: (delta) => {
        if (!delta) return;
        assistantMessage.thinking = `${assistantMessage.thinking || ''}${delta}`;
        this.bus.emit('assistant:thinking', { sessionId, messageId, delta });
        this.#touch(active);
      },
      toolStart: ({ id, name, args }) => {
        const toolId = id || newId('tool');
        let tool = assistantMessage.toolCalls.find((t) => t.id === toolId);
        if (!tool) {
          tool = {
            id: toolId,
            name: name || 'tool',
            args: args ?? {},
            status: 'running',
            output: '',
            isError: false,
            startedAt: nowIso(),
          };
          assistantMessage.toolCalls.push(tool);
        } else {
          tool.status = 'running';
        }
        this.bus.emit('tool:start', { sessionId, messageId, tool: structuredClone(tool) });
        this.#touch(active);
      },
      toolUpdate: ({ id, output }) => {
        const tool = assistantMessage.toolCalls.find((t) => t.id === id);
        if (!tool) return;
        tool.output = capText(String(output ?? ''), 12000);
        this.bus.emit('tool:update', { sessionId, messageId, toolId: id, output: tool.output });
        this.#touch(active);
      },
      toolEnd: ({ id, output, isError }) => {
        const toolId = id || newId('tool');
        let tool = assistantMessage.toolCalls.find((t) => t.id === toolId);
        if (!tool) {
          tool = {
            id: toolId,
            name: 'tool',
            args: {},
            status: 'running',
            output: '',
            isError: false,
            startedAt: nowIso(),
          };
          assistantMessage.toolCalls.push(tool);
          this.bus.emit('tool:start', { sessionId, messageId, tool: structuredClone(tool) });
        }
        const nextOutput = output === undefined || output === null ? '' : String(output);
        if (nextOutput) tool.output = capText(nextOutput, 12000);
        tool.status = isError ? 'error' : 'done';
        tool.isError = Boolean(isError);
        tool.endedAt = nowIso();
        if (tool.isError && !tool.output) tool.output = '工具执行失败（未返回错误详情）';
        this.bus.emit('tool:end', { sessionId, messageId, toolId, tool: structuredClone(tool) });
        this.#touch(active);
      },
      meta: ({ model, provider, usage }) => {
        if (model) assistantMessage.model = model;
        if (provider) assistantMessage.provider = provider;
        if (usage) assistantMessage.usage = normalizeUsage(usage);
      },
    };

    const turn = {
      sessionId,
      prompt,
      rawPrompt,
      cwd,
      project: project ? { id: project.id, name: project.name, path: project.path } : null,
      projectName: project ? project.name : path.basename(cwd) || '未归组',
      model: session.model || '',
      handle: session.handle || null,
      // True only when a previous run of the current kernel actually established its native
      // session (kernel switch resets this), so adapters that need `--resume` for existing
      // sessions can tell a first turn apart from a continuation.
      resumable: Boolean(session.handle) && Boolean(session.handleConfirmed),
      signal: controller.signal,
      emit,
      setHandle: (handle) => {
        if (!handle) return;
        if (session.handle !== handle) session.handle = handle;
        session.handleConfirmed = true;
      },
    };

    let aborted = false;
    try {
      const result = (await harness.run(turn)) || {};
      if (result.model) assistantMessage.model = result.model;
      if (result.provider) assistantMessage.provider = result.provider;
      if (result.usage) assistantMessage.usage = normalizeUsage(result.usage);
      if (result.error) throw new Error(result.error);

      aborted = controller.signal.aborted || Boolean(result.aborted);
      if (aborted) {
        assistantMessage.status = 'stopped';
        if (!assistantMessage.content) assistantMessage.content = '_已手动停止，本次运行没有产生文本输出。_';
        if (session.handle) session.needsContext = false;
      } else {
        assistantMessage.status = 'done';
        session.needsContext = false;
        if (!assistantMessage.content && assistantMessage.toolCalls.length === 0) {
          assistantMessage.content = '_内核已完成本次运行，但没有返回文本内容。_';
        }
      }
    } catch (error) {
      if (controller.signal.aborted) {
        aborted = true;
        assistantMessage.status = 'stopped';
        if (!assistantMessage.content) assistantMessage.content = '_已手动停止，本次运行没有产生文本输出。_';
        if (session.handle) session.needsContext = false;
      } else {
        assistantMessage.status = 'error';
        assistantMessage.error = formatError(error);
      }
    } finally {
      assistantMessage.durationMs = Date.now() - active.startedAt;
      assistantMessage.completedAt = nowIso();
      if (assistantMessage.status === 'streaming') assistantMessage.status = aborted ? 'stopped' : 'done';

      for (const tool of assistantMessage.toolCalls) {
        if (tool.status !== 'running') continue;
        tool.status = aborted ? 'stopped' : 'error';
        tool.isError = !aborted;
        tool.endedAt = nowIso();
        if (!aborted && !tool.output) tool.output = '工具未返回结果（运行已中断）';
        this.bus.emit('tool:end', { sessionId, messageId, toolId: tool.id, tool: structuredClone(tool) });
      }

      // A stopped run is not a failure the user needs to triage, but it is also not complete;
      // WorkBuddy's filter has no "stopped" bucket, so it settles on `failed` like any other
      // interrupted run rather than silently counting as finished.
      const settled =
        assistantMessage.status === 'error'
          ? 'failed'
          : assistantMessage.status === 'stopped'
            ? 'failed'
            : 'completed';
      this.store.setSessionStatus(sessionId, settled);

      /**
       * A finished turn makes the task unread (docs §3.12.7). This is the only place `unread`
       * becomes true, which matches WorkBuddy: the server flips the flag when a turn completes and
       * the client never sets it on its own.
       *
       * A stopped run also counts. It is not an error to triage, but the user still has to look at
       * the transcript to see what happened, so the attention flag is warranted.
       */
      this.store.setSessionUnread(sessionId, true);

      session.updatedAt = nowIso();
      this.store.touchProjectActivity(session.projectId, session.updatedAt);

      this.active.delete(sessionId);
      try {
        this.store.persist();
      } catch (error) {
        console.error('[runs] 保存会话失败：', error);
      }

      const payload = {
        sessionId,
        message: structuredClone(assistantMessage),
        session: this.store.sessionMeta(session),
      };
      this.bus.emit('assistant:done', payload);
      this.bus.emit('run:end', { sessionId, runId: active.runId, status: assistantMessage.status });
    }
  }
}
