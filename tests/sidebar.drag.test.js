import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edgePosition, pinnedKey, resolveDrop } from '../web/src/sidebar-drag.ts';

const BASE = {
  groupOrder: ['g1', 'g2', 'g3'],
  pinnedKeys: ['task:t1', 'group:g1', 'task:t2'],
  groupSortMode: 'manual',
  taskProjectId: 'g1',
  isPinned: false,
};

const drop = (payload, target, overrides = {}) => resolveDrop(payload, target, { ...BASE, ...overrides });

test('a task dropped on a group body joins it', () => {
  const action = drop({ kind: 'task', id: 't9' }, { type: 'group-body', projectId: 'g2' });
  assert.deepEqual(action, { type: 'move-task', sessionId: 't9', projectId: 'g2' });
});

test('dropping a task on a group edge still means "join", because tasks have no manual order', () => {
  // Tasks are always sorted by activity, so an insertion point would be a lie. Both edges must
  // therefore behave like the body.
  for (const position of ['before', 'after']) {
    const action = drop({ kind: 'task', id: 't9' }, { type: 'group-edge', projectId: 'g3', position });
    assert.deepEqual(action, { type: 'move-task', sessionId: 't9', projectId: 'g3' });
  }
});

test('dragging a task onto "recent" detaches it', () => {
  const action = drop({ kind: 'task', id: 't9' }, { type: 'section', section: 'recent' }, { taskProjectId: 'g1' });
  assert.deepEqual(action, { type: 'move-task', sessionId: 't9', projectId: null });
});

test('dragging an already-ungrouped task onto "recent" is a no-op', () => {
  // Otherwise every stray drop would re-stamp the task and reshuffle "recent".
  const action = drop({ kind: 'task', id: 't9' }, { type: 'section', section: 'recent' }, { taskProjectId: null });
  assert.equal(action.type, 'noop');
});

test('a group cannot be dropped onto "recent"', () => {
  const action = drop({ kind: 'group', id: 'g1' }, { type: 'section', section: 'recent' });
  assert.equal(action.type, 'noop');
});

test('a group drag is refused in updatedAt mode and asks for the guide', () => {
  const action = drop(
    { kind: 'group', id: 'g1' },
    { type: 'group-edge', projectId: 'g3', position: 'after' },
    { groupSortMode: 'updatedAt' },
  );
  assert.deepEqual(action, { type: 'blocked', reason: 'sort-mode' });
});

test('a group drag in manual mode reorders relative to the target edge', () => {
  // Dropping g1 *after* g2 is a real move: the list becomes g2, g1, g3.
  const after = drop({ kind: 'group', id: 'g1' }, { type: 'group-edge', projectId: 'g2', position: 'after' });
  assert.deepEqual(after, { type: 'reorder-groups', order: ['g2', 'g1', 'g3'] });

  // Moving the first group to the very end.
  const ontoLast = drop({ kind: 'group', id: 'g1' }, { type: 'group-edge', projectId: 'g3', position: 'after' });
  assert.deepEqual(ontoLast, { type: 'reorder-groups', order: ['g2', 'g3', 'g1'] });

  // Moving a middle group up.
  const up = drop({ kind: 'group', id: 'g3' }, { type: 'group-edge', projectId: 'g1', position: 'before' });
  assert.deepEqual(up, { type: 'reorder-groups', order: ['g3', 'g1', 'g2'] });
});

test('a group dropped where it already sits does not write', () => {
  // g1 already precedes g2, so "before g2" must not produce a write that would restamp the
  // list and shuffle it for no reason.
  const action = drop({ kind: 'group', id: 'g1' }, { type: 'group-edge', projectId: 'g2', position: 'before' });
  assert.equal(action.type, 'noop');
});

test('dropping a group on its own row is a no-op', () => {
  const action = drop({ kind: 'group', id: 'g1' }, { type: 'group-edge', projectId: 'g1', position: 'before' });
  assert.equal(action.type, 'noop');
});

