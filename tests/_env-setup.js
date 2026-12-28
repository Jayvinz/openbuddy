/**
 * Test-only environment defaults.
 *
 * Must be imported **first** in a test file, before anything that reads `process.env` at module
 * scope. ESM hoists imports, so a plain assignment above an import statement runs *after* the
 * imported module has already been evaluated — which silently does nothing.
 *
 * `OPENBUDDY_GIT_TIMEOUT_SCALE` exists because `node --test tests/*.test.js` runs every file
 * concurrently: on a 16-core box a `git rev-parse` inside a fresh fixture can pass the 6s probe
 * timeout and get misreported as "not a git repository". Scaling the timeout keeps that a timeout
 * instead of turning it into a fake product bug.
 */
process.env.OPENBUDDY_GIT_TIMEOUT_SCALE ??= '5';

export {};
