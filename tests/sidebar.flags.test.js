import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FLAG_PRIORITY,
  FLAG_TOOLTIPS,
  MAX_FAILED_SEEN_IDS,
  PENDING_FLAG_LABEL,
  adaptFlagStatus,
  computeSectionFlag,
  groupFlagDisplay,
  idsForFlag,
  isFailedFlag,
  isPendingFlag,
  isWorkingFlag,
  pickHighestFlag,
  resolveSectionFlagDisplay,
  resolveTaskFlag,
} from '../web/src/sidebar-flags.ts';

/**
 * Section status flags (docs §3.12). Ported from WorkBuddy's `computeSectionTaskFlags` /
 * `pickHighestFlag` / `resolveSectionStatusDisplay` / `Hr` / `SectionStatusFlagInner`.
 *
 * The rules worth pinning, because guessing gets each of them wrong:
 * 1. Priority is a fixed array, not "most severe wins" — `pending` outranks `failed`.
 * 2. Working tasks live in a parallel bucket, so `flag` and `hasWorking` are independent.
 * 3. `resolveSectionStatusDisplay`'s second argument is a feature flag, **not** the expanded state;
 *    the "hidden while expanded" rule is a separate guard.
 */

const task = (id, status, unread = false) => ({ id, status, unread });

test('priority order is exactly WorkBuddy’s', () => {
  assert.deepEqual([...FLAG_PRIORITY], ['pending', 'failed', 'unread', 'working']);
});

test('pending outranks failed', () => {
  // Surprising but deliberate: an approval request blocks the user right now.
  assert.equal(pickHighestFlag(['failed', 'pending']), 'pending');
  assert.equal(pickHighestFlag(['pending', 'failed']), 'pending');
});

test('failed outranks unread, which outranks working', () => {
  assert.equal(pickHighestFlag(['working', 'unread']), 'unread');
  assert.equal(pickHighestFlag(['unread', 'failed']), 'failed');
  assert.equal(pickHighestFlag(['working']), 'working');
});

test('no flags means no winner', () => {
  assert.equal(pickHighestFlag([]), undefined);
  assert.equal(pickHighestFlag([null, undefined]), undefined);
});

test('status families match the bundle', () => {
  assert.equal(isWorkingFlag('working'), true);
  assert.equal(isWorkingFlag('planning'), true);
  assert.equal(isWorkingFlag('RUNNING'), true);
  assert.equal(isWorkingFlag('completed'), false);

  assert.equal(isPendingFlag('pending'), true);
  assert.equal(isPendingFlag('working'), false);

  assert.equal(isFailedFlag('failed'), true);
  assert.equal(isFailedFlag('error'), true);
  assert.equal(isFailedFlag('terminated'), true);
  assert.equal(isFailedFlag('completed'), false);
});

test('a task raises at most one flag, and failed wins over its own working state', () => {
  // A task cannot be failed and running at once in practice, but the check order must be stable.
  assert.equal(resolveTaskFlag(task('a', 'failed')), 'failed');
  assert.equal(resolveTaskFlag(task('a', 'completed', true)), 'unread');
  assert.equal(resolveTaskFlag(task('a', 'working')), 'working');
  assert.equal(resolveTaskFlag(task('a', 'completed')), null);
});

test('`pending` raises nothing here, because the two products mean different things by it', () => {
  // WorkBuddy: "the agent is blocked waiting for your approval" — hence top priority.
  // OpenBuddy: "created, never run" — the value every new session starts with.
  // Mapping it straight through would badge every freshly created task's group as 「待确认」.
  assert.equal(adaptFlagStatus('pending'), null);
  assert.equal(resolveTaskFlag(task('a', 'pending')), null);

  // A group of brand-new tasks therefore reports nothing at all…
  assert.equal(computeSectionFlag([task('a', 'pending'), task('b', 'pending')]), null);
  // …rather than a 「待确认」 pill.
  assert.equal(groupFlagDisplay([task('a', 'pending')], true), null);

  // Other statuses pass through untouched.
  assert.equal(adaptFlagStatus('WORKING'), 'working');
  assert.equal(adaptFlagStatus(undefined), null);
  assert.equal(adaptFlagStatus(''), null);
  // A blocked status would still work, if OpenBuddy ever grows an approval flow.
  assert.equal(resolveTaskFlag(task('a', 'pending'), new Set(), 'a'), null);
  assert.equal(pickHighestFlag(['pending']), 'pending');
});

