import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BATCH_CONCURRENCY,
  BATCH_DISABLED_RUNNING,
  BATCH_EMPTY_ERROR,
  collectSelectableIds,
  filterEffectiveSelection,
  groupSelectState,
  isAllSelectableSelected,
  runBatchOperation,
  runWithConcurrencyLimit,
  selectAllState,
  selectableState,
  selectedActionCount,
  summarizeBatch,
  toggleGroupSelectAll,
  toggleSelectAll,
  toggleSelection,
} from '../web/src/sidebar-batch.ts';

/**
 * Batch rules (docs §3.11). Ported from WorkBuddy's `getSelectableState` / `selectAllState` /
 * `runBatchOperation`, with one deliberate deviation that these tests pin down: `pending` is
 * selectable here because it means "never ran", not "queued".
 */

const task = (id, status = 'completed') => ({ id, status });

test('a settled task is selectable', () => {
  for (const status of ['completed', 'failed']) {
    const state = selectableState(task('a', status));
    assert.equal(state.selectable, true);
    assert.equal(state.reason, null);
  }
});

test('worked-on and never-run tasks are both selectable', () => {
  // The deviation from WorkBuddy: `pending` here is "created but not yet used", so it must still
  // be deletable. A task that is genuinely running is caught by `isRunning`, not by its status.
  assert.equal(selectableState(task('a', 'pending')).selectable, true);
});

test('running tasks are rejected with the running copy', () => {
  for (const status of ['working', 'planning']) {
    const state = selectableState(task('a', status));
    assert.equal(state.selectable, false);
    assert.equal(state.reason, BATCH_DISABLED_RUNNING);
  }
});

test('the live run map overrides a stale persisted status', () => {
  // The store may still say `completed` for the split second a new turn is starting.
  const state = selectableState(task('a', 'completed'), true);
  assert.equal(state.selectable, false);
  assert.equal(state.reason, BATCH_DISABLED_RUNNING);
  assert.deepEqual([...collectSelectableIds([task('a', 'completed')], () => true)], []);
});

test('status matching is case-insensitive and tolerates junk', () => {
  assert.equal(selectableState(task('a', 'WORKING')).selectable, false);
  // An unknown status normalizes to `pending`, which is selectable.
  assert.equal(selectableState({ id: 'a', status: 'weird' }).selectable, true);
});

test('collect keeps list order and skips running rows', () => {
  const sessions = [task('a', 'completed'), task('b', 'working'), task('c', 'failed')];
  assert.deepEqual([...collectSelectableIds(sessions)], ['a', 'c']);
});

test('toggle adds then removes without mutating the input', () => {
  const original = new Set(['a']);
  const added = toggleSelection(original, 'b');
  assert.deepEqual([...added], ['a', 'b']);
  assert.deepEqual([...original], ['a'], '输入集合不能被修改');
  assert.deepEqual([...toggleSelection(added, 'b')], ['a']);
});

test('effective selection drops rows that stopped being actionable', () => {
  const selected = new Set(['a', 'b', 'c']);
  const allowed = new Set(['a', 'c']);
  assert.deepEqual([...filterEffectiveSelection(selected, allowed)], ['a', 'c']);
});

test('select-all requires every row, so one running task keeps it indeterminate', () => {
  const sessions = [task('a', 'completed'), task('b', 'working')];
  const all = new Set(['a']);
  const state = selectAllState(sessions, all);
  assert.equal(state.allSelected, false);
  assert.equal(state.indeterminate, true, '有运行中的任务时不能显示为全选');

  // Everything selectable picked, but `b` can never be: still not "all".
  assert.equal(selectAllState(sessions, new Set(['a', 'b'])).allSelected, false);
});

test('select-all reports fully selected only when nothing is excluded', () => {
  const sessions = [task('a'), task('b')];
  assert.deepEqual(selectAllState(sessions, new Set(['a', 'b'])), {
    allSelected: true,
    indeterminate: false,
  });
  assert.deepEqual(selectAllState(sessions, new Set()), { allSelected: false, indeterminate: false });
});

test('select-all is inert when no row is selectable', () => {
  const sessions = [task('a', 'working')];
  assert.deepEqual(selectAllState(sessions, new Set()), { allSelected: false, indeterminate: false });
  assert.deepEqual([...toggleSelectAll(sessions, new Set(['x']))], ['x'], '不应改动已有选择');
});

test('toggleSelectAll fills the actionable set, then clears it', () => {
  const sessions = [task('a'), task('b', 'working'), task('c')];
  const filled = toggleSelectAll(sessions, new Set());
  assert.deepEqual([...filled], ['a', 'c']);
  assert.deepEqual([...toggleSelectAll(sessions, filled)], []);
});

