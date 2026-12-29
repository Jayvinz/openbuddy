import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DAY_MS,
  EMPTY_FILTER,
  activityTime,
  dateStartFor,
  describeFilter,
  filterTasks,
  hasFilter,
  matchesFilter,
  normalizeStatus,
  statusBuckets,
  toggleDate,
  toggleStatus,
} from '../web/src/sidebar-filter.ts';

const NOW = new Date('2026-12-28T20:00:00+08:00').getTime();

const task = (id, status, updatedAt, extra = {}) => ({
  id,
  projectId: null,
  title: id,
  status,
  harnessId: 'mock',
  model: null,
  needsContext: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt,
  messages: [],
  ...extra,
});

const ids = (list) => list.map((s) => s.id);

/* ---------- status normalization ---------- */

test('terminated / error / stopped all collapse into failed', () => {
  assert.equal(normalizeStatus('terminated'), 'failed');
  assert.equal(normalizeStatus('error'), 'failed');
  assert.equal(normalizeStatus('stopped'), 'failed');
  assert.equal(normalizeStatus('FAILED'), 'failed');
});

test('running and connecting collapse into working', () => {
  assert.equal(normalizeStatus('running'), 'working');
  assert.equal(normalizeStatus('connecting'), 'working');
  assert.equal(normalizeStatus('working'), 'working');
});

test('an unknown or missing status reads as pending', () => {
  assert.equal(normalizeStatus(undefined), 'pending');
  assert.equal(normalizeStatus(''), 'pending');
  assert.equal(normalizeStatus('weird'), 'weird');
});

/* ---------- the "working" family (the subtle one) ---------- */

test('selecting 进行中 also matches running / connecting / planning tasks', () => {
  // This is the rule that is easy to get wrong: a literal `running` task must appear under
  // 「进行中」, otherwise the filter hides exactly the tasks that are actually running.
  assert.ok(statusBuckets('running').has('working'));
  assert.ok(statusBuckets('connecting').has('working'));
  assert.ok(statusBuckets('planning').has('working'));
  assert.ok(statusBuckets('working').has('working'));

  const list = [
    task('a', 'working', '2026-12-28T10:00:00.000Z'),
    task('b', 'running', '2026-12-28T10:00:00.000Z'),
    task('c', 'connecting', '2026-12-28T10:00:00.000Z'),
    task('d', 'planning', '2026-12-28T10:00:00.000Z'),
    task('e', 'completed', '2026-12-28T10:00:00.000Z'),
  ];
  const out = filterTasks(list, { status: 'working', date: null }, NOW);
  assert.deepEqual(ids(out), ['a', 'b', 'c', 'd']);
});

test('planning is reachable from both 进行中 and 规划中', () => {
  const buckets = statusBuckets('planning');
  assert.ok(buckets.has('planning'));
  assert.ok(buckets.has('working'));
});

test('completed / failed / pending do not leak into each other', () => {
  assert.deepEqual([...statusBuckets('completed')], ['completed']);
  assert.deepEqual([...statusBuckets('failed')], ['failed']);
  assert.deepEqual([...statusBuckets('pending')], ['pending']);
});

test('a terminated task is filtered as failed', () => {
  const list = [task('a', 'terminated', '2026-12-28T10:00:00.000Z')];
  assert.equal(filterTasks(list, { status: 'failed', date: null }, NOW).length, 1);
  assert.equal(filterTasks(list, { status: 'completed', date: null }, NOW).length, 0);
});

/* ---------- date windows ---------- */

test('今天 starts at local midnight, not UTC midnight', () => {
  const start = dateStartFor('Today', NOW);
  const date = new Date(start);
  assert.equal(date.getHours(), 0);
  assert.equal(date.getMinutes(), 0);
  assert.equal(date.getSeconds(), 0);
  assert.equal(date.getMilliseconds(), 0);
  // Same local day as NOW.
  assert.equal(date.getDate(), new Date(NOW).getDate());
});

test('最近 7 / 30 天 are rolling windows from now, not from midnight', () => {
  // A midnight-anchored window would be strictly earlier than `now - 7 days`.
  assert.equal(dateStartFor('Last 7 days', NOW), NOW - 7 * DAY_MS);
  assert.equal(dateStartFor('Last 30 days', NOW), NOW - 30 * DAY_MS);
  assert.equal(dateStartFor(null, NOW), null);
});

