# 0036 Editing the words in the app

Date: 2026-12-18 · Status: accepted (phase 1 built: list editor, overrides, export; editing while browsing follows)

## Context
John reviews the Dutch and French words himself and no longer wants to do it in spreadsheets (ADR 0015 keeps the words in
catalogues, one JSON file per screen and language). He asked for a way to edit them in the app, first as a list of keys and
texts, later by clicking through the real screens.

## Decision
- **Texts in the back office** (`#texts`, Business group, `settings write` to change, anyone who enters may read). Every catalogue
  of every app is read from the locale folders at build time (`import.meta.glob` in `apps/admin/src/texts-source.ts`), so the list
  cannot drift from the apps. Filters: app, language, missing, changed by you, search.
- **Changes are overrides on top of the files.** One company setting `texts.overrides` (part, language, key, text; in the backup as
  `base`), written one text at a time by `PUT /texts`, read by every member with `GET /texts` (shared, app only). Apps ask for it
  in `startLanguage`, in parallel with their own catalogues, and add it last; a failed or slow answer (3 s) leaves the app's own words.
  Nothing is applied to a screen without a sign-in yet.
- **The files stay the source of truth.** The editor exports the changes (JSON or CSV), and `scripts/apply-texts.mjs` writes an
  exported JSON into the locale files, to be committed. A text equal to the app's own is no change.
- A text must keep the same `{{values}}` as English. Plural forms are edited as their own keys.

## Later
Editing while browsing the real screens (a switch that makes each text on a page editable in place), overrides on the paired
screens, and a count of changes not yet in the files.
