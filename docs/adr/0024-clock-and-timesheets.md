# 0024 Clock-in, timesheets and attendance

Date: 2026-12-13 · Status: accepted

## Context
John wants Shifty to plan shifts and to show who came, when, and how that compares with the plan. Nothing official:
no payroll, no Dimona filing. The screens plan (PIN kiosk, place rules) needs the same clock, so it is built once.

## Decision
- **Clock events are events, not a table.** `clock.in`, `clock.out`, `break.start`, `break.end` and `clock.corrected`
  in the append-only `events` table, payload `{staffId, source, shiftId, place}`. `source` is `phone`, `kiosk`, `nfc` or
  `manual` (only phone and manual are used now); `place` stays null until the screens plan adds place rules. Time is
  the server's. The sender's `eventId` makes a resend a no-op (locks `event:<id>` and `clock:<staffId>`).
- **Corrections never edit.** A `clock.corrected` event names the event it changes (or none, for a missing time), the
  new time, the old one and a reason. `sessionsOf` folds them over the base events. A week that is approved refuses
  corrections until an owner or admin opens it again.
- **Sessions.** A session open for more than 20 hours is `forgotten`; clocking in again closes it as `abandoned`.
  A clock-in is matched to the nearest told shift within 180 minutes. The business day follows the site's
  `business_day_starts_minute`.
- **Tables.** `shift_absences` (cancelled, no show, sick, other; a sick day keeps no note) and `timesheets` (one row
  per person and Monday: remark, status, who approved, and a snapshot of the lines when approved).
- **Timesheets.** Approval needs `clock correct`; nobody approves their own week unless they have `roster override`.
  The export is approved weeks only, as CSV. It is a record of hours, not a payroll file.
- **Attendance** is counts only (away by kind, early and late clock-in and clock-out against a limit of 5 minutes,
  changed by an owner or admin). No ranking, no score.
- **Open tasks.** Clocking out asks about tasks still open that day; the answer sets `clock_out_confirmed_at`
  (`confirmClockOut` in `@foodcost/tasks`).
- **Parked.** Payroll, Dimona filing, official records, other countries. The existing Dimona list stays as it is.

## Consequences
The kiosk and own-device place rules of the screens plan add only a way to send the same events.