test('an acknowledged failure stops raising the flag', () => {
  const seen = new Set(['a']);
  assert.equal(resolveTaskFlag(task('a', 'failed'), seen, 'a'), null);
  // A different task's failure still counts.
  assert.equal(resolveTaskFlag(task('b', 'failed'), seen, 'b'), 'failed');
});

test('aggregate collects ids in list order and keeps working in a parallel bucket', () => {
  const aggregate = computeSectionFlag([
    task('a', 'completed'),
    task('b', 'working'),
    task('c', 'failed'),
  ]);
  assert.ok(aggregate);
  // `failed` outranks `working` for the dominant flag…
  assert.equal(aggregate.flag, 'failed');
  assert.deepEqual(aggregate.orderedIds, ['c']);
  // …but the running task is still tracked separately.
  assert.equal(aggregate.hasWorking, true);
  assert.deepEqual(aggregate.workingIds, ['b']);
});

test('a group of only running tasks reports working as its flag', () => {
  const aggregate = computeSectionFlag([task('a', 'working'), task('b', 'planning')]);
  assert.equal(aggregate.flag, 'working');
  assert.equal(aggregate.hasWorking, true);
  assert.deepEqual(aggregate.workingIds, ['a', 'b']);
});

test('a group with nothing to report yields null, not an empty badge', () => {
  assert.equal(computeSectionFlag([task('a', 'completed'), task('b', 'completed')]), null);
  assert.equal(computeSectionFlag([]), null);
});

test('expanded groups never render a flag', () => {
  // The tasks are visible; a badge would only repeat the rows. This is `Hr`'s `if (!collapsed)`.
  const aggregate = computeSectionFlag([task('a', 'failed')]);
  assert.equal(resolveSectionFlagDisplay(aggregate, false, false), null);
  assert.equal(resolveSectionFlagDisplay(aggregate, false, true), null);
  // …including when the aggregate itself is empty.
  assert.equal(resolveSectionFlagDisplay(null, false, false), null);
});

test('with the unified badge off, the dominant flag is drawn as-is', () => {
  // This is OpenBuddy's path: `unifiedBadgeEnabled` defaults to false, so `hasDot` is irrelevant.
  const failed = computeSectionFlag([task('a', 'failed'), task('b', 'completed')]);
  assert.deepEqual(resolveSectionFlagDisplay(failed, true, false, false), {
    flag: 'failed',
    orderedIds: ['a'],
  });
  assert.deepEqual(resolveSectionFlagDisplay(failed, true, true, false), {
    flag: 'failed',
    orderedIds: ['a'],
  });
});

test('with the unified badge off, running wins only when it is the dominant flag', () => {
  const mixed = computeSectionFlag([task('a', 'failed'), task('b', 'working')]);
  // `failed` still wins — the running task does not override a real flag on the default path.
  assert.deepEqual(resolveSectionFlagDisplay(mixed, true, false, false), {
    flag: 'failed',
    orderedIds: ['a'],
  });

  const onlyWorking = computeSectionFlag([task('a', 'working')]);
  assert.deepEqual(resolveSectionFlagDisplay(onlyWorking, true, false, false), {
    flag: 'working',
    orderedIds: ['a'],
  });
});

test('the unified badge path needs a running task to draw anything', () => {
  // Failed/pending/unread are owned by the badge system there, so no spinner means no flag.
  const failed = computeSectionFlag([task('a', 'failed')]);
  assert.equal(resolveSectionFlagDisplay(failed, true, false, true), null);

  const running = computeSectionFlag([task('a', 'failed'), task('b', 'working')]);
  assert.deepEqual(resolveSectionFlagDisplay(running, true, false, true), {
    flag: 'working',
    orderedIds: ['b'],
  });
  // A dot already claims the header, so the spinner steps aside instead of stacking.
  assert.equal(resolveSectionFlagDisplay(running, true, true, true), null);
});

