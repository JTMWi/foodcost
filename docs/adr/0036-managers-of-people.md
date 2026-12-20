# 0036 Managers of people

Date: 2026-12-18 · Status: accepted (phase 0 built; phases 1 to 3 follow)

## Context
John wants managers assigned to people so the app has a hierarchy. A person should ideally have one manager, but may have
several who decide different things. The plan and his answers are in the doc "Managers and hierarchy for people: plan".

## Decision
- **Own table, per business, on people (not logins).** `staff_managers` (migration 0074): `staff_id`, `manager_id`, `main`
  and `authorities`. People without a login can manage or be managed.
- **One main manager, any number of extra ones.** The main row holds every authority (it stores none: the code reads all four);
  an extra row holds the listed ones: `plan`, `timeoff`, `swaps`, `timesheets` (`AUTHORITIES` in `packages/staff/src/managers.ts`).
  At most 5 extra managers; extras need a main manager. A person with no row reports to nobody.
- **The link gives no right.** Rights stay switches in roles (ADR 0027). The link says whose people someone manages and where a
  request goes first; anyone with the switch and reach can still answer, so a manager on holiday blocks nobody.
- **No loops.** `setManagers` refuses a manager who is, through any main or extra link, below the person (12 levels followed).
- **Archiving a manager** (`updatePerson`, `passReportsUp`) passes the people who had them as main manager to the archived
  person's own main manager (or to nobody); extra rows of the archived person end. All in the same undoable save.
- **Saved like other records:** `createRow`/`updateRow`/`deleteRow`, only changed rows, in the backup with the shifts part
  (restored through the id map with the person).
- **Later phases** (not built): the chart and "my team" filters (1); asks and pushes to the right manager first, the `team` reach on
  a role's "Plans at" and the `people arrange` switch (2); more authorities, announcement audience, reports by team (3).
