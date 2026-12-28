import test from 'node:test';
import assert from 'node:assert/strict';
import { createOmpParser } from '../server/harnesses/omp.js';
import { createOpencodeParser } from '../server/harnesses/opencode.js';
import { createClaudeParser } from '../server/harnesses/claude.js';
import { createCodexParser } from '../server/harnesses/codex.js';
import { buildReplayContext } from '../server/runs.js';
import { deriveTitle } from '../server/util.js';

function recorder() {
  const out = { texts: [], thinking: [], tools: [], metas: [], handles: [] };
  const emit = {
    text: (d) => out.texts.push(d),
    thinking: (d) => out.thinking.push(d),
    toolStart: (t) => out.tools.push({ event: 'start', ...t }),
    toolUpdate: (t) => out.tools.push({ event: 'update', ...t }),
    toolEnd: (t) => out.tools.push({ event: 'end', ...t }),
    meta: (m) => out.metas.push(m),
  };
  const setHandle = (h) => out.handles.push(h);
  return { out, emit, setHandle };
}

test('omp parser: thinking/text deltas, tool events, usage and handle', () => {
  const { out, emit, setHandle } = recorder();
  const parser = createOmpParser({ emit, setHandle });
  const sample = [
    { type: 'session', id: '11111111-2222-4333-8444-555555555555' },
    { type: 'agent_start' },
    { type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: 'Think ' } },
    { type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: 'more' } },
    { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'PO' } },
    { type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'NG' } },
    { type: 'message_update', assistantMessageEvent: { type: 'text_end', content: 'PONG' } },
    { type: 'tool_execution_start', toolCallId: 'c1', toolName: 'bash', args: { command: 'echo hi' } },
    { type: 'tool_execution_update', toolCallId: 'c1', partialResult: { content: [{ type: 'text', text: 'hi\n' }] } },
    { type: 'tool_execution_end', toolCallId: 'c1', result: { content: [{ type: 'text', text: 'hi\n' }] }, isError: false },
    { type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'PONG' }], usage: { input: 0, output: 0, totalTokens: 0, cost: { total: 0 } } } },
    {
      type: 'turn_end',
      message: {
        role: 'assistant',
        content: [{ type: 'text', text: 'PONG' }],
        model: 'deepseek-v4.1-flash',
        usage: { input: 10, output: 2, cacheRead: 5, cacheWrite: 0, totalTokens: 17, cost: { total: 0.002 } },
      },
    },
    { type: 'agent_end', isTerminal: true },
  ];
  for (const evt of sample) parser.handleEvent(evt);
  const res = parser.finish();

  assert.deepEqual(out.texts, ['PO', 'NG']);
  assert.deepEqual(out.thinking, ['Think ', 'more']);
  assert.deepEqual(out.handles, ['11111111-2222-4333-8444-555555555555']);
  assert.equal(out.tools[0].event, 'start');
  assert.equal(out.tools[0].name, 'bash');
  assert.deepEqual(out.tools[0].args, { command: 'echo hi' });
  assert.equal(out.tools[1].event, 'update');
  assert.equal(out.tools[1].output, 'hi\n');
  assert.equal(out.tools[2].event, 'end');
  assert.equal(out.tools[2].isError, false);
  assert.equal(out.metas.length, 1);
  assert.equal(out.metas[0].model, 'deepseek-v4.1-flash');
  assert.equal(out.metas[0].usage.totalTokens, 17);
  assert.equal(out.metas[0].usage.costUsd, 0.002);
  assert.equal(res.fatalError, null);
  assert.equal(res.done, true);
});

test('omp parser: non-streaming fallback and error event', () => {
  const { out, emit, setHandle } = recorder();
  const parser = createOmpParser({ emit, setHandle });
  parser.handleEvent({ type: 'message_end', message: { role: 'assistant', content: [{ type: 'text', text: 'fallback answer' }] } });
  parser.finish();
  assert.deepEqual(out.texts, ['fallback answer']);

  const second = recorder();
  const p2 = createOmpParser({ emit: second.emit, setHandle: second.setHandle });
  p2.handleEvent({ type: 'error', error: { message: 'provider unavailable' } });
  assert.equal(p2.finish().fatalError, 'provider unavailable');
});