test('the date filter reads updatedAt, so a newly used old task counts as 今天', () => {
  const today = new Date('2026-12-28T09:00:00+08:00').toISOString();
  const list = [
    // Created in January, touched today: it must show up under 今天.
    task('old-but-active', 'completed', today),
    // Updated 3 days ago.
    task('recent', 'completed', new Date(NOW - 3 * DAY_MS).toISOString()),
    task('stale', 'completed', new Date(NOW - 10 * DAY_MS).toISOString()),
  ];
  assert.deepEqual(ids(filterTasks(list, { status: null, date: 'Today' }, NOW)), ['old-but-active']);
  assert.deepEqual(ids(filterTasks(list, { status: null, date: 'Last 7 days' }, NOW)), ['old-but-active', 'recent']);
  assert.deepEqual(ids(filterTasks(list, { status: null, date: 'Last 30 days' }, NOW)), [
    'old-but-active',
    'recent',
    'stale',
  ]);
});

test('a task with no usable timestamp is excluded by any date bound', () => {
  // No updatedAt falls back to createdAt; when neither is usable the task has no time at all.
  const list = [
    task('no-time', 'completed', null, { createdAt: null }),
    task('bad-time', 'completed', 'not-a-date', { createdAt: null }),
  ];
  assert.equal(activityTime(list[0]), 0);
  assert.equal(activityTime(list[1]), 0);
  assert.equal(filterTasks(list, { status: null, date: 'Last 30 days' }, NOW).length, 0);
  // Without a date bound it still appears: no reason to hide it.
  assert.equal(filterTasks(list, { status: null, date: null }, NOW).length, 2);
});

test('a task missing updatedAt falls back to createdAt rather than being dropped', () => {
  const recentCreated = task('created-today', 'completed', null, {
    createdAt: new Date(NOW - 3600_000).toISOString(),
  });
  assert.equal(activityTime(recentCreated) > 0, true);
  assert.equal(filterTasks([recentCreated], { status: null, date: 'Today' }, NOW).length, 1);
});

/* ---------- combination + passthrough ---------- */

test('status and date combine with AND', () => {
  const list = [
    task('a', 'working', new Date(NOW - DAY_MS).toISOString()),
    task('b', 'working', new Date(NOW - 20 * DAY_MS).toISOString()),
    task('c', 'completed', new Date(NOW - DAY_MS).toISOString()),
  ];
  assert.deepEqual(ids(filterTasks(list, { status: 'working', date: 'Last 7 days' }, NOW)), ['a']);
});

test('an empty filter returns the list untouched (same reference, no copy)', () => {
  const list = [task('a', 'completed', new Date(NOW).toISOString())];
  assert.equal(filterTasks(list, EMPTY_FILTER, NOW), list);
  assert.equal(hasFilter(EMPTY_FILTER), false);
  assert.equal(matchesFilter(list[0], EMPTY_FILTER, NOW), true);
});

/* ---------- menu interaction ---------- */

test('picking the active status again clears it (single-select with escape)', () => {
  let filter = toggleStatus(EMPTY_FILTER, 'working');
  assert.equal(filter.status, 'working');
  // Selecting a different one replaces rather than accumulates.
  filter = toggleStatus(filter, 'failed');
  assert.equal(filter.status, 'failed');
  // Clicking the active one clears.
  filter = toggleStatus(filter, 'failed');
  assert.equal(filter.status, null);
  // The explicit「全部状态」row clears too.
  assert.equal(toggleStatus({ status: 'working', date: null }, null).status, null);
});

test('date toggles the same way and does not touch the status', () => {
  const base = { status: 'working', date: null };
  const withDate = toggleDate(base, 'Today');
  assert.deepEqual(withDate, { status: 'working', date: 'Today' });
  assert.deepEqual(toggleDate(withDate, 'Today'), { status: 'working', date: null });
  assert.deepEqual(toggleDate(withDate, 'Last 7 days').status, 'working');
});

test('describeFilter produces the trigger tooltip', () => {
  assert.equal(describeFilter(EMPTY_FILTER), '');
  assert.equal(describeFilter({ status: 'working', date: null }), '进行中');
  assert.equal(describeFilter({ status: null, date: 'Last 7 days' }), '最近 7 天');
  assert.equal(describeFilter({ status: 'failed', date: 'Today' }), '失败 · 今天');
});
