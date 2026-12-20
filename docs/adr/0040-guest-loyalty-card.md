# 0040 The guest loyalty card

Date: 2026-12-20 · Status: accepted (phase 1, the core, built; the guest page, the scan, wallet cards, the till and promotions come next)

## Context
John wants guests to collect points and get offers by showing a QR code at checkout, with one rule above the rest: **what is kept about
a guest is used only for participation in promotions and loyalty points** (19 December 2026). He chose a QR code over any link to payment
card details. The plan doc "Plan: guest loyalty card with a QR code" holds the design, the wallet options, the questions for the certifier
and for a lawyer, and decisions L1 to L11. On the wallet he chose: plain QR first, then Google Wallet, then Apple Wallet, each business
owner holding their own accounts (L1). The rest of L2 to L11 stand as the plan recommends until he changes them.

## Decision
- **One optional part, `loyalty`** (ADR 0034): `apps.loyalty`, off until a business chooses it, stands on nothing. Off closes `/loyalty`
  (403 `appOff`); data stays. Links to the till and to mail will appear when both parts are on and leave no gap when one is off.
- **Rights** `loyalty read|write|redeem|adjust` (owner, admin, manager; preset `scan_loyalty` for read and redeem). Not for cooks, chefs,
  front of house or viewers unless a business gives them through a role of its own.
- **Purpose is kept in code.** `packages/loyalty` (`@foodcost/loyalty`) depends on `@foodcost/db` only, and `apps/server/test/loyalty-purpose.test.ts`
  lists every file that may name guests' tables or import the package: a report, a price comparison or an AI feature that reaches for guest
  data fails the build. The paths are `APP_ONLY`, so no API token reaches them. A later phase that needs another file adds it to that list.
- **Tables** (migration 0094): `loyalty_guests` (first name and email optional and sealed, `last_activity_at`, `closed_at`), `loyalty_cards`
  (the code sealed so the guest's page can show it again, with a hash to find it by; a second hash for the key in the address of the guest's
  page), `loyalty_consents` (purpose `points` or `promotions`, given or taken back, the version of the words seen, when and how) and
  `loyalty_ledger` (units earned, spent, expired, adjusted or reversed, with a unique `ref` so a resend counts once). No phone number,
  address or birth date, and never what was bought: only the sale's total and its id.
- **The code is a random value, not a link** (`codes.ts`): 130 bits with a check character, `FC1-...`. Scanning someone's card shows text and
  opens nothing. The guest's page has a different secret, so a code never opens a page. Only hashes are used to look either up.
- **Two separate choices.** The card needs the consent to collect points; promotions are a second consent, never ticked for the guest.
  Taking points back closes the card and erases the guest; taking promotions back only stops promotions.
- **Erasing** (`eraseGuest`) deletes the cards and consents and empties the name and email; the row stays with `closed_at`, so the ledger's
  counts remain and name nobody. `exportGuest` gives the guest everything held. `replaceCard` makes a new code and key and ends the old ones.
- **One engine** (`program.ts`, the setting `loyalty.program`, in the business backup): units earned on a sale (points mode: one for each
  `centsPerUnit` of the total after discounts; stamps mode: one a day for a sale over a minimum) and rewards that cost units: a free dish
  (which at the till is a discount of 100% on that line, as ADR 0007 of the till already allows) or a percent off a line. A reward is never
  a payment method.
- **Counted once.** `earn`, `reverseSale` and `redeem` write one ledger entry per `ref` (`earn:<sale id>`, `reverse:<sale id>`,
  `redeem:<request id>`), checked before writing and by a unique index, and take a per-guest lock on PostgreSQL. A refund takes back what its
  sale earned. A hand correction needs a reason, is logged with the person and may not take a balance below zero.
- **Expiry** (`maintenance.ts`, `nightly`): units unused for `pointsExpireMonths` (12) expire; a card with no activity for
  `accountIdleMonths` (24) is erased. Months are counted as 30 days. These are the plan's suggestions, to be confirmed with a lawyer.

## Not in this phase
- **Not wired to a schedule.** `nightly` is not called by the server yet: guests with an email are to be warned 30 days before an
  erasure, and that needs the mail step. Until then no guest can exist (there is no way to join), so nothing is lost.
- **Not in the business backup.** The four guest tables are in `NOT_BACKED_UP` (the nightly copy of the whole database holds them); a
  restore that can never bring back an erased guest needs a small erasure list of its own, which is a later step. The program's rules and
  the switch are in the backup.
- No guest page, no scan at the counter, no wallet cards, no till message (contract 0.5.0 is a proposal), no promotions. The questions for
  the certifier (what a reward discount, a zero line and extra receipt text may look like) are in the plan doc and must be answered
  before the till step.
- Not read by a lawyer. The consent wording, the age limit, the retention times and the terms of the scheme are the plan's list.
