# 0021 The shift form, day and month templates, and the Dimona list in more places

Date: 2026-12-12 · Status: accepted

## Context
John tested Shifty and asked for: shift templates per day, week and month; unavailability shown on the roster;
shifts made as draft or published and as available or not; a new "new shift" screen in a fixed order; and the
Dimona list after a publish, in a person's profile and as a page of its own. His answers on the open points: the
"shift" field is picking a saved template, a shift may be published when it is saved, and tasks wait for the tasks
module (a separate plan).

## Decision
- **One save, several people.** `addShifts` makes one shift for each person named in `staffIds` (none is one open
  shift) and, for a weekly repeat with `weekdays`, one repeat for each weekday, starting on the first such weekday.
  Each of them goes through `refuseBusy`, so nobody is double-booked; the route runs the whole save in one
  transaction, so a refusal writes nothing. A month repeat may be every 1 or 2 months, a weekly one every 1 to 4
  weeks; days can no longer be skipped.
- **"Shift" on the form is a saved day.** The form lists the shifts of the site's day templates and fills in the
  times, position, break and flags of the one chosen. There is no new table for shift types.
- **Day, week and month templates.** `roster_templates.kind` (`day`, `week`, `month`; existing rows are weeks). A
  day template is laid over one empty day, a week over an empty week, a month over an empty month by day of the
  month: days the target month lacks are left out. The list route can return what is in a template (`items=1`).
- **Publish on save.** `POST /shifts` with `publish: true` needs `roster publish` and publishes only the shifts it
  just made (`publish` and `publishChecked` take `only`), through the same checks as any publish. A shift a check
  blocks stays a draft; the answer says so and why, and the screen stays on the form.
- **Open ended.** `shifts.hide_end` keeps the real end for planners, checks and hours. Staff routes get `forStaff`:
  the end set to the start and `hideEnd: true`, in the roster, the notices and the told lists; screens show "from
  17:00".
- **Available.** `shifts.available` is whether staff may ask for the shift while nobody has it. Not available
  shifts are left out of the staff's open list and refuse a request. This is the reading of John's "shift is
  available"; it is a flag, not a new kind of shift.
- **Both flags are told.** `hideEnd` and `available` are part of `Told`, so changing one is a change to publish like
  any other; a `told` kept before they existed reads as end shown and available.
- **Unavailability on the roster** is drawn, not only written: people away (approved days off, "can't work") are in a
  hatched band on the day, and a planned shift that overlaps a "can't work" says so. It blocks nothing (ADR 0019).
- **The Dimona list.** The same list (`DimonaLines`) is a page of its own at `#dimona`, a section in a person's
  profile (`GET /dimona?staffId=`) and a notice after a publish with the number of lines to file or change. All of it
  needs `roster write`, as before; national numbers still only leave in the CSV for `hr`.

## Left out
Tasks (own plan), a position that is fixed for someone who may not choose it is shown but nobody below a manager can
reach the form yet, and the Dimona page is not a tab of the bottom bar (it is on Home, in the profile and after a
publish).
