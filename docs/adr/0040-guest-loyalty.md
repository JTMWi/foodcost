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

## Birthday reward (migration 0100)
John's L8: optional. `loyalty_programs.birthday_points` (0 = off, the default) is the points a guest gets once a year; the program refuses a
reward while the birth date is not asked. It is given by hand, never automatically: the card lookup at the till answers `birthday: { points }`
only when the program gives one, the guest has a birth date, the birthday is within seven days either way (29 February counts on 28 February in
a common year, the turn of the year is handled) and none was given for this year; staff then press "Give birthday points" (`POST
/loyalty/birthday`, `loyalty redeem`). The ledger line is kind `birthday` with the year in `day`, so the unique index on guest, kind and day lets
one in per year even if two phones try at once. The birth date is opened from its seal inside `birthdayDue` for that one question and never
leaves: the answer is only the points, and a test checks the answer holds no birth date.

## Security review (21 December 2026)
Read: the guest's public pages (`loyalty-page-routes.ts`), the staff routes, the ledger and guest code, the wallet signer, the backup restore.
Held up: the page escapes every typed value and sends no script; the card's secret is 256 bits and compared in constant time, the code 60 bits, with
the same 404 for every failure and a limit per address; the secret is the only credential so a forged form from another site can do nothing
(no cookie rides along); every page sends `no-store` and no referrer; details are sealed and opened only for the export and the one birthday
question; the ledger and consent log refuse changes; no report reads the tables; the wallet card holds only the code.
Changed now: a hand correction of a balance is also written to the security log (`loyalty.balance_adjusted`).
Open, for John to decide (none is a way in from outside; they are about staff and about what the lawyer must say):
1. **L4 is built (22 December, see below)**; it was: John agreed that a reward above a set value needs the guest to confirm on their own page. Today anyone with
   `loyalty redeem` who has the code (a photo of the QR is enough) can spend points. Needs a threshold setting and a confirm button on the card page.
2. **L7 is built (21 December, see below)**; it was: no alarm yet for a person who credits or redeems oddly (many credits to one card, credits of round large sums, a card
   used by the same person every day). The ledger already holds who did what, so the alarm can read the ledger only, as agreed.
3. **Promotions need a double opt-in (built, 22 December, see below)** before any mail is sent: the join form takes any email address, so a stranger can tick the box for
   someone else. Phase 5 must send a confirmation link first and treat an unconfirmed box as no.
4. **Age**: with the birth date not asked, the 16-year limit is only a sentence on the page. A lawyer should say whether that is enough.
5. **The birthday offer tells staff** that the guest's birthday is within seven days. That is the least that makes the reward work by hand;
   switching the reward off (0 points) removes it.
6. A client address that cannot be told (no proxy set up, `unknown`) shares one bucket for the limits; set `TRUSTED_PROXIES` on a server behind a proxy.

## Not built
Google and Apple Wallet,
the lookup and the reward as a discount at our own till (needs the certifier's answer, till ADR 0011 questions), promotions and email, the
birthday reward, a security review.

## Questions outside
For the lawyer: the consent texts, the age limit of 16, the retention time. For the certifier: a reward as a discount on a fiscal receipt and a
refund after it.

## Wallet cards (phase 3: Google Wallet)

John's answer L1: a plain QR first, then Google Wallet, then Apple Wallet, and the business owner holds the accounts (no hosted issuer).

- The card page shows "Add to Google Wallet" once the business has filled in its Google details (issuer ID, service account email, name, logo address, colour, private key). The link is `https://pay.google.com/gp/v/save/<JWT>`, signed RS256 with `node:crypto` using the owner's own service account key, so there is no dependency and the server calls nothing at Google: the guest's browser takes the card there.
- The pass is static and carries only the opaque card code (as the QR and the account id) and the business's words. No name, no balance, no email: a lost phone shows nothing, and the guest page stays the only place that shows points. Updating a pass with live points would need calls to Google's API with the owner's key; it is left out until John asks for it.
- Settings are the company setting `loyalty.wallet` (`settings write`, so owners and admins). The key is sealed with context `company_settings.value:<company>:loyalty.wallet`, saved only after the password again, never answered (only whether one is saved and its last characters) and never in a backup (`BACKED_UP_SETTINGS` is an allow list). Removing the key removes the button.
- Doubt: the claim layout (`loyaltyClasses`/`loyaltyObjects`, `QR_CODE` barcode, `reviewStatus`) is written from Google's published Wallet pass format and was not tried against a live issuer. Until Google approves the issuer for production, only the test users listed in the Google console can save the card. Whoever sets it up should try one card first.
- Apple Wallet (a signed `.pkpass`, an Apple developer certificate, about 99 USD a year) comes after this and needs a decision on the signing code.

## Odd activity list (L7, 21 December 2026)
John asked for it after the review. `packages/loyalty/src/alarm.ts` (`oddActivity`, pure `oddActivityIn`) reads the ledger only and flags, per staff
member and 7-day window: many credits to one card (5 or more), a credit far above that person's usual (5 times their median, at least 100 points,
once they have 10 credits), many rewards given (5 or more) and many hand corrections (3 or more; refunds are not counted). Only lines that name a staff
member are looked at. `GET /loyalty/odd-activity?days=` (7 to 90, default 30) needs `settings write`, so owners and admins; the answer names the
person and the first six characters of the card, never a guest. It blocks nothing and tells nobody: a list is a reason to ask, not proof.
The numbers are in `LIMITS` and are a first guess; they should be tuned after real use.

