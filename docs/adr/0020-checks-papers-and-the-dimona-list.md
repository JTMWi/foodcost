# 0020 Checks on the roster, a person's papers and the Dimona list

Date: 2026-12-12 · Status: accepted

## Context
Phase 3 of shift planning (ADR 0017, 0019): the roster should say what Belgian rules it runs into before staff are
told, keep the papers those rules ask about, and list what has to be declared to the RSZ. The app does not file a
Dimona itself (that is a later phase, if ever), and it keeps no wages. John asked (2026-12-11) that contracts can
be uploaded to a person's profile as PDF, Word or other usual formats.

## Decision
- **The checks are a pure function.** `runChecks` (`packages/shifts/src/checks.ts`) gets the shifts of the
  business, what is known about each person and the rule values, and returns findings. Each check is either a
  **block** or a **warning** (`CHECKS`). It reads the working roster, drafts included, because the point is to know
  before publishing. `findings.ts` loads its input from the database.
- **A block stops the publish.** `publishChecked` refuses to publish a site's days while a shift there has a block
  nobody let through. An owner or admin (`roster override`) lets a shift through with a reason; the reason, who
  and when are kept on the shift (`shifts.override`) and as a `roster.override` event. It covers the blocks the
  shift has at that moment: a new kind of block stops it again. Warnings never stop anything.
- **Rule values live in code**, per country, each with the day it holds from, its source, the day it was read
  there, and a `doubt` where the reading is not certain (`rules.ts`). There is no table and no screen to change
  them: a change in the law is an update of the app, and the screen "The numbers the checks use" shows every value
  with its source. A country without a rule set is not checked and publishes as before.
- **Every check can be switched off per business.** John asked (2026-12-12) that the limits are optional. The
  company setting `roster.checksOff` lists the checks an owner or admin switched off on "The numbers the checks
  use"; a check that is off says nothing, so it neither blocks nor warns. All are on to begin with, the change is
  written to the security log, and the setting is part of a backup. The values themselves stay in code.
- **Papers are rows with dates** (`staff_documents`): a kind and the days it covers; the checks need nothing more.
  The paper itself is optional (`staff_files`): its type is read from its bytes (PDF, Word, OpenDocument, JPG, PNG),
  it is at most 10 MB, it is stored sealed with the server's key (context `staff_files.data:<id>`) and is refused
  on a server without a key. Papers, student hours and national numbers are HR data (`hr`): owners and admins only.
  Every download and every look at a national number is written to the security log; files and national numbers
  can't be reached with an API token.
- **Uploaded files are not in a business backup.** They are sealed with the server's key, which a backup file must
  not depend on, and they would make every backup large. The nightly copy of the whole database holds them.
  The documents themselves (kind, dates, note) and student years are in the backup.
- **The Dimona list is worked out, the declarations are recorded.** `dimonaLines` gives one line per shift for
  extras and oral flexi-jobs, one per contract and quarter for students (with planned hours, every started hour of
  a shift counting as one) and written flexi-jobs, and one at hire for everyone else; none for agency staff. A
  person files on the RSZ's site or through the social secretariat and marks the line; the mark is a row in
  `dimona_declarations` (unparked for this) that keeps what was declared. When the roster differs from the last
  record the line asks for a change, and for a cancellation when the work is gone. The CSV file uses the Dimona's
  field names; national numbers are in it only for `hr`.
- **Reminders and late notice are read, not stored.** `reminders` works out what is due when asked. `lateChanges`
  reads the `roster.published` events to say who on a changing part-time roster was told later than the notice
  term, and whose shift was taken away inside it.

## Not certain
The values with a `doubt` were read from public pages, not confirmed by a social secretariat: the end time for 16
and 17 year olds in horeca (23:00 used), and the notice term for a changing part-time roster (3 working days for
joint committee 302 used; the law says 7 without a sector agreement). Overtime is counted from planned hours above
contract hours, not from hours worked. The deadline for cancelling a day's Dimona is taken as the end of that day.

## Consequences
- A business that plans students, flexi-jobs or extras must put their papers on record before it can publish, or
  have an owner let the shifts through. An existing roster is not touched; the next publish is checked.
- Messages of the checks are written by the server, in English, until the server's texts are translated.
- Same-day Dimona corrections from clock-in and a block on clocking in belong to phase 4.
