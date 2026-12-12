# 0019 The roster: shifts as rows, a publish as an event

Date: 2026-12-11 · Status: accepted

## Context
Phase 2 of shift planning (ADR 0017) is the roster: planners make shifts, staff are told. ADR 0004 had sketched the
roster as events only. John chose (2026-12-11) a table for the working roster plus an event for each publish: a
roster is edited many times before anyone is told, and what must be kept is what staff were told and when, because
Belgian part-time rules count the days of notice from that moment.

## Decision
- **A package of its own.** `packages/shifts` (package name `@foodcost/roster`, because the app is already
  `@foodcost/shifts`) depends on `@foodcost/db` only, like `packages/staff`, so shift planning keeps running without
  food costing.
- **A shift is a row** (`shifts`): a site, a day, start and end in minutes from midnight (an end past 1440 is the
  next day), a break, an optional position, an optional person (none is an open shift) and a note.
- **A repeat is made as one shift per day**, linked by `shift_series` (every day, every 1 to 4 weeks, every month;
  until a day or a number of times; at most 366). A change to one of them is asked how far it goes: this one, this
  and the following, or all. Nothing is worked out when the roster is read.
- **Draft and publish.** Every change is a draft with undo (ADR 0005). `shifts.told` keeps what staff were last
  told about a shift; a shift staff know that is taken off stays (`removed`) until the next publish. Publishing a
  site's days writes one append-only `roster.published` event with before and after of every change, sets `told`,
  and deletes what was taken off. It is not undoable: a published change is corrected by a new change and a new
  publish.
- **What blocks and what warns.** One person can't have two shifts at once, at any site, and can't be planned on
  approved days off: both refuse the save. What a person said about when they can work (`availability`) blocks
  nothing; it is shown next to the roster and as a warning on the shift form. Days short of the site's staffing
  needs (`staffing_needs`, per position and weekday) are marked. Belgian rules come in phase 3.
- **Staff read only what was published.** `/my/*` routes answer for the person the login is linked to
  (`staff.user_id`), whatever their role, and never take a person's id from the browser: their own told shifts,
  open told shifts, and colleagues' told shifts at the sites they work at unless the site's switch
  (`sites.staff_see_colleagues`) is off. Of a colleague only the name leaves the server.
- **Open shifts are asked for** (`shift_requests`): by someone who has the shift's position and is free then. A
  planner's yes gives the shift on the working roster (still to publish) and answers no to the others.
- **Time off** (`time_off`) is asked by the person and approved or refused by a planner with an answer; a planner
  can write down days that are already agreed. Approving doesn't touch the roster: the planner is told how many
  shifts are still planned in those days.
- **Notices and "seen" are read from the events.** What a publish told one person is worked out from the
  `roster.published` event; their confirmation is a `roster.seen` event that names it. Nothing is stored twice.
- **Who sees what.** `roster read` reads the working roster, `roster write` plans and answers, `roster publish`
  publishes. Contract hours a week next to the planned hours, and the notes people write with their availability
  and days off, go only to those who may plan; someone who only reads gets the hours and days without them.
- **Public holidays** are worked out for Belgium (`holidays.ts`); another country has none until it is added.
- **Templates** (`roster_templates`) keep a week of one site as JSON and lay it over an empty week, as does "copy
  last week". A person who is busy, off or gone then makes an open shift.

## Consequences
- The working roster can be thrown away and rebuilt; the events can't, and they are what a labour inspection or a
  dispute needs.
- `toldShifts` reads every told shift and filters by day; a `told_day` column is the fix when a business has years
  of roster.
- Requests for open shifts are not in backups (they are about one moment); the rest of the roster is.
- Not built: drag and drop on the roster, shift swaps between colleagues, and push or email notices (web push needs
  https and a subscription per device; email is phase 6). A person sees what changed when they open My shifts.
