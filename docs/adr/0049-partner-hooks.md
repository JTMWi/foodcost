# 0049: Partner hooks, telling other programs what happens

Status: accepted, phase 1 built (29 Dec 2026). Phases 2 and later wait for John's go.

## Context

Some tills call partner web apps while a sale is going on and let the partner change what happens next. Ours only tells Foodcost about things after the fact. John wants partners to be able to hear from, and later answer, the till. The plan, with John's answers, is the doc "Two-way partner hooks for the till: plan" in the project.

## Decision

- Two kinds of hook, both through Foodcost, never from the till hub to a partner (the hub keeps no third-party network access, so the certified till's security review stays small). **Tell hooks** are one way and after the fact. **Ask hooks** (a question during a sale, answered in 3 seconds, failing open) are a later phase and need a till change.
- Phase 1 is tell hooks only, in Foodcost, with no change to either till and none to the till contract. The events are `order.sent`, `order.ready` (a kitchen display marked dishes done), `sale.closed` (a sale or refund) and `cash.counted`. They come from what the till already sends and from the kitchen display (`apps/server/src/partner-feed.ts`, the one place that says which words leave the server). Training events are never passed on.
- A partner gets ids, amounts, product codes and counts. Never a person's name, a table's or guest's label, a note, a staff id, a gift card code or a national number.
- `packages/partners` (`@foodcost/partners`, on `@foodcost/db` only): `partners` (name, https address, sealed secret, events, sites, on or paused) and `partner_deliveries` (the queue and the log in one), migration 0118, both `NOT_BACKED_UP`: a restore must not bring back old secrets or resend old messages. A message is queued inside the transaction of what happened (`queuePartnerEvent`), so it is queued if and only if the thing happened, and once per thing (`key`).
- Each message is JSON over https with `X-Foodcost-Event`, `-Event-Id`, `-Timestamp` and `-Signature` (`v1=<hex HMAC-SHA256 of "<timestamp>.<body>">`). While a secret is being changed over, the header holds a signature for the new and the old one for a day. A partner refuses a message older than 5 minutes and uses the event id to ignore repeats. `verifySignature` is the code partners are given as an example.
- The call (`httpsPostGuarded`) refuses addresses that resolve to a private network, follows no redirect, keeps 2,000 letters of the answer and gives up after 10 seconds. An address typed as a private IP, `localhost`, `.local` or `.internal` is refused when it is saved.
- A partner that is down never slows anything: a message is tried again after 1, 5, 15, 60, 120, 240 and 480 minutes, then marked failed (or at once after a day), and a partner failing three times in one round is left alone until the next. The owner sees the log and can send a failed message again. The log keeps 14 days.
- Only the owner side: `settings write`, behind the back office door, and the password again to add a partner, change its address, make a new secret or remove one (`apps/server/src/partner-routes.ts`, `/partners`, `APP_ONLY`; back office Integrations, Partners). The secret is answered once. Up to 20 partners.
- No public partner programme: businesses approve partners themselves (John, 29 Dec).

## Phase 2: what a partner developer is shown

`docs/partners/` is the published description (README with the headers, the body, the four events, retries and how to check a signature;
`verify.mjs` for Node and `verify.py` for Python, both tested against the server's own signing). Two public routes in
`apps/server/src/partner-sandbox-routes.ts` touch no business and store or log nothing, with 30 asks a minute per address:
`GET /api/partner-sandbox/samples` (one signed sample message per event, from `packages/partners/src/samples.ts`, signed with the published
`SAMPLE_SECRET`) and `POST /api/partner-sandbox/echo` (takes a message as a partner receives it and says whether the signature fits, how old
it is and which fields it has; it checks against the sample secret or the `x-sandbox-secret` header, so developers are told to use a
throwaway one). `apps/server/test/partner-sandbox.test.ts` keeps the samples' fields equal to what the server really sends.

## Phase 3: ask hooks

A business may give a partner up to five questions the till may ask (`partners.hooks`, JSON of `{ id, kind, label, mustAnswer }`; kinds
`lookup`, `discount`, `payment`; added or changed only with the password again). Foodcost is the broker: the hub never calls a partner.
- Contract 0.13.0 (`packages/till-contract/src/hooks.ts`): `HookOffer` in `TillSettings.hooks` (told only to a hub whose `x-till-contract`
  says 0.13.0 or later, `readsHooks`), `HookAsk`, `HookAnswer`, `POST /api/till/v1/hooks/ask` (`tillClient.askHook`).
- `packages/partners/src/asks.ts` (`askPartner`): the partner is asked signed (event `ask.<kind>`), has 3 seconds, and must answer with JSON
  signed the same way (headers `x-foodcost-timestamp` and `x-foodcost-signature` over `<timestamp>.<body>`). Anything else (late, down, not 2xx, unsigned,
  signed wrongly, old, cut off, not JSON, a paused partner, a removed hook, a Training sale) is `unavailable`, never an error. Five failures in a
  minute and the partner is left alone for a minute (in memory). `readAnswer` cuts the answer down: a line of 120 letters, a whole percentage 1 to
  100 per product that is on the bill (once each), a payment accepted only by a plain `true`, a reference of 80 letters. Each ask is one row in
  `partner_deliveries` (`ask.<kind>`, sent or failed) for the owner's log, without the card or room number the person typed.
- The till applies a proposed discount as its ordinary discount; a partner never edits a registered ticket. A payment a partner accepts is
  registered as another way of paying (`OTHER`), and the certified till does that in Training mode only until the certifier has agreed, like gift
  cards (till ADR 0012). Hooks are off until an owner adds one, and the till has its own off-by-default switch.

## Phase 4: live events

- Contract 0.14.0 adds the till event `ticket.live` (`TicketLive`): `what` is `started` or `line_added`, with the product and how many for a line and
  nothing else (no price, label, note or person). It is told best effort: the till carries on if it cannot send it, a sale never waits for it and it is
  never a fiscal record. Foodcost keeps nothing of it, moves no stock and does not show it to the kitchen; `recordTillEvent` answers `recorded` and the
  route tells partners (`ticket.live` in `PARTNER_EVENTS`, the till's event id is the delivery key, so a resend tells nobody twice; Training is never told).

## Phase 5: partners calling in

- An owner makes a key for one partner at one site (`partner_tokens`, `partner_orders`, migration 0119, both `NOT_BACKED_UP`). The token is
  `<company id>.<32 characters>`, shown once, only its SHA-256 kept. Making and revoking a key ask for the password again (`settings write`, back office door).
- The partner calls `/api/partner/v1` with `Authorization: Bearer <key>` (`apps/server/src/partner-call-routes.ts`): `GET /menu` (the takeaway menu of that site, customer fields only),
  `POST /orders` (a takeout order, parked until shortly before `readyAt`, labelled with the partner's name unless it sends a label) and `GET /orders/:reference`
  (waiting, in progress, ready or cancelled; only an order that key booked). The one scope today is `orders.create`.
- Every key has limits of its own: orders an hour (start 30, at most 600), lines in an order (20, 60) and days ahead (7, 90). The partner sends its own
  `reference`; the same key and reference give the same order, so a resend books nothing twice. A sold-out dish, a dish off the takeaway menu or without a
  price is refused; the daily limit of a dish and a site that signs at its till refuse as for the online page. A key stops working at once when it is revoked,
  its partner is paused or removed, or food costing is off. The same plain 401 for every one of those and for a key that was never valid; an address that keeps
  guessing is slowed (429). A key's asks are slowed to 120 a minute.

## Not built yet

- A partner chooses sites through the API (`siteIds`) but the screen tells about every site. `order.sent` is sent for the till's orders, not for orders booked on a phone.
- A key that may do more than put orders in (read stock, change a price) is not offered.
