import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_SECTION_ORDER,
  REORDERABLE_SECTIONS,
  dropPosition,
  isReorderableSection,
  isSameSectionOrder,
  moveSection,
  normalizeSectionOrder,
  reorderOnDrop,
} from '../web/src/sidebar-sections-order.ts';

test('pinned is excluded from the reorderable set', () => {
  // WorkBuddy: isMainSectionId accepts only tasks/space, so `pinned` never enters sectionOrder.
  assert.deepEqual([...REORDERABLE_SECTIONS], ['recent', 'groups']);
  assert.equal(isReorderableSection('pinned'), false);
  assert.equal(isReorderableSection('recent'), true);
  assert.equal(isReorderableSection('groups'), true);
  assert.equal(isReorderableSection('tasks'), false); // WorkBuddy's id, not ours
});

test('the default order is pinned first, then tasks/space', () => {
  assert.deepEqual([...DEFAULT_SECTION_ORDER], ['pinned', 'recent', 'groups']);
  assert.deepEqual(normalizeSectionOrder(undefined), ['pinned', 'recent', 'groups']);
  assert.deepEqual(normalizeSectionOrder([]), ['pinned', 'recent', 'groups']);
});

test('normalize keeps a valid order and pins the fixed header on top', () => {
  assert.deepEqual(normalizeSectionOrder(['groups', 'recent']), ['pinned', 'groups', 'recent']);
  // A stored 'pinned' is accepted but cannot move: it is always re-attached first.
  assert.deepEqual(normalizeSectionOrder(['groups', 'pinned', 'recent']), ['pinned', 'groups', 'recent']);
});

test('normalize drops duplicates and unknown keys instead of merging them', () => {
  assert.deepEqual(
    normalizeSectionOrder(['groups', 'groups', 'bogus', 'recent', null, 42]),
    ['pinned', 'groups', 'recent'],
  );
});

test('normalize appends missing sections so none can disappear', () => {
  // A stale value that only knows one section must not hide the other.
  assert.deepEqual(normalizeSectionOrder(['groups']), ['pinned', 'groups', 'recent']);
  assert.deepEqual(normalizeSectionOrder(['recent']), ['pinned', 'recent', 'groups']);
});

test('isSameSectionOrder compares positionally', () => {
  assert.equal(isSameSectionOrder(['pinned', 'recent', 'groups'], ['pinned', 'recent', 'groups']), true);
  assert.equal(isSameSectionOrder(['pinned', 'recent', 'groups'], ['pinned', 'groups', 'recent']), false);
  assert.equal(isSameSectionOrder(['pinned', 'recent'], ['pinned', 'recent', 'groups']), false);
});

test('moveSection inserts before a target', () => {
  assert.deepEqual(moveSection(['pinned', 'recent', 'groups'], 'groups', 'recent'), ['pinned', 'groups', 'recent']);
  assert.deepEqual(moveSection(['pinned', 'groups', 'recent'], 'groups', 'recent'), ['pinned', 'groups', 'recent']);
});

test('moveSection with a null target appends', () => {
  assert.deepEqual(moveSection(['pinned', 'recent', 'groups'], 'recent', null), ['pinned', 'groups', 'recent']);
});

test('moveSection returns the order unchanged for forbidden moves', () => {
  const base = ['pinned', 'recent', 'groups'];
  // Dragging the fixed header.
  assert.deepEqual(moveSection(base, 'pinned', 'groups'), base);
  // Dropping onto the fixed header.
  assert.deepEqual(moveSection(base, 'groups', 'pinned'), base);
  // Dropping on itself.
  assert.deepEqual(moveSection(base, 'recent', 'recent'), base);
});

test('moveSection is idempotent when the target position is already correct', () => {
  const once = moveSection(['pinned', 'recent', 'groups'], 'groups', 'recent');
  const twice = moveSection(once, 'groups', 'recent');
  assert.deepEqual(twice, once);
});

test('dropPosition splits the header at its midpoint', () => {
  const rect = { top: 100, bottom: 140 };
  assert.equal(dropPosition(100, rect), 'before');
  assert.equal(dropPosition(119, rect), 'before');
  assert.equal(dropPosition(120, rect), 'after');
  assert.equal(dropPosition(139, rect), 'after');
});

test('reorderOnDrop honours the before/after half', () => {
  const base = ['pinned', 'recent', 'groups'];
  // Dropping "groups" on the top half of "recent" puts it first.
  assert.deepEqual(reorderOnDrop(base, 'groups', 'recent', 'before'), ['pinned', 'groups', 'recent']);
  // Dropping it on the bottom half of "recent" leaves it second.
  assert.deepEqual(reorderOnDrop(base, 'groups', 'recent', 'after'), ['pinned', 'recent', 'groups']);
});

test('reorderOnDrop rejects the fixed header in both roles', () => {
  const base = ['pinned', 'recent', 'groups'];
  assert.deepEqual(reorderOnDrop(base, 'pinned', 'groups', 'before'), base);
  assert.deepEqual(reorderOnDrop(base, 'groups', 'pinned', 'after'), base);
  assert.deepEqual(reorderOnDrop(base, 'recent', 'recent', 'after'), base);
});

test('round trip: reordering twice returns to the original', () => {
  const base = ['pinned', 'recent', 'groups'];
  const swapped = reorderOnDrop(base, 'groups', 'recent', 'before');
  assert.deepEqual(swapped, ['pinned', 'groups', 'recent']);
  const back = reorderOnDrop(swapped, 'groups', 'recent', 'after');
  assert.deepEqual(back, base);
});
