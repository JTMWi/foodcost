# 0026 Shift swaps and a private calendar address

Date: 2026-12-13 · Status: accepted

## Context
John wants staff to arrange swaps among themselves, with a manager's yes, and to see their shifts in their phone's own
calendar. A mobile app, push messages, other countries and Dimona filing stay parked.

## Decision
- **Offers.** `shift_swaps` (migration 0028). A person offers a shift staff were told is theirs: to anyone who can do its
  position, to a named colleague, or as a swap for a colleague's told shift. A colleague says yes (a named colleague may
  also say no); then a planner answers. Status: open, taken, approved, refused, withdrawn, expired. The offerer may take
  an offer back until the planner answers. One active offer per shift.
- **Nothing moves before the planner's yes.** A yes frees the first shift, hands over the second, gives the first, through
  `updateShift` (so overlaps and approved time off still refuse), then publishes just those shifts through
  `publishChecked`. A blocking check stops it with "Not approved: ..." and the whole answer is rolled back (one
  transaction). Everyone concerned is told by the publish (and mailed, ADR 0025). A refusal mails both people.
- **Offers end when the shift starts** (checked in the site's time zone every time an offer is read or changed), or when the
  shift is taken off. A take must fit the taker's own roster (a swap is checked when both move).
- **Who.** A person's own offers are found from the login, as for every `/my` route. Planners (`roster write`) see the list,
  and answer with `roster publish`, because a yes publishes. Not in the backup file: offers are short-lived and the roster
  itself is backed up.
- **Calendar address.** `calendar_feeds`: one per person, `<business id>.<43-character random secret>`, only a SHA-256 hash of
  the secret is kept, shown once when made; making a new one replaces it, removing it ends it. Served without a sign-in
  at `/api/calendar/<token>.ics` (iCalendar, UTC times): the person's told shifts from 7 days back to 60 days ahead, with the site
  and position, the note staff see and no end time where staff are shown none. Unknown, replaced, removed and
  archived-person addresses, and a business with shift planning off, all get the same plain 404; one address may ask 30 times a
  minute. Not in the backup file: after a restore people make a new address.

## Not done
Push messages, a mobile app, offers across businesses, and a limit on how many swaps one person may make.