## The guest confirms big rewards (L4, 22 December 2026)
John asked for it after the review. The program has one number, `confirm_from` (migration 0101), counted in the reward's own unit (points or
stamps); a reward whose cost reaches it needs the guest's yes, 0 means never. `startRedeem` (`packages/loyalty/src/ledger.ts`) takes a small
reward at once and, for a big one, makes an ask (`asks.ts`, table `loyalty_asks`: ids and a state, no personal data, `NOT_BACKED_UP`) and takes
nothing. The ask lives ten minutes; a new ask for the same guest withdraws the one before. The guest sees "Please confirm" on their own card
page and answers Yes or No there (`POST .../ask/:askId/yes|no`, the card's secret address is the only credential, as for every other page of
the card). Staff look at `GET /loyalty/asks/:id` and, once it says `confirmed`, send the redeem again with `askId`. `redeemReward` itself
refuses a big reward without a confirmed, unused, unexpired ask of that guest and that reward, and marks it used in one conditional update, so
no route and no second phone can skip or reuse it. Staff can withdraw an ask (`POST /loyalty/asks/:id/cancel`). Nothing is taken from the
balance until the redeem goes through; a "no", a withdrawn or an expired ask changes nothing.

## Special offers need a second yes (22 December 2026, migration 0103)
Review point 3, as John decided: a tick on a form is not an agreement, because anyone can type someone else's address.
- The box on the join page and on the card starts the second step and writes nothing to the consent log. `startOptIn` (`packages/loyalty/src/optin.ts`) makes a random secret, keeps only its SHA-256 in `loyalty_optins` (`NOT_BACKED_UP`, no personal data, seven days, one open row per guest, not within ten minutes of the last one) and returns the guest's address and first name to the server file, which queues the mail (`queueMail`, kind `loyalty`, sent by the usual mail sender; the mail says who it is from and what to do, and that doing nothing sends nothing).
- The link opens a page with a button (`GET` changes nothing, so a mail scanner that fetches links agrees to nothing); the button (`POST`) calls `confirmOptIn`, which spends the row once and only then writes the yes with `how` `email`. Erasing a guest, closing a card or stopping the offers deletes the open rows.
- `consentsOf` and `guestsWhoAgreed` count a promotions yes only when its `how` is `email`. A yes written another way, including one from before this change, is not an agreement and shows as no on the card.
- Without a mailer on the server, or when the program asks for no email address, the box is not offered; a join that ticks it without an address is refused with a sentence. A card with no address says why it cannot get offers.
- The checks per address are the page's own (60 asks a minute, 20 mails an hour). Not built: sending a promotion (a message to the guests whose latest yes is `email`, with a stop link in it), which is a phase of its own.


## Review of the guest pages and the wallet link (22 Dec)

Read in full: the public pages, the key check, the asks, the wallet settings and the save link. No change to the code was needed. What holds:
- A card page is found only by company, code and key together; the key is compared in constant time against a hash, and an unknown business, a switched-off part, a closed card or a wrong key all give the same plain 404.
- The pages send `no-store`, `no-referrer` and `noindex`, run no script, and every post (choices, answer to an ask, closing) needs the secret address, so another site cannot send one for a guest.
- The Google link holds the card code and the business's words only, never the key, a name or a balance (a test checks both). The Google key is sealed, saved only after the password again, never answered and not in a backup.
- Known and accepted: a pass already saved in a guest's wallet keeps showing its old code after the card is replaced or closed (the code then opens nothing); the limit per client address (60 asks a minute, 10 new cards an hour) counts every guest as one while `TRUSTED_PROXIES` is empty behind a proxy, which the server already logs once.

## The guest pages in Dutch, French and English (23 Dec)

John chose "phone language, guest can switch". A guest has no sign-in and no person setting, and nothing may be stored about them for this, so the language is worked out on every request: a tapped link (`?lang=nl|fr|en`) wins, else the phone's `Accept-Language` in its own order of preference, else English. The choice is carried in the address of the next page (forms and the redirect after joining add `?lang=` when the guest tapped a link or the language is not English); no cookie, no stored field. Pages say `Vary: Accept-Language` and set `<html lang>`. The words are in `apps/server/src/loyalty-page-texts.ts` (informal je/tu, glossary D3), as one dictionary per language with a test that English pages are unchanged. Left English on purpose for now: the confirmation mail for special offers (the mail queue holds English only) and the refusals thrown by `@foodcost/loyalty` (shown as written).

## Sending special offers (27 December 2026, migration 0105)

John chose to build the sending as one step: a person with `loyalty write` writes a subject and a message and sends it to every guest who has an open card, an email address and a confirmed promotions yes (the double opt-in of migration 0103). Nobody else is ever on the list, and the purpose stays the same: the address is used for offers the guest agreed to, nothing else.

- Sending needs the password again and is written to the security log (`loyalty.mailing_sent`, a count only). It is refused when the server has no mail set up, and it sends to at most 5000 guests. Each guest gets a mailing once.
- The mail is the staff's own words in a frame (greeting, business name, why you get this, stop link). The language of the frame is chosen by the sender, because we do not store a guest's language.
- Each mail has its own stop link `/api/guest/stop/<company>/<token>`. Only the SHA-256 of the token is kept (`loyalty_mail_sends`). Opening it only shows a button, so a mail scanner changes nothing; pressing it withdraws the promotions consent with `how` `email`. The page gives the same 404 for any wrong link.
- `loyalty_mailings` keeps the subject, message, language and the number of recipients; it holds no guest. `loyalty_mail_sends` links a guest to a mailing and is deleted when the card is closed or the guest is erased. Neither table is in the backup.
- The confirmation mail now follows the language of the page the guest used. The messages of `InputError`s from the package stay English.
