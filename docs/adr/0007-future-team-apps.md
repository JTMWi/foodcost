# 0007 Keep the door open for tasks, clock-in and floor plans

Date: 2026-12-08 · Status: accepted
Later: ADR 0029 allows a shared kiosk and a location check at the moment of clock-in (limits there).
Later: the kassakorting time record can come from our till's clock events when a site runs it (ADR 0011).

## Context
John added three apps to the long-term scope (8 Dec 2026): **Tasks** (design, assign, mark done),
**Clock in/out** with an NFC tag that staff tap with their own phone, and **Floor plans** with storage
locations and items. A fourth idea, a per-person productivity app, was dropped the same day. Nothing is
built now. This record says what the foundation must keep true so these plug in without migrating data.

Rules checked (December 2026, secondary sources):
- **General working-time registration.** A Belgian bill would make every employer record daily and weekly
  working time "objectively and reliably", keep it at least five years, and let employees see their own
  records. It is still a draft: the 1 January 2027 start was called unrealistic in November 2026 and no new
  date is set. Any form is allowed (time clock, badge, mobile app); filling in scheduled hours automatically
  is not enough. Sources: Altius (22 Oct 2026), Klox (Dec 2026), Deloitte.
- **Horeca "kassakorting"** (target-group reduction for up to five permanent staff, PC 302): needs a
  registered till (GKS) in every establishment for the whole quarter *and* the start and end time of every
  employee there, every day, recorded through the GKS or through the RSZ's own Dimona-linked registration.
  Occasional and flexi workers are exempt. So our own clock-in can be the company's time record, but on
  its own it does not meet this condition: it must feed the GKS or the RSZ system, or run next to it.
  Source: Securex (20 Aug 2025); to recheck when the Dimona work starts.
- **Privacy.** Clock-in data is personal data: staff are told what is recorded and why (work rules), and only
  what the time record needs is kept. Biometrics (fingerprint, face) count as special-category data under
  the GDPR and are avoided.

## Decision
1. **People are staff records, not logins.** Task assignees, clock-ins and production are tied to
   `staff.id` (ADR 0004), so extras without an account work too. `staff.user_id` links a login when there is
   one; a till's user is mapped to a staff id in the adapter (`Sale.staffId`, ADR 0006).
2. **Clock-in is events, never edits.** `clock.in`, `clock.out`, `break.*` and `clock.corrected` (who, why,
   when) stay in the append-only `events` table with `staffId`, `source` (`nfc`, `phone`, `till`, `manual`) and the device. Records are kept at least five years and each person can see their own.
3. **NFC proves presence, not location tracking.** John's choice: a tag at the site's entrance that staff
   tap with their own phone. iPhones and Android phones open a link from a tag without an app; the person
   is signed in on their phone, so the tap says who and where. Plain tags can be copied, so tags that sign
   each tap (NTAG 424 DNA "SUN" messages, checked on the server) are used. No GPS trail, no shared kiosk,
   no biometrics. Manual entry by a manager stays possible for a dead phone, as a `clock.corrected` event.
4. **Production is recorded where it happens.** The coming "made N of recipe X" / "sold N of item Y" stock
   function (ADR 0002) writes `production.made` and sale events with station, item, quantity and who made
   it, for stock and cost reports. No per-person productivity scores are built on them.
5. **Places keep stable ids.** Sites, stations and stock locations never reuse ids, so a floor plan can later
   place them (and tables, equipment) by reference without new columns on those tables.

## Consequences
- No migration now. The clock-in, tasks and floor plan apps each get their own package and
  tables when built, under company isolation (ADR 0001).
- Before building clock-in for the kassakorting, confirm how the RSZ registration or the GKS can receive
  start and end times; if neither accepts them, the app keeps its own record and staff also register there.
