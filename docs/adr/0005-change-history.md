# 0005 Record every edit so it can be shown and undone

Date: 2026-12-08 · Status: accepted

## Context
The current app keeps a History tab with undo and redo (legacy/history.js), and John's staff rely on it to fix
mistakes. The rewrite stores data in tables instead of JSON documents, so history moves to row level.

## Decision
- `createRow`, `updateRow` and `deleteRow` (`packages/db/src/history.ts`) write the row and a `changes` entry
  with the row before and after, the user, the source and a batch id per request.
- `undoChange` puts the row back only if it still matches what the change left; otherwise it refuses with a
  plain message instead of overwriting newer work. Undo writes its own change that points back (`reverts`), so
  undoing an undo is a redo, and "undone" is derived, never stored.
- `changes` cannot be updated (trigger on both databases). Rows may be deleted only by the retention job,
  which keeps the current app's default of 180 days.
- The append-only `events` log and Dimona records are not undoable; corrections there are new entries.

## Consequences
- Feature code must use these functions for edits users may want to undo. A later fitness test will flag
  direct writes to history tables outside them.
- Each edit costs one extra read and one insert, which is fine at restaurant scale.
