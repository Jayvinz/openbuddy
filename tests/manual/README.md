# Manual UI verification scripts

These are **not** part of `npm test` (that glob is `tests/*.test.js`, which does not recurse). They
drive a real Chromium against a production build and are how the acceptance checklist in
[`docs/PROJECT_GROUP_ALIGNMENT.md`](../../docs/PROJECT_GROUP_ALIGNMENT.md) §10 was verified.

## Requirements

```bash
npm run build          # the scripts serve web/dist
npm i -D playwright    # not a project dependency: only needed to run these
```

If Playwright's own browser download is not what you want to use, point at an installed Chrome:

```bash
OPENBUDDY_CHROME=/path/to/chrome node tests/manual/verify-drag-ui.mjs
```

Run from the repository root. Each script boots its own server on a private port with a temporary
data directory and removes it afterwards; screenshots land in `.tmp-manual/shots/` (gitignored).

## What each script covers

| Script | Covers |
| --- | --- |
| `verify-drag-ui.mjs` | Real drag-and-drop gestures: task → group / recent / pinned, group reorder, no-op drops, drag styling, dense `pinOrder` after unpin |
| `verify-search-ui.mjs` | Search dialog behaviour (case, AND, highlight, empty state, Esc, `Ctrl+K` guard in composer), name validation (width, duplicates, folder cap, last-folder rule), remove-group deletion copy & request body, v1→v2 upgrade + read-only fallback, workspace root = primary folder |
| `verify-search-keys.mjs` | Search entry via the sidebar button, `↑`/`↓` cycling, `Enter` opening the hit, expanding a collapsed group, >50 truncation note |
| `verify-sort-freeze.mjs` | Switching `updatedAt` → `manual` keeps the visible order (both the menu path and the guide-bubble path) |
| `verify-remove-group.mjs` | 「同时删除该分组下的所有对话」 checkbox: default off, body copy rewrite, `deleteSessions` in the request |
| `verify-create-group.mjs` | 「新建分组」 opens the full editor, folder list + primary switch, creates the group and enters a new draft |
| `verify-wrapup-ui.mjs` | Section order and empty states, default-expanded groups, count while collapsed, `hideOtherSectionsInRecent` toggle, 16-folder cap disabled state |
| `verify-worktree-warning.mjs` | Worktree count soft reminder: exact warning copy with the hard limit as denominator, 25 threshold vs a 24-worktree control, count refresh when the picker reopens, 6s auto-dismiss, once per repo per draft |
| `verify-kernel-lock.mjs` | Kernel binding: the draft still opens the picker and states the rule, the session chip is read-only (no popover, click does nothing, tooltip explains), and the API refuses a different `harnessId` with `409` while echoing the current one stays a `200` no-op |
