import fs from 'node:fs/promises';
import { normalizeUsage, truncate } from '../util.js';

function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => {
      cleanup();
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      cleanup();
      resolve(false);
    };
    const cleanup = () => signal?.removeEventListener('abort', onAbort);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function chunkText(text, size) {
  const chars = Array.from(text);
  const chunks = [];
  for (let i = 0; i < chars.length; i += size) chunks.push(chars.slice(i, i + size).join(''));
  return chunks;
}

/**
 * Built-in offline demo kernel. It never calls a model or network:
 * exercises thinking, a real directory listing tool, streaming markdown and usage metadata.
 */
export const mockHarness = {
  id: 'mock',
  name: 'Demo 内核',
  command: 'builtin',
  tagline: '离线演示 · 零配置',
  description: '内置离线演示内核，不调用任何模型与网络，用于体验界面、验证流式事件与工具卡片。',
  maturity: 'demo',
  accent: '#b45309',
  builtin: true,
  capabilities: { streaming: true, tools: true, resume: false, thinking: true },

  async probe() {
    return { available: true, version: '0.1.0', path: 'builtin://openbuddy/mock', reason: null };
  },

  async run(turn) {
    const { cwd, projectName, rawPrompt, prompt, signal, emit } = turn;
    const contextMigrated = String(prompt || '').startsWith('[OpenBuddy 上下文迁移]');
    const thinking =
      '正在以离线模式处理这条消息。先查看项目目录，确认工作区结构，然后给出一条可验证的演示回复——整个过程不会访问网络或调用模型。';
    for (const piece of chunkText(thinking, 7)) {
      if (!(await sleep(24, signal))) return { aborted: true };
      emit.thinking(piece);
    }

    const toolId = `demo_tool_${Date.now().toString(36)}`;
    emit.toolStart({ id: toolId, name: 'list_files', args: { path: cwd } });
    let listing = '';
    try {
      const entries = await fs.readdir(cwd, { withFileTypes: true });
      const shown = entries
        .filter((e) => !['node_modules', '.git'].includes(e.name))
        .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
        .slice(0, 14)
        .map((e) => `${e.isDirectory() ? '[dir] ' : '      '}${e.name}`);
      listing = shown.length ? shown.join('\n') : '（空目录）';
      if (entries.length > shown.length) listing += `\n… 其余 ${entries.length - shown.length} 项未显示`;
    } catch (error) {
      listing = `无法读取目录：${error.message}`;
      emit.toolEnd({ id: toolId, output: listing, isError: true });
    }
    if (signal.aborted) return { aborted: true };
    if (!listing.startsWith('无法读取目录')) {
      if (!(await sleep(260, signal))) return { aborted: true };
      emit.toolEnd({ id: toolId, output: listing, isError: false });
    }

    const safePrompt = truncate(String(rawPrompt || '').replace(/`/g, "'").replace(/\s+/g, ' ').trim(), 140);
    const content = `**Demo 内核已收到消息。** 这是一条离线生成的回应，用于验证 OpenBuddy 的项目、会话与流式界面；它不会调用任何外部模型。

- **项目**：\`${projectName}\`
- **工作目录**：\`${cwd}\`
- **上下文**：${contextMigrated ? '已收到跨内核迁移的历史摘要' : '本会话新开始'}
- **你的消息**：${safePrompt || '（空）'}

> 想体验真实执行能力，请在右上角把内核切换为 **OMP**、**opencode** 或其他本机可用的内核。切换后历史记录会保留，下一轮会自动携带此前上下文。

\`\`\`json
{ "kernel": "demo", "streaming": true, "toolCalls": 1, "offline": true }
\`\`\`
`;
    for (const piece of chunkText(content, 9)) {
      if (!(await sleep(26, signal))) return { aborted: true };
      emit.text(piece);
    }

    const inputTokens = Math.max(1, Math.ceil(String(rawPrompt || '').length / 3));
    const outputTokens = Math.max(1, Math.ceil(content.length / 3));
    emit.meta({
      model: 'openbuddy-demo',
      provider: 'local',
      usage: normalizeUsage({
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens,
        costUsd: 0,
      }),
    });
    return { ok: true };
  },
};
