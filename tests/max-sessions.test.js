import assert from 'node:assert/strict';
import test from 'node:test';

import {
  MAX_SESSIONS_CONFIRM,
  MAX_SESSIONS_CONTENT,
  MAX_SESSIONS_TITLE,
  isMaxSessionsError,
} from '../web/src/max-sessions.ts';
import { MAX_SESSIONS } from '../server/schema.js';

test('the copy is verbatim from conversation.maxSessions.dialog.*', () => {
  // These three strings are what the client and the server both key off; changing either side
  // alone silently turns the dialog into a plain toast.
  assert.equal(MAX_SESSIONS_TITLE, '会话数量已达上限');
  assert.equal(
    MAX_SESSIONS_CONTENT,
    '您已达到最大会话数量限制，请先归档或删除一些会话后再创建新会话。',
  );
  assert.equal(MAX_SESSIONS_CONFIRM, '知道了');
});

test('isMaxSessionsError matches the full sentence only', () => {
  assert.equal(isMaxSessionsError(MAX_SESSIONS_CONTENT), true);
  // Trailing whitespace from transport must not break recognition.
  assert.equal(isMaxSessionsError(`  ${MAX_SESSIONS_CONTENT}\n`), true);
});

test('a prefix or a different 409 message is not the ceiling', () => {
  // The worktree ceiling and "harness unavailable" are also 409s; they must stay toasts.
  assert.equal(isMaxSessionsError('会话数量已达上限'), false);
  assert.equal(isMaxSessionsError('已达关联 Worktree 工作区上限，请先清理闲置 Worktree 后再使用。'), false);
  assert.equal(isMaxSessionsError('内核 omp 当前不可用：未通过检测'), false);
  assert.equal(isMaxSessionsError(''), false);
  assert.equal(isMaxSessionsError(null), false);
  assert.equal(isMaxSessionsError(undefined), false);
});

test('the ceiling is a positive integer far above normal use', () => {
  assert.equal(Number.isInteger(MAX_SESSIONS), true);
  assert.ok(MAX_SESSIONS > 0);
  // Archive is the documented escape hatch; a small ceiling would make it a daily nuisance.
  assert.ok(MAX_SESSIONS >= 100, `ceiling too low: ${MAX_SESSIONS}`);
});