test('opencode parser: growing text parts, tools, accumulated usage and provider errors', () => {
  const { out, emit, setHandle } = recorder();
  const parser = createOpencodeParser({ emit, setHandle, fallbackModel: 'openai/gpt-5' });
  const sid = 'ses_openbuddy_test';
  const part = { id: 'prt_1', sessionID: sid, messageID: 'msg_1' };
  parser.handleEvent({ type: 'step_start', sessionID: sid, part: { ...part, type: 'step-start' } });
  parser.handleEvent({ type: 'text', sessionID: sid, part: { ...part, type: 'text', text: 'Hel' } });
  parser.handleEvent({ type: 'text', sessionID: sid, part: { ...part, type: 'text', text: 'Hello' } });
  parser.handleEvent({ type: 'text', sessionID: sid, part: { ...part, type: 'text', text: 'Hello' } });
  parser.handleEvent({ type: 'reasoning', sessionID: sid, part: { ...part, id: 'prt_r', type: 'reasoning', text: 'Plan' } });
  parser.handleEvent({
    type: 'tool_use',
    sessionID: sid,
    part: { id: 'prt_t', callID: 'call_1', tool: 'bash', state: { status: 'running', input: { command: 'ls' } } },
  });
  parser.handleEvent({
    type: 'tool_use',
    sessionID: sid,
    part: { id: 'prt_t', callID: 'call_1', tool: 'bash', state: { status: 'completed', input: { command: 'ls' }, output: 'README.md\n' } },
  });
  parser.handleEvent({
    type: 'step_finish',
    sessionID: sid,
    part: { id: 'prt_f', reason: 'stop', cost: 0.01, tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 3, write: 0 } } },
  });
  const res = parser.finish();

  assert.deepEqual(out.texts, ['Hel', 'lo']);
  assert.deepEqual(out.thinking, ['Plan']);
  assert.equal(out.tools[0].event, 'start');
  assert.equal(out.tools[0].id, 'call_1');
  assert.equal(out.tools[1].event, 'end');
  assert.equal(out.tools[1].isError, false);
  assert.equal(out.tools[1].output, 'README.md\n');
  assert.equal(res.fatalError, null);
  assert.equal(res.model, 'openai/gpt-5');
  assert.equal(res.usage.totalTokens, 20);
  assert.equal(res.usage.inputTokens, 13);
  assert.equal(res.usage.outputTokens, 7);
  assert.equal(res.usage.costUsd, 0.01);
  assert.equal(out.handles.at(-1), sid);

  const err = recorder();
  const p2 = createOpencodeParser({ emit: err.emit, setHandle: err.setHandle });
  p2.handleEvent({ type: 'error', sessionID: 'ses_x', error: { type: 'provider.free-limit', message: 'Free usage limit reached.' } });
  assert.match(p2.finish().fatalError, /Free usage limit reached/);
});

test('claude parser: stream-json deltas, tool_use/tool_result pairing and result usage', () => {
  const { out, emit, setHandle } = recorder();
  const parser = createClaudeParser({ emit, setHandle });
  parser.handleEvent({ type: 'system', subtype: 'init', session_id: 'uuid-1', model: 'claude-sonnet-4-5' });
  parser.handleEvent({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } } });
  parser.handleEvent({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi ' } } });
  parser.handleEvent({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'there' } } });
  parser.handleEvent({
    type: 'assistant',
    message: {
      role: 'assistant',
      model: 'claude-sonnet-4-5',
      content: [
        { type: 'text', text: 'Hi there' },
        { type: 'tool_use', id: 'toolu_1', name: 'Read', input: { file_path: 'a.txt' } },
      ],
    },
  });
  parser.handleEvent({
    type: 'user',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: [{ type: 'text', text: 'file body' }], is_error: false }] },
  });
  parser.handleEvent({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: 'Hi there',
    session_id: 'uuid-1',
    total_cost_usd: 0.012,
    duration_ms: 1234,
    usage: { input_tokens: 10, output_tokens: 4, cache_read_input_tokens: 20, cache_creation_input_tokens: 5 },
  });
  const res = parser.finish();

  assert.deepEqual(out.texts, ['Hi ', 'there']);
  assert.deepEqual(out.thinking, ['hmm']);
  assert.equal(out.tools.length, 2);
  assert.equal(out.tools[0].event, 'start');
  assert.equal(out.tools[0].name, 'Read');
  assert.deepEqual(out.tools[0].args, { file_path: 'a.txt' });
  assert.equal(out.tools[1].event, 'end');
  assert.equal(out.tools[1].output, 'file body');
  assert.equal(res.usage.totalTokens, 39);
  assert.equal(res.usage.costUsd, 0.012);
  assert.equal(res.fatalError, null);
  assert.equal(out.handles.at(-1), 'uuid-1');
});