test('groupFlagDisplay is the same decision in one call', () => {
  const tasks = [task('a', 'failed')];
  assert.deepEqual(groupFlagDisplay(tasks, true), { flag: 'failed', orderedIds: ['a'] });
  assert.equal(groupFlagDisplay(tasks, false), null);
  assert.equal(groupFlagDisplay([], true), null);
});

test('idsForFlag separates working ids from the dominant bucket', () => {
  const aggregate = computeSectionFlag([task('a', 'failed'), task('b', 'working')]);
  assert.deepEqual(idsForFlag(aggregate, 'failed'), ['a']);
  assert.deepEqual(idsForFlag(aggregate, 'working'), ['b']);
  // A flag that is not the dominant one has no ids.
  assert.deepEqual(idsForFlag(aggregate, 'pending'), []);
});

test('tooltips are the verbatim WorkBuddy copy', () => {
  assert.equal(FLAG_TOOLTIPS.pending, '有任务待确认，点击打开');
  assert.equal(FLAG_TOOLTIPS.failed, '有任务失败，点击打开');
  assert.equal(FLAG_TOOLTIPS.unread, '有任务未读，点击打开');
  assert.equal(FLAG_TOOLTIPS.working, '有任务进行中，点击打开');
  // The pill text comes from a different namespace: `taskStatus.pending.tag`.
  assert.equal(PENDING_FLAG_LABEL, '待确认');
});

// ---------------------------------------------------------------------------
// failedSeenIds + unread (docs §3.12.7)
// ---------------------------------------------------------------------------

test('a seen failure stops raising the failed flag', () => {
  const tasks = [task('a', 'failed'), task('b', 'failed')];
  assert.equal(computeSectionFlag(tasks)?.flag, 'failed');
  // Acknowledging only "a" leaves the group failing because "b" is still unseen.
  assert.equal(computeSectionFlag(tasks, new Set(['a']))?.flag, 'failed');
  assert.deepEqual(computeSectionFlag(tasks, new Set(['a']))?.orderedIds, ['b']);
  // Acknowledging both clears it entirely.
  assert.equal(computeSectionFlag(tasks, new Set(['a', 'b'])), null);
});

test('a seen failure falls through to its own unread state', () => {
  // WorkBuddy: `failed-unviewed` needs the failure to be unseen; once seen, the same row is just
  // an unread terminal task, so the group should show the unread flag rather than going blank.
  const seen = new Set(['a']);
  const aggregate = computeSectionFlag([task('a', 'failed', true)], seen);
  assert.equal(aggregate?.flag, 'unread');
  assert.deepEqual(aggregate?.orderedIds, ['a']);
});

test('a seen failure with nothing else to say raises nothing', () => {
  assert.equal(computeSectionFlag([task('a', 'failed', false)], new Set(['a'])), null);
});

test('seen ids are per task id, not per status', () => {
  // Marking "a" seen must not suppress "b" just because both failed.
  const aggregate = computeSectionFlag([task('a', 'failed'), task('b', 'failed')], new Set(['a']));
  assert.deepEqual(aggregate?.orderedIds, ['b']);
});

test('unread outranks working but loses to a live failure', () => {
  const aggregate = computeSectionFlag([task('a', 'completed', true), task('b', 'working')]);
  assert.equal(aggregate?.flag, 'unread');
  assert.equal(aggregate?.hasWorking, true);
  assert.deepEqual(aggregate?.workingIds, ['b']);
});

test('a group with only unread tasks collapses to the unread flag', () => {
  const aggregate = computeSectionFlag([task('a', 'completed', true), task('b', 'completed')]);
  assert.equal(aggregate?.flag, 'unread');
  assert.deepEqual(aggregate?.orderedIds, ['a']);
});

test('the failed-seen cap matches the server side', () => {
  assert.equal(MAX_FAILED_SEEN_IDS, 500);
});
