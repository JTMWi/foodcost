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

## Phase 2 (staff and guest screens)
- **Guest page**, server-rendered plain HTML like the quote page (`apps/server/src/loyalty-page-routes.ts`): no sign-in, no script, no cost,
  the same 404 for any reason, rate limited per address. Join at `/api/guest/join/<companyId>` (the QR the business prints, `GET
  /kitchen/loyalty/join-link`), two unticked boxes (points required, promotions optional), card at `/api/guest/card/<companyId>/<code>/<key>`
  (the QR of the code, balance, rewards), with switches for promotions, export and erase. The code is the only thing on the QR.
- **Staff routes** (`loyalty-routes.ts`, `loyalty redeem`): look up a card (answers first name, balance, rewards only), sign a guest up
  at the till (the guest says yes to staff; promotions stay off), credit a sale typed in euros (the phone's attempt id is the sale id, so a
  retry counts once), give a reward, replace a card, adjust with a note, export and erase (erase asks the password again). All logged.
- **Back office** `Loyalty` (program, rewards, join link and QR) and the phone app's `#loyalty` (scan or type the code, credit, reward, sign up).
- Rewards given at the till are booked, not applied: the cook takes them off the bill by hand until the till link exists.

## Backup (phase 2b)
The seven tables are the backup part `loyalty` (ninth part; a backup of everything holds it, a backup of recipes or prices never does), written by
`gatherBackup` and restored only by `packages/backup/src/loyalty-restore.ts`. The rules: only into the business the file came from; a guest that
has a row here, even a blank erased one, is never touched, so an erased guest does not come back; a guest with no row comes back whole (details,
cards, consents, ledger), so a balance is the same sum and a spent balance stays spent; the program and rewards come back only while none are set
up here; a detail this server's key cannot open comes back empty and the restore says so. A backup file made before an erasure still holds that
guest's details until the file is pruned (nightly files by the number kept); for a request to erase that must reach the files too, delete the
older files in the back office, Backups. `loyalty-restore.ts` is the one allowed exception in the purpose test.

## Not built
Google and Apple Wallet,
the lookup and the reward as a discount at our own till (needs the certifier's answer, till ADR 0011 questions), promotions and email, the
birthday reward, a security review.

## Questions outside
For the lawyer: the consent texts, the age limit of 16, the retention time. For the certifier: a reward as a discount on a fiscal receipt and a
refund after it.