test('claude parser: non-streaming fallback and error result', () => {
  const { out, emit, setHandle } = recorder();
  const parser = createClaudeParser({ emit, setHandle });
  parser.handleEvent({ type: 'assistant', message: { content: [{ type: 'text', text: 'fallback' }] } });
  parser.handleEvent({ type: 'result', subtype: 'success', is_error: false, result: 'fallback' });
  parser.finish();
  assert.deepEqual(out.texts, ['fallback']);

  const p2rec = recorder();
  const p2 = createClaudeParser({ emit: p2rec.emit, setHandle: p2rec.setHandle });
  p2.handleEvent({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['boom'] });
  assert.match(p2.finish().fatalError, /boom/);
});

test('codex parser: agent messages, command execution tools and usage', () => {
  const { out, emit, setHandle } = recorder();
  const parser = createCodexParser({ emit, setHandle });
  parser.handleEvent({ type: 'thread.started', thread_id: 'thr_123' });
  parser.handleEvent({ type: 'turn.started' });
  parser.handleEvent({ type: 'item.started', item: { id: 'item_1', type: 'command_execution', command: 'echo hi', status: 'in_progress' } });
  parser.handleEvent({ type: 'item.updated', item: { id: 'item_1', type: 'command_execution', aggregated_output: 'hi\n' } });
  parser.handleEvent({
    type: 'item.completed',
    item: { id: 'item_1', type: 'command_execution', command: 'echo hi', aggregated_output: 'hi\n', exit_code: 0, status: 'completed' },
  });
  parser.handleEvent({ type: 'item.completed', item: { id: 'item_2', type: 'agent_message', text: 'All done.' } });
  parser.handleEvent({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 8 } });
  const res = parser.finish();

  assert.deepEqual(out.texts, ['All done.']);
  assert.equal(out.tools[0].event, 'start');
  assert.equal(out.tools[0].name, 'shell');
  assert.deepEqual(out.tools[0].args, { command: 'echo hi' });
  assert.equal(out.tools[1].event, 'update');
  assert.equal(out.tools[2].event, 'end');
  assert.match(out.tools[2].output, /exit code 0/);
  assert.equal(res.fatalError, null);
  assert.equal(res.usage.totalTokens, 108);
  assert.equal(out.handles.at(-1), 'thr_123');

  const p2rec = recorder();
  const p2 = createCodexParser({ emit: p2rec.emit, setHandle: p2rec.setHandle });
  p2.handleEvent({ type: 'turn.failed', error: { message: 'not logged in' } });
  assert.equal(p2.finish().fatalError, 'not logged in');
});

test('replay context keeps recent history within budget and skips errored replies', () => {
  const history = [
    { role: 'user', content: '第一个问题' },
    { role: 'assistant', content: '第一个回答', harnessId: 'omp', kernelName: 'OMP' },
    { role: 'assistant', content: '失败但无内容', error: 'boom' },
    { role: 'user', content: '第二个问题' },
    { role: 'assistant', content: 'x'.repeat(3000), kernelName: 'Demo 内核' },
  ];
  const replay = buildReplayContext(history);
  assert.match(replay, /^\[OpenBuddy 上下文迁移\]/);
  assert.match(replay, /第一个问题/);
  assert.match(replay, /助手（OMP）：第一个回答/);
  assert.doesNotMatch(replay, /boom/);
  assert.ok(replay.length < 2400, 'oldest entries should be dropped to respect the budget');
  assert.ok(replay.indexOf('第二个问题') > replay.indexOf('第一个问题'));
  assert.equal(buildReplayContext([{ role: 'assistant', error: 'x', content: '' }]), '');
});

test('deriveTitle produces a compact single-line title', () => {
  assert.equal(deriveTitle('  ## 帮我检查\n\n最近的改动  '), '帮我检查 最近的改动');
  assert.equal(deriveTitle(''), '新会话');
  const long = deriveTitle('一'.repeat(50));
  assert.ok(long.endsWith('…'));
  assert.ok(Array.from(long).length <= 27);
});