test('dropping a group onto a group body changes nothing (no nesting)', () => {
  const action = drop({ kind: 'group', id: 'g1' }, { type: 'group-body', projectId: 'g2' });
  assert.equal(action.type, 'noop');
});

test('dropping onto the pinned section pins an unpinned item at the end', () => {
  const action = drop({ kind: 'task', id: 't9' }, { type: 'section', section: 'pinned' }, { isPinned: false });
  assert.deepEqual(action, { type: 'pin', kind: 'task', id: 't9', beforeKey: null });
});

test('dropping an already-pinned item onto the pinned section is a no-op', () => {
  const action = drop({ kind: 'task', id: 't1' }, { type: 'section', section: 'pinned' }, { isPinned: true });
  assert.equal(action.type, 'noop');
});

test('dropping onto a pinned row pins "before" that row when the item is not pinned yet', () => {
  const action = drop({ kind: 'group', id: 'g3' }, { type: 'pinned-edge', key: 'task:t1', position: 'after' });
  assert.deepEqual(action, { type: 'pin', kind: 'group', id: 'g3', beforeKey: 'task:t1' });
});

test('re-dropping a pinned item inside the pinned list reorders it', () => {
  const action = drop(
    { kind: 'task', id: 't2' },
    { type: 'pinned-edge', key: 'task:t1', position: 'before' },
    { isPinned: true },
  );
  assert.deepEqual(action, { type: 'reorder-pinned', order: ['task:t2', 'task:t1', 'group:g1'] });
});

test('a pinned item dropped on its own row is a no-op', () => {
  const action = drop(
    { kind: 'task', id: 't1' },
    { type: 'pinned-edge', key: pinnedKey('task', 't1'), position: 'before' },
    { isPinned: true },
  );
  assert.equal(action.type, 'noop');
});

test('edgePosition splits the row in half', () => {
  const rect = { top: 100, height: 40 };
  assert.equal(edgePosition(rect, 110), 'before');
  assert.equal(edgePosition(rect, 120), 'after');
  assert.equal(edgePosition(rect, 119), 'before');
});

test('pinned keys disambiguate identical ids across groups and tasks', () => {
  assert.notEqual(pinnedKey('group', 'x'), pinnedKey('task', 'x'));
});

test('a task dropped on a collapsed group still joins it', () => {
  // A collapsed group renders no body, so the row wrapper has to accept the task itself;
  // otherwise dropping onto a collapsed group would silently do nothing.
  const action = drop({ kind: 'task', id: 't9' }, { type: 'group-body', projectId: 'g3' });
  assert.deepEqual(action, { type: 'move-task', sessionId: 't9', projectId: 'g3' });
});

test('a task already in the target group is not moved again', () => {
  // Re-dropping a task inside its own group must not re-stamp updatedAt, which would jump the
  // task to the top of the list and look like a re-order happened.
  const action = drop({ kind: 'task', id: 't9' }, { type: 'group-body', projectId: 'g1' }, { taskProjectId: 'g1' });
  assert.equal(action.type, 'noop');
});

test('resolveDrop never mutates the order arrays it is given', () => {
  const order = ['g1', 'g2', 'g3'];
  const pinnedKeys = ['task:t1', 'group:g1'];
  resolveDrop(
    { kind: 'group', id: 'g1' },
    { type: 'group-edge', projectId: 'g3', position: 'after' },
    { ...BASE, groupOrder: order, pinnedKeys },
  );
  resolveDrop(
    { kind: 'task', id: 't1' },
    { type: 'pinned-edge', key: 'group:g1', position: 'after' },
    { ...BASE, groupOrder: order, pinnedKeys, isPinned: true },
  );
  assert.deepEqual(order, ['g1', 'g2', 'g3']);
  assert.deepEqual(pinnedKeys, ['task:t1', 'group:g1']);
});
