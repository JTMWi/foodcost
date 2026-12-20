# 0039 Guest loyalty

Date: 2026-12-20 · Status: accepted (phase 1, the core, built; the guest's page, the back office screen, scanning at the till, wallets, the link to our own till, promotions and the backup come next)

## Context
John wants a loyalty programme for guests: points or stamps, rewards, a QR card, later a wallet pass and a till link. The plan doc
"Loyalty: plan" (20 December 2026) holds the phases and the decisions L1 to L11; he answered them on 20 December. A loyalty card holds
personal data of guests (a first name, an email address, a birth date), so the shape of the code is part of the decision.

## Decision
- **One optional part, `loyalty`** (ADR 0034): `apps.loyalty`, on until switched off, needs nothing, off for a shift-only install.
  Off closes `/loyalty` (403 `appOff`); data stays. Rights `loyalty read`, `write`, `redeem` and `adjust` (owner, admin, manager; presets
  `run_loyalty` and `take_loyalty`).
- **A package that knows nothing of the rest.** `packages/loyalty` depends on `@foodcost/db` only, and only `apps/server/src/loyalty-*.ts`
  imports it. No report, recipe, stock or book code reads its tables (a test in `apps/server/test/loyalty.test.ts` checks both). What a guest
  gives for points is used for points and nothing else.
- **Consent is a log.** `loyalty_consents` is append-only (triggers): membership for points is one purpose, promotions a second one that is
  asked separately and never ticked beforehand. Each row has the purpose, the text version, how it was given and when. Withdrawing points
  closes the card; withdrawing promotions keeps it. A guest must be 16 or older (L11).
- **Details are sealed.** First name, email and birth date are sealed with context `loyalty_guests.<column>:<id>`. What a business asks for
  (first name, email, birth date: off, optional or required) is the programme's setting (L3, L8).
- **The ledger holds no purchase.** `loyalty_ledger` is append-only and keeps points, stamps, the sale id, site, day and the person who
  credited it: never a dish, an amount or a payment. Unique indexes make a credit for one sale, and one stamp a day, happen once. A refund is
  a reversal line. Corrections are an adjustment with a note of at least three characters (L7: an alarm for odd adjustments will read the
  loyalty ledger only, never staff reports).
- **Earning** (L5): points per euro, per item or per purchase, for all items or for certain ones; or a stamp card (one stamp a day over a
  minimum). Rewards are an item or a percentage off a line, paid in points or stamps (L9). One balance for the business, or one per site (L10).
- **Expiry** (L6): a card with no visit for a number of months the business chose (24 to start) loses its points, closes and is blanked.
  `startLoyaltyExpiry` looks every six hours. The warning mail waits for the mail and promotions phase.
- **Erase and withdraw keep the row, blank.** The guest row stays with its details removed, so the append-only ledger and consent log
  remain intact and anonymous; `exportGuest` gives a guest what is kept about them.
- **Not yet in the backup**: the seven tables are in `NOT_BACKED_UP` with that reason. A restore has to keep sealed fields, the append-only
  log and a spent balance from coming back; it is built with phase 2. The nightly copy of the whole database holds them.

## Not built
The guest's page (`/g/`), the back office screen, scanning and crediting in the phone app, Google and Apple Wallet, the lookup and the reward
as a discount at our own till (needs the certifier's answer, till ADR 0011 questions), promotions and email, the birthday reward, a security review.

## Questions outside
For the lawyer: the consent texts, the age limit of 16, the retention time. For the certifier: a reward as a discount on a fiscal receipt and a
refund after it.
