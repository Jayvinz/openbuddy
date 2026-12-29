import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HOVER_CARD_COPY,
  buildHoverCard,
  formatHoverTimestamp,
  hoverTimestamp,
} from '../web/src/task-hover-card.ts';

/**
 * Sidebar hover card (docs §3.13). Ported from WorkBuddy's `TaskHoverCard`.
 *
 * The rules worth pinning, because a plausible-looking implementation gets each one wrong:
 * 1. Group and workspace share **one** row, group winning (`De || Ee`).
 * 2. `taskHoverCard.workspace` is a dead key — the group row has no 「所属分组：」 prefix.
 * 3. The time is absolute, not relative.
 */

const NOW = new Date('2026-12-28T21:30:00+08:00').getTime();
const task = (over = {}) => ({
  title: '重构侧栏',
  updatedAt: '2026-12-28T13:00:00.000Z',
  createdAt: '2026-12-01T02:00:00.000Z',
  ...over,
});

test('copy matches the taskHoverCard.* keys', () => {
  assert.equal(HOVER_CARD_COPY.localTask, '本地电脑');
  assert.equal(HOVER_CARD_COPY.updatedAt, '更新于 {time}');
});

test('group and workspace share one row, and the group wins', () => {
  const both = buildHoverCard(task(), { groupName: '有失败的组', workspaceName: 'D:\\code\\x', now: NOW });
  const groupRows = both.rows.filter((r) => r.kind === 'group');
  // One row, not two — this is the part an obvious implementation gets wrong.
  assert.equal(groupRows.length, 1);
  assert.equal(groupRows[0].text, '有失败的组');

  const onlyWorkspace = buildHoverCard(task(), { workspaceName: 'D:\\code\\x', now: NOW });
  assert.deepEqual(onlyWorkspace.rows.filter((r) => r.kind === 'group'), [
    { kind: 'group', text: 'D:\\code\\x' },
  ]);
});

test('the group row carries the bare name, not the dead 「所属分组：」 prefix', () => {
  // `taskHoverCard.workspace` exists in every locale bundle and is referenced by no code; using it
  // would put a label on a row WorkBuddy renders bare.
  const card = buildHoverCard(task(), { groupName: '审批流', now: NOW });
  const text = card.rows.find((r) => r.kind === 'group')?.text ?? '';
  assert.equal(text, '审批流');
  assert.ok(!text.includes('所属分组'));
});

test('no group and no workspace means no group row at all', () => {
  const card = buildHoverCard(task(), { now: NOW });
  assert.equal(card.rows.some((r) => r.kind === 'group'), false);
  // Location and time still render, so the card is never empty.
  assert.deepEqual(
    card.rows.map((r) => r.kind),
    ['location', 'time'],
  );
});

test('the location row is always the local label', () => {
  const card = buildHoverCard(task(), { now: NOW });
  assert.equal(card.rows[0].kind, 'location');
  assert.equal(card.rows[0].text, '本地电脑');
});

test('the time row is absolute, not relative', () => {
  const card = buildHoverCard(task(), { now: NOW });
  const time = card.rows.find((r) => r.kind === 'time');
  assert.ok(time);
  // No 「前」 suffix — a hover card answers "when", and "3 小时前" cannot be acted on.
  assert.ok(!time.text.includes('前'));
  assert.match(time.text, /^更新于 /);
});

test('a same-day timestamp renders as HH:mm; an older one carries the date', () => {
  // 2026-12-28 13:00Z is 21:00 in +08:00 — same day as NOW.
  const sameDay = formatHoverTimestamp('2026-12-28T13:00:00.000Z', NOW);
  assert.equal(sameDay, '21:00');

  const older = formatHoverTimestamp('2026-12-20T13:00:00.000Z', NOW);
  assert.ok(older.length > 0);
  // A date, not a clock time: the reader needs "when", not "what time that day".
  assert.ok(!/^\d{2}:\d{2}$/.test(older));

  // A different year keeps the year, or the date is ambiguous.
  const lastYear = formatHoverTimestamp('2025-12-20T13:00:00.000Z', NOW);
  assert.match(lastYear, /2025/);
});

test('an unusable timestamp drops the row instead of rendering「更新于 」', () => {
  for (const bad of [undefined, null, '', 'not-a-date', 0]) {
    assert.equal(formatHoverTimestamp(bad, NOW), '');
  }
  const card = buildHoverCard(task({ updatedAt: '', createdAt: '' }), { now: NOW });
  assert.equal(card.rows.some((r) => r.kind === 'time'), false);
});

test('updatedAt beats createdAt', () => {
  assert.equal(
    hoverTimestamp({ updatedAt: '2026-12-28T13:00:00.000Z', createdAt: '2026-12-01T02:00:00.000Z' }),
    '2026-12-28T13:00:00.000Z',
  );
  // A task that only has createdAt still shows a time.
  assert.equal(
    hoverTimestamp({ updatedAt: '', createdAt: '2026-12-01T02:00:00.000Z' }),
    '2026-12-01T02:00:00.000Z',
  );
});

test('the title is passed through unchanged', () => {
  const card = buildHoverCard(task({ title: '一个很长很长的任务名称' }), { now: NOW });
  assert.equal(card.title, '一个很长很长的任务名称');
});
