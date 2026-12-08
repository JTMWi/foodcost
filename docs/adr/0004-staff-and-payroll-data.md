# 0004 Keep staff, contracts and Dimona records ready for scheduling and payroll

Date: 2026-12-08 · Status: accepted

## Context
John asked for payroll with Dimona. The research (https://claude.ai/artifact/MDWmTiMKaPuNbpybTFsDVQ) recommends
filing Dimona and recording contracts and worked hours in the app, and handing approved hours to a social
secretariat for pay, withholding tax and DmfA, instead of building a full Belgian payroll engine. Horeca adds
timing rules per worker type (flexi, student, extra) and per-establishment rules tied to the registered till.

## Decision
The foundation stores, without connecting to social security yet:
1. **Staff separate from logins** (`staff`): many extras and students never sign in, and records outlive an
   account. National number, bank account and address are sealed (AES-256-GCM, key `FOODCOST_SEAL_KEY`
   outside the database, bound to the row and column).
2. **Dated employment contracts** (`employment_contracts`): joint committee, Dimona worker type (OTH, FLX, STU,
   EXT), start and end dates, weekly minutes, hourly wage in cents, written or oral, flexi framework agreement
   date. A change of terms is a new row, not an edit.
3. **Legal identifiers**: enterprise and employer numbers on the company; establishment number and "uses a
   registered till" on each site.
4. **Work events** in the append-only `events` table: `shift.planned`, `clock.in`, `clock.out`,
   `break.started`, `break.ended`, `clock.corrected` (with who and why), with the source (app, till, manual) in
   the payload. Corrections are new events, never edits.
5. **Dimona declarations** (`dimona_declarations`): kind (in, out, update, cancel, daily), payload sent, status
   (pending, sent, A, W, B, S, error), RSZ ids, and when it was sent and answered.

Rules from the start: a separate `hr` permission (owners and admins only) guards these records; student hour
and extra-day counters are computed from events and declarations, never stored as editable numbers; times are
stored in UTC and shown in the site's time zone, because Dimona deadlines are local.

## Consequences
- Every company table above has row-level security on PostgreSQL like the rest (ADR 0001).
- Losing `FOODCOST_SEAL_KEY` makes sealed fields unreadable, so backups must include it, stored apart from the
  database backup.
- The RSZ connection (OAuth client with a certificate, simulation service first) and the export to John's social
  secretariat come with the scheduling work, after John answers the research's open questions.
