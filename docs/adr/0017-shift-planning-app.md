# 0017 Shift planning as a third app that can run alone

Date: 2026-12-11 · Status: accepted

## Context
John asked for shift planning ("Shifty": the plan is https://claude.ai/artifact/JK4ouZ8CeeoBkTVqWgbGGh). He chose to
build it inside this repository and not as a separate product, on one condition: a business that only wants shift
planning must be able to run it without ever seeing recipes, prices or stock, from the same image. ADR 0004 had
prepared `staff` and `employment_contracts` for this and ADR 0007 kept the door open; both were parked on 2026-12-10
until the feature was being built. It is being built now.

## Decision
- **A third front end, `apps/shifts`, at `/shifts/`**, like the inventory app (ADR 0009): its own bundle, the same
  server, the same sign-in. It has no sign-in of its own; signing in, the team, backups and the look stay in the app at
  `/`, and it links there ("You").
- **Which apps a business uses is the business's choice** (`company_settings`: `apps.kitchen`, `apps.inventory`,
  `apps.shifts`; `packages/auth/src/apps.ts`; You, Apps). The server refuses the routes of an app that is off (403
  with `appOff`), for the screens and for API tokens alike. A route counts as food costing unless it is named as
  shared or as shift planning (`appOfPath` in `apps/server/src/app-routes.ts`), so a new kitchen route is closed in a
  shift-only business without anyone remembering to close it. Inventory is off whenever food costing is off; food
  costing and shift planning can't both be off.
- **What an install is, is two lines of `.env`**: `START_APP` (`kitchen`, the default, or `shifts`) is the app the
  front page opens and decides what a business gets until it chooses (kitchen: food costing and inventory; shifts:
  shift planning only). `PRODUCT_NAME` is what the screens, the sign-in and the authenticator entry call it
  ("Foodcost", or "Shifty" where `START_APP=shifts`). The browser reads both from the public `GET /api/setup`. These
  hold for every business on the server at once and are needed before anyone signs in, so they are `.env`, not options.
- **Shift planning code imports no food costing code.** People, positions, sites and opening hours are in
  `packages/staff`, which depends on `@foodcost/db` only; the roster will be `packages/shifts`, tasks `packages/tasks`.
  `apps/server/test/shifts-alone.test.ts` fails when one of them, `apps/shifts` or the shift routes import
  `@foodcost/kitchen`, `costing`, `stock`, `importer` or `till`. For that, `InputError`, `ConflictError` and
  `isTimeZone` moved to `@foodcost/db` (kitchen re-exports them).
- **People are the `staff` rows of ADR 0004, contracts its `employment_contracts`.** A contract says the kind (fixed
  staff, student, flexi-job, extra: Dimona's OTH, STU, FLX, EXT), from when until when, hours a week, the site, whether
  the roster is variable, whether a flexi-job's jobs are agreed in writing (`written`) and whether the person comes
  through an agency (`via_agency`, new). New terms are a new contract from a date, which ends the running one the day
  before; editing a contract is for correcting a mistake. **Wages: see the amendment below** (15 Dec 2026): they no
  longer stay out of the app.
- **Positions are a company's own list** (`positions`, `staff_positions`; migration 0019), with the usual five
  (Cook, Bartender, Server, Runner, Busser) offered once. They are separate from `departments`, which is a till's
  word and stays parked.
- **Opening hours per site** are typed per weekday as text ("11:30-14:30, 18:00-23:00"), kept as JSON in
  `sites.opening_hours`. A period may run past midnight when it is the last of its day.
- **Permissions**: people and positions are `staff` (owners and admins change, managers and viewers read); contracts
  are `hr` (owners and admins only: what a manager is sent carries no contract); sites are read by every member and
  changed with `settings`. Three new resources for the phases to come: `roster` (read, write, publish, override),
  `task` (read, write) and `clock` (use, correct). The role `cook` is ordinary staff here and is shown as "Staff"
  where food costing is off; renaming the role is not worth a migration of every membership.
- **The roster will be a table plus a publish event**, not events alone as ADR 0004 point 4 sketched
  (`shift.planned`): a roster is edited far more than it is read back in time, and its drafts are nobody's business.
  What was published, and when, is the event. Clock-ins stay events. This is John's answer of 2026-12-11; the table
  comes with Phase 2.

## Consequences
- `staff`, `employment_contracts` and `packages/staff` leave the reserved list. `dimona_declarations` and the choice
  of who files Dimona (`packages/staff/src/dimona-mode.ts`) stay parked until Phase 3.
- National number, bank account and address (sealed columns of `staff`) are still not asked for on any screen.
- A business that switches food costing off keeps its data; the routes are closed, nothing is deleted.
- One image, one database, one sign-in for both products; a shift-only customer downloads no food costing screens
  except the small shell at `/` that signs them in.
- A person is linked to a login by hand (You, Team invites; People links). Staff with a login see an empty first
  screen until Phase 2 gives them their shifts.

## Amendment, 2026-12-15: wages, bank account and address
John chose to reverse the "no wages" line. A contract may now carry a gross hourly wage (`hourly_wage_cents`, optional),
and a person may have a bank account (IBAN) and a home address (`staff.iban_sealed`, `staff.address_sealed`). The rules:
all three are `hr` data (owners and admins). The IBAN and the address are sealed with the context
`"staff.iban_sealed:<id>"` and `"staff.address_sealed:<id>"` and come out only through `GET /people/:id/private-details`,
which writes `private_details.read` to the security log; changes are logged as `bank_account.changed` and
`address.changed`. They are in no list, notice or export. The wage is a plain column of the contract; no export
(hours, Dimona) carries it. Nothing computes pay: Foodcost still does no payroll.

Second amendment, 2026-12-16: John chose to keep the wage out of backups and out of the change history. The column is
`false` in `COLUMNS` (`packages/backup/src/tables.ts`), so a file never holds it and a restore never writes it (a contract
that comes back has none; one that is still here keeps its wage), and `NOT_IN_HISTORY` in `packages/db/src/history.ts` keeps it
out of every change row (a save of the wage alone leaves no line; an undo never restores one). Change rows written earlier
that still held a wage are removed by `scrubHistory` (the history is never rewritten, so the lines go), hourly and harmless
when nothing is left. The nightly copy of the whole database still holds wages, as it holds everything.
