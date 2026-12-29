import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collapse, highlightRanges, lower, matchRanges, normalize, searchTasks, SEARCH_LIMIT } from '../web/src/sidebar-search.ts';

const project = (id, name) => ({
  id,
  name,
  path: `C:/repo/${id}`,
  folders: [],
  pinned: false,
  pinOrder: null,
  sortOrder: 0,
  sourceKind: 'user',
  lastActivityAt: '2026-01-01T00:00:00.000Z',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const task = (id, title, overrides = {}) => ({
  id,
  title,
  projectId: 'g1',
  harnessId: 'mock',
  model: null,
  needsContext: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  messages: [],
  pinned: false,
  pinOrder: null,
  archivedAt: null,
  cwd: null,
  worktree: null,
  ...overrides,
});

const projects = [project('g1', 'openbuddy'), project('g2', 'quote_server')];

test('search matches titles case-insensitively', () => {
  const result = searchTasks('MIGRATE', [task('a', 'Migrate the store')], projects);
  assert.equal(result.total, 1);
  assert.equal(result.hits[0].session.id, 'a');
});

test('search requires every word but not in order', () => {
  const sessions = [task('a', '迁移脚本与备份策略'), task('b', '迁移脚本')];
  assert.equal(searchTasks('备份 迁移', sessions, projects).total, 1);
  assert.equal(searchTasks('迁移 备份', sessions, projects).hits[0].session.id, 'a');
});

test('search only looks at titles, never message bodies', () => {
  // Searching message content would stall typing on long sessions and produce hits whose title
  // gives no clue why they matched.
  const sessions = [
    task('a', '无关标题', { messages: [{ id: 'm1', role: 'user', content: '搜索关键词 inside body' }] }),
  ];
  assert.equal(searchTasks('搜索关键词', sessions, projects).total, 0);
});

test('an earlier match outranks a more recent one', () => {
  const sessions = [
    // Match at index 0 but old, versus a match at index 3 that is newer.
    task('prefixed', 'aaa old', { updatedAt: '2026-01-01T00:00:00.000Z' }),
    task('later', 'xx aaa newer', { updatedAt: '2026-06-01T00:00:00.000Z' }),
  ];
  const hits = searchTasks('aaa', sessions, projects).hits.map((h) => h.session.id);
  // Position wins over recency: a task literally prefixed by the query is the better answer.
  assert.deepEqual(hits, ['prefixed', 'later']);
});

test('equal match positions fall back to recency', () => {
  const sessions = [
    task('old', 'aaa older', { updatedAt: '2026-01-01T00:00:00.000Z' }),
    task('new', 'aaa newer', { updatedAt: '2026-06-01T00:00:00.000Z' }),
  ];
  const hits = searchTasks('aaa', sessions, projects).hits.map((h) => h.session.id);
  assert.deepEqual(hits, ['new', 'old']);
});

test('an empty query falls back to recent tasks so the dialog is never blank', () => {
  const sessions = [
    task('old', 'old task', { updatedAt: '2026-01-01T00:00:00.000Z' }),
    task('new', 'new task', { updatedAt: '2026-06-01T00:00:00.000Z' }),
  ];
  const result = searchTasks('', sessions, projects);
  assert.equal(result.total, 2);
  assert.deepEqual(result.hits.map((h) => h.session.id), ['new', 'old']);
  assert.deepEqual(result.hits[0].ranges, []);
});

test('hits carry the group name, and ungrouped tasks report null', () => {
  const sessions = [task('a', 'grouped task'), task('b', 'loose task', { projectId: null })];
  const result = searchTasks('task', sessions, projects);
  const byId = new Map(result.hits.map((h) => [h.session.id, h.groupName]));
  assert.equal(byId.get('a'), 'openbuddy');
  assert.equal(byId.get('b'), null);
});

test('a dangling projectId reports null instead of a fake group name', () => {
  const sessions = [task('a', 'orphan task', { projectId: 'gone' })];
  assert.equal(searchTasks('orphan', sessions, projects).hits[0].groupName, null);
});

test('archived and temporary tasks are never returned', () => {
  const sessions = [
    task('archived', 'visible title', { archivedAt: '2026-01-01T00:00:00.000Z' }),
    task('temporary', 'visible title', { temporary: true }),
    task('ok', 'visible title'),
  ];
  const result = searchTasks('visible', sessions, projects);
  assert.deepEqual(result.hits.map((h) => h.session.id), ['ok']);
});

test('results are capped and report truncation', () => {
  const sessions = Array.from({ length: SEARCH_LIMIT + 5 }, (_, i) => task(`t${i}`, `task number ${i}`));
  const result = searchTasks('task', sessions, projects);
  assert.equal(result.hits.length, SEARCH_LIMIT);
  assert.equal(result.total, SEARCH_LIMIT + 5);
  assert.equal(result.truncated, true);
});

test('matchRanges merges overlapping spans from different terms', () => {
  // "ab" and "bc" overlap at the shared "b", so the editor must not emit two adjacent spans.
  const ranges = matchRanges('abcd', ['ab', 'bc']);
  assert.deepEqual(ranges, [[0, 3]]);
});

test('matchRanges finds repeated occurrences', () => {
  const ranges = matchRanges('aaa', ['a']);
  assert.deepEqual(ranges, [[0, 3]]);
});

test('matchRanges reports every separate hit of one term', () => {
  const ranges = matchRanges('foo bar foo', ['foo']);
  assert.deepEqual(ranges, [
    [0, 3],
    [8, 11],
  ]);
});

test('normalize collapses whitespace so ranges line up with what is rendered', () => {
  assert.equal(normalize('  Foo   Bar  '), 'foo bar');
  assert.equal(normalize(undefined), '');
});

/**
 * Regression: the result row used to render `normalize(title)`, which lowercases. Searching for
 * `MIGRATE` therefore displayed `migrate the store` — the match worked but the title was visibly
 * rewritten, and the row no longer showed what the task is actually called.
 *
 * Highlight ranges must index into the whitespace-collapsed original (`collapse`), and the
 * renderer must slice that same string.
 */
test('highlight ranges keep the original case of the title', () => {
  assert.equal(collapse('  Foo   Bar  '), 'Foo Bar', 'collapse trims and folds whitespace only');
  assert.equal(lower('FooBar'), 'foobar');

  const sessions = [task('c1', 'Migrate the Store')];
  const { hits } = searchTasks('MIGRATE', sessions, projects);
  assert.equal(hits.length, 1);

  // The displayed text comes from `collapse(title)`, so it still reads "Migrate the Store".
  const display = collapse(hits[0].session.title);
  assert.equal(display, 'Migrate the Store');

  // And slicing the display by the returned ranges highlights exactly the matched words.
  const highlighted = hits[0].ranges.map(([start, end]) => display.slice(start, end));
  assert.deepEqual(highlighted, ['Migrate'], 'the range lands on the original-cased word');
});

test('a title whose case folding changes its length is not mis-highlighted', () => {
  // `İ`.toLowerCase() is two code units, so indices computed on the folded string would drift.
  // Falling back to "no highlight" is correct; highlighting the wrong characters is not.
  assert.deepEqual(highlightRanges('İstanbul', ['stan']), []);
  // Ordinary titles still highlight normally.
  assert.deepEqual(highlightRanges('Istanbul', ['stan']), [[1, 5]]);
});

test('matching is robust against a title with regex-special characters', () => {
  // Terms are used with indexOf, not RegExp, so punctuation must not throw.
  const sessions = [task('a', 'fix (a+b) [x] *y*')];
  assert.equal(searchTasks('(a+b)', sessions, projects).total, 1);
  assert.equal(searchTasks('[x]', sessions, projects).total, 1);
});
