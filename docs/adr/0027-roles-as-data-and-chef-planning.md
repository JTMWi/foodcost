# 0027 Roles as data, presets, several roles, and chefs who plan

Date: 2026-12-13 · Status: accepted (phase 0 written; phases 1 to 3 follow)

## Context
John wants to add roles, give a person several, edit each permission on its own with ready-made presets that set the
switches they cover, and let a chef plan shifts for lower kitchen staff. The plan and his nine answers (all as recommended) are
in the doc "Custom roles and chef shift planning: plan". Today a role is one word from a list in code (`packages/auth/src/roles.ts`)
and `can(role, resource, action)` answers from it.

## Decision
- **Own tables, not the sign-in library's custom roles (D1).** `company_roles` holds a role: key, name, its switches, the preset it
  started from and a snapshot of what that preset set, task level and whom it plans for. Built in phase 3 as three columns on
  `company_roles` rather than join tables: `plans_all`, `plan_positions` and `plan_sites` (JSON lists of ids; a deleted position
  or site simply matches nothing). "Plans at" is a list on the role, not on the person: a chef for another site is a second role
  (D6). Roles are backed up, memberships are not.
- **Several roles per person.** `memberships.role` and `invitations.role` stay one text, roles joined by commas, which the library
  already reads and writes (`test/library-roles.test.ts`). A switch is on when any role has it; the task level is the highest;
  the plan lists add up (a role that plans everyone wins). No deny switches, so roles never conflict.
- **Custom role names are written by our code.** The library refuses an unknown role name when a role is given or changed, and
  refuses a holder of one its own organization routes. So `team.ts` writes `memberships` and `invitations` roles itself after its
  own checks, and nothing asks the library whether a person may do something: only `can()` does.
- **Presets are copies (D2).** A preset is a list of switches with a value (on or off). Choosing one sets those and leaves the rest;
  whole-role presets name every switch, small ones a few, and they stack. The role keeps its own values, the preset's name and a
  snapshot, and shows "Chef, modified" once any switch differs from the snapshot. A later app update changes no business's roles.
- **Built-in roles keep working with no rows.** A role name with no stored row is read from the bundle in code, so nobody's
  access moves at the update. `test/permissions-matrix.test.ts` records every built-in role against every permission and task
  level; it must stay equal except for the two changes below.
- **Two inert changes.** `roster compliance` (the Dimona list, counters, reminders, what was told late, and the contract details
  beside shifts) is split out of `roster write`; owner, admin and manager have both, so no built-in role moved (phase 1). The
  Chef bundle gains `roster read` and `write` with an empty "may plan" list, so a chef plans nobody until an owner picks
  positions (phase 3, together with the scope checks: a chef never has `roster write` before they exist). `roles` (read, write)
  is who sees and edits roles: owners write, admins read.
- **A chef's reach (D3, D4).** A person may be planned when every one of their positions is on the role's list and the shift
  is at a site the planner plans at (no site listed: every site); an open shift by its position. A person with no position is
  never in reach of a planner who does not plan everyone. Owner, admin and manager plan everyone; roles saved before phase 3
  keep `plans_all` at 1, so nobody's reach moved at the update. Copying a week, templates and staffing needs touch everyone and
  need a planner who plans everyone. Undo needs `price write`, so a chef cannot undo another planner's save. Moving a shift needs both ends in scope. Checks run as
  for anyone; a chef cannot let a block through (`roster override`); messages that would show papers, student hours or age
  are shortened for roles without `hr read` (`PRIVATE_CHECKS` in `check-routes.ts`). A chef does not publish unless the role says so, and then only shifts in scope.
  Scope is checked in the route, because the database rule is per business.
- **Safeguards (D5, D6, D8).** An owner always remains. A role can be given or saved only with switches its giver holds.
  Owners edit roles; admins give them. Nobody changes their own roles. No one-off switches on a person: a small extra role.
  The password is asked again to make an owner, and to save a role with `hr` or `roles` rights. Role saves are undoable
  changes and are written with `logSecurity`.
- **Dishwasher, line cook, commis are positions (D7)**, with a starting list, not bundles.
- **Order (D9).** Roles first; the back office plan's `backoffice enter` is one more switch in the list afterwards.

## Not done
Per-site roles, rank ladders, one-off switches on a person, an approval step for planned shifts, and a Roles screen in the
back office (it starts under Admin, Team in the phone app).