test('group select only touches that group', () => {
  const group = [task('a'), task('b')];
  const selected = new Set(['other']);
  const added = toggleGroupSelectAll(group, selected);
  assert.deepEqual([...added].sort(), ['a', 'b', 'other']);
  assert.deepEqual([...toggleGroupSelectAll(group, added)].sort(), ['other']);
});

test('group header hides when the group has nothing selectable', () => {
  assert.deepEqual(groupSelectState([task('a', 'working')], new Set()), {
    selectable: false,
    allSelected: false,
    indeterminate: false,
  });
  assert.equal(groupSelectState([task('a')], new Set(['a'])).allSelected, true);
});

test('selectedActionCount ignores rows that cannot run now', () => {
  const sessions = [task('a'), task('b', 'working')];
  assert.equal(selectedActionCount(sessions, new Set(['a', 'b'])), 1);
});

test('concurrency limiter never exceeds its width', async () => {
  let live = 0;
  let peak = 0;
  const items = Array.from({ length: 12 }, (_, i) => i);
  const out = await runWithConcurrencyLimit(items, 3, async (item) => {
    live += 1;
    peak = Math.max(peak, live);
    await new Promise((resolve) => setTimeout(resolve, 2));
    live -= 1;
    return item * 2;
  });
  assert.equal(peak, 3);
  assert.deepEqual(out, items.map((i) => i * 2));
});

test('an aborted batch leaves the tail unstarted, not failed', async () => {
  const controller = new AbortController();
  const started = [];
  const result = await runBatchOperation({
    action: 'delete',
    sessions: Array.from({ length: 10 }, (_, i) => ({ id: `t${i}` })),
    concurrency: 1,
    signal: controller.signal,
    worker: async (session) => {
      started.push(session.id);
      if (started.length === 3) controller.abort();
      return { success: true };
    },
  });

  assert.deepEqual(result.successIds, ['t0', 't1', 't2']);
  assert.deepEqual(result.cancelledIds, ['t3', 't4', 't5', 't6', 't7', 't8', 't9']);
  assert.deepEqual(result.failedIds, [], '未开始的任务不能算作失败');
  assert.equal(result.totalCount, 10);
});

test('one thrown task fails alone and the rest still run', async () => {
  const result = await runBatchOperation({
    action: 'archive',
    sessions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    worker: async (session) => {
      if (session.id === 'b') throw new Error('boom');
      return { success: true };
    },
  });
  assert.deepEqual(result.successIds.sort(), ['a', 'c']);
  assert.deepEqual(result.failedIds, ['b']);
});

test('progress counts every finished task once', async () => {
  const seen = [];
  await runBatchOperation({
    action: 'delete',
    sessions: [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
    concurrency: 1,
    onProgress: (done, total) => seen.push(`${done}/${total}`),
    worker: async () => ({ success: true }),
  });
  assert.deepEqual(seen, ['1/3', '2/3', '3/3']);
});

test('an empty batch is an error, not a no-op toast', async () => {
  await assert.rejects(
    () =>
      runBatchOperation({
        action: 'delete',
        sessions: [],
        worker: async () => ({ success: true }),
      }),
    (error) => error.message === BATCH_EMPTY_ERROR,
  );
});

test('action concurrency defaults match WorkBuddy', () => {
  assert.equal(BATCH_CONCURRENCY.delete, 3);
  assert.equal(BATCH_CONCURRENCY.archive, 5);
});

test('toast copy follows cancelled → all-failed → partial → success', () => {
  assert.equal(summarizeBatch({ action: 'delete', totalCount: 3, successIds: ['a'], failedIds: [], cancelledIds: ['b', 'c'] }, true).tone, 'info');

  const allFailed = summarizeBatch({ action: 'delete', totalCount: 2, successIds: [], failedIds: ['a', 'b'], cancelledIds: [] }, false);
  assert.equal(allFailed.tone, 'error');
  assert.equal(allFailed.message, '操作失败，请稍后重试');

  const partial = summarizeBatch({ action: 'archive', totalCount: 3, successIds: ['a'], failedIds: ['b'], cancelledIds: ['c'] }, false);
  assert.equal(partial.tone, 'warning');
  assert.equal(partial.message, '已归档 1 项，1 项失败');

  const done = summarizeBatch({ action: 'delete', totalCount: 2, successIds: ['a', 'b'], failedIds: [], cancelledIds: [] }, false);
  assert.equal(done.tone, 'success');
  assert.equal(done.message, '已删除 2 项任务');
});

test('archive success points at a place that exists in this app', () => {
  const message = summarizeBatch(
    { action: 'archive', totalCount: 1, successIds: ['a'], failedIds: [], cancelledIds: [] },
    false,
  ).message;
  assert.ok(message.includes('已归档的任务'), '必须指向本应用里真实存在的入口');
  assert.ok(!message.includes('系统设置'), '不能照抄 WorkBuddy 的设置路径');
});
