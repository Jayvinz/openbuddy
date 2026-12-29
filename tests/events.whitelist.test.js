import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

/**
 * Structural audit of `mergeMeta` (docs §3.12.7).
 *
 * `mergeMeta` is a hand-written whitelist, which is exactly how `unread` was silently dropped on
 * every `session:updated` event. The behavioural test (`events.merge.test.js`) catches fields that
 * are *listed* but wrong; these source-level checks catch the other half — a field that is never
 * listed at all, or a session field the server never sends.
 *
 * Reading the source is deliberate. A type-level guarantee would be better, but `SessionMeta` is a
 * hand-written interface too, so nothing currently connects "the server sends this" to "the client
 * merges this". Until that is generated, this is the cheapest honest guard.
 */

const typesSrc = fs.readFileSync('web/src/types.ts', 'utf8');
const eventsSrc = fs.readFileSync('web/src/events.ts', 'utf8');

function interfaceFields(name) {
  const body = typesSrc.match(new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`))?.[1] ?? '';
  const fields = [];
  for (const line of body.split('\n')) {
    const m = line.match(/^\s{2}([A-Za-z_][A-Za-z0-9_]*)\??:/);
    if (m) fields.push(m[1]);
  }
  return fields;
}

const sessionFields = interfaceFields('Session');
const metaFields = interfaceFields('SessionMeta');
const mergeBody = eventsSrc.match(/function mergeMeta\([\s\S]*?\n\}/)?.[0] ?? '';
const mergedFields = mergeBody
  .split('\n')
  .map((line) => line.match(/^\s{4}([A-Za-z_][A-Za-z0-9_]*):/)?.[1])
  .filter(Boolean);

/**
 * Fields that are on `Session` but intentionally never travel in an event.
 * Adding to this list is a deliberate statement that the field cannot change after creation.
 *
 * `id` is the match key — merging it would be a no-op at best.
 */
const SESSION_ONLY = ['id', 'handle', 'messages'];

/** Metadata fields that `mergeMeta` must not copy, because they are not session state. */
const NOT_SESSION_STATE = ['id', 'messageCount'];

test('the audit sees the real interfaces (guard against a silent regex miss)', () => {
  assert.ok(sessionFields.length > 10, `parsed ${sessionFields.length} Session fields`);
  assert.ok(metaFields.length > 10, `parsed ${metaFields.length} SessionMeta fields`);
  assert.ok(mergedFields.length > 10, `parsed ${mergedFields.length} merged fields`);
});

test('every SessionMeta field is written by mergeMeta', () => {
  const missing = metaFields.filter((f) => !NOT_SESSION_STATE.includes(f) && !mergedFields.includes(f));
  assert.deepEqual(
    missing,
    [],
    `mergeMeta drops these fields on every session:updated (they must be added): ${missing.join(', ')}`,
  );
});

test('every merged field exists on a type', () => {
  // A rename that updates only one side leaves a dead assignment that silently does nothing.
  const stale = mergedFields.filter((f) => !sessionFields.includes(f) && !metaFields.includes(f));
  assert.deepEqual(stale, [], `mergeMeta writes fields that no longer exist: ${stale.join(', ')}`);
});

test('every Session field is either merged or explicitly session-only', () => {
  /**
   * This is the check that would have caught `unread` at the moment it was added: a new session
   * field that is neither mergeable nor declared session-only means the server can change it and
   * the client will never see the change.
   */
  const unhandled = sessionFields.filter((f) => !mergedFields.includes(f) && !SESSION_ONLY.includes(f));
  assert.deepEqual(
    unhandled,
    [],
    `these Session fields are neither merged nor listed as session-only: ${unhandled.join(', ')}`,
  );
});

test('the session-only list stays honest', () => {
  // If one of these starts being sent, it must move into mergeMeta rather than stay here.
  for (const field of SESSION_ONLY) {
    if (field === 'id') continue; // present on both types as the identity, never merged
    assert.ok(!metaFields.includes(field), `${field} is now sent in SessionMeta; merge it instead`);
    assert.ok(!mergedFields.includes(field), `${field} is merged but still listed as session-only`);
  }
});

test('mergeMeta spreads the existing session so the whitelist is additive', () => {
  // With `...session` first, a missed field degrades to "unchanged" rather than "undefined" —
  // which is why the `unread` bug showed a stale dot instead of crashing.
  assert.ok(/\.\.\.session/.test(mergeBody), 'mergeMeta must start from a spread of the current session');
});

test('the server\'s sessionMeta and the client\'s SessionMeta agree', () => {
  /**
   * The whitelist tests above compare the *client's* two types. This one closes the loop across
   * the wire: `store.sessionMeta()` is what actually gets serialised, so a field added only to the
   * server would be dropped in transit with no client-side symptom to notice.
   */
  const storeSrc = fs.readFileSync('server/store.js', 'utf8');
  const body = storeSrc.match(/sessionMeta\(session\) \{([\s\S]*?)\n  \}/)?.[1] ?? '';
  const serverFields = [...body.matchAll(/^\s{6}([A-Za-z_][A-Za-z0-9_]*):/gm)].map((m) => m[1]);

  assert.ok(serverFields.length > 10, `parsed ${serverFields.length} server fields`);

  const missingOnClient = serverFields.filter((f) => !metaFields.includes(f));
  assert.deepEqual(missingOnClient, [], `server sends fields the client does not declare: ${missingOnClient.join(', ')}`);

  const neverSent = metaFields.filter((f) => !serverFields.includes(f));
  assert.deepEqual(neverSent, [], `client declares fields the server never sends: ${neverSent.join(', ')}`);
});

/**
 * `GET /api/state` is the *other* wire path, and it does not go through `sessionMeta()`: it
 * returns `store.listSessions()`, i.e. the raw in-memory records. The tests above all audit
 * `SessionMeta`, so they are blind to a field that only ever appears on the full record —
 * which is exactly how `handleConfirmed` came to be serialised without being declared anywhere
 * on the client.
 *
 * The fix is deliberately a whitelist rather than "add the field to `Session`": these are
 * server-internal bookkeeping values the UI never reads, and spraying them onto the client type
 * would give them a false air of being contract. Anything genuinely new has to be declared here
 * with a reason, so an accidental leak is a test failure instead of a silent payload change.
 */
test('the /api/state session shape adds only known server-internal fields', () => {
  const SERVER_INTERNAL = new Set(['handle', 'handleConfirmed']);

  const storeSrc = fs.readFileSync('server/store.js', 'utf8');
  const created = storeSrc.match(/const session = \{([\s\S]*?)\n    \};/)?.[1] ?? '';
  // Shorthand properties (`harnessId,`) are used where the variable name already matches, so the
  // pattern has to accept a line that ends right after the identifier.
  const createdFields = [...created.matchAll(/^\s{6}([A-Za-z_][A-Za-z0-9_]*)(?::|,)/gm)].map((m) => m[1]);

  assert.ok(createdFields.length > 10, `parsed ${createdFields.length} createSession fields`);

  const undeclared = createdFields.filter((f) => !sessionFields.includes(f) && !SERVER_INTERNAL.has(f));
  assert.deepEqual(
    undeclared,
    [],
    `createSession writes fields the client's Session does not declare: ${undeclared.join(', ')}`,
  );

  // The reverse direction: a client field that creation never writes would start as `undefined`
  // on every fresh session, which is a different bug but the same shape.
  const notCreated = sessionFields.filter((f) => !createdFields.includes(f));
  assert.deepEqual(notCreated, [], `client declares fields createSession never writes: ${notCreated.join(', ')}`);

  // No removed field may linger in the runtime record.
  for (const gone of ['needsContext']) {
    assert.ok(!createdFields.includes(gone), `${gone} was removed from the model but is still written`);
  }
});
