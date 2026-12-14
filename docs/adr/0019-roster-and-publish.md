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
- Not built then: drag and drop on the roster (built later, see below), shift swaps between colleagues (ADR 0026), and
  push or email notices (web push needs https and a subscription per device; email is ADR 0025). A person sees what
  changed when they open My shifts.

## Amendment (2026-12-14): moving a shift by hand
John asked for drag and drop on the roster: a shift moved to another day or to another person, by mouse, finger and
keyboard, with the permissions and the checks as they are.
- **One handle, three ways.** Each shift on the day and week view has a grip (`MoveHandle`, `apps/shifts/src/move.tsx`).
  Dragged (pointer events, so a mouse and a finger are the same code) it is let go over a day or over a name. Tapped,
  clicked or pressed with Enter or Space it is picked up: every other day shows "Move here" where "Add a shift" was,
  and a bar lists the people, "nobody yet" and Cancel; Escape cancels. Dragging is never the only way (WCAG 2.5.7).
  The roster fetches the file after it is drawn, so the app's first script stays within its budget.
- **No new route and no new rule.** A move sends only the day or only the person to `PUT /shifts/:id`, for this one
  shift: the shift form's save. So `refuseBusy` refuses two shifts at once and approved days off, `planGuard` refuses
  what is outside a planner's reach, and the change is a draft until the next publish, with its place in the history.
  A moved shift of a repeat leaves its repeat, as it does on the form with "only this one".
- **The checks answer at once.** After a move the screen asks `GET /roster/checks` for the day the shift is now on and
  says what blocks or warns about it. Nothing about the publish changed: `publishChecked` still stops on a block.
- **Undo is the move back.** The button sends the old day or person again. It does not put a shift back into its
  repeat; the change history does.
- **Not built:** dropping on another week (go to the day view, or open the shift), moving several shifts at once, and
  a grid with a row per person. The handle is hidden for someone who can't plan; the lists of people follow
  `plansForPositions`, and the server decides.
