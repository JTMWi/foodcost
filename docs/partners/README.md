# Telling partners what happens (ADR 0049)

This is for the developer of a program that wants to be told what happens in a Foodcost business: an order sent from the till, a dish
ready in the kitchen, a sale or refund closed, a drawer counted. The business adds your program in its back office (Integrations, Partners)
with your https address and the events it should get. You get nothing until a business does that, and a business can pause or remove you
at any time. Your program can only be told things: it cannot change anything in Foodcost.

## What arrives

One `POST` with a JSON body to the address the business typed. Headers:

| Header | What it holds |
| --- | --- |
| `content-type` | `application/json` |
| `x-foodcost-event` | the event name, for example `sale.closed` |
| `x-foodcost-event-id` | an id that is the same on every try of one message: use it to ignore a message you already handled |
| `x-foodcost-timestamp` | the moment it was signed, in milliseconds since 1970 |
| `x-foodcost-signature` | `v1=` and a hex signature. While a business changes its secret over, two signatures joined by a comma |

The body is `{ "id", "type", "at", "siteId", "data" }`. `id` equals the event id header; `at` is when it happened, in milliseconds; `data`
depends on the event (below). Money is in whole cents. A message holds ids, amounts, product names and counts: never a person's name, a
note, a staff id, a gift card code or a national number.

Answer with any `2xx` status as soon as you have the message (do the real work afterwards). Anything else, or no answer within 10 seconds,
counts as a failure: Foodcost tries again after 1, 5, 15 and 60 minutes, then every few hours, and gives up after a day. A slow or dead
partner never slows a till or a kitchen.

## The events

| Event | Sent when | `data` |
| --- | --- | --- |
| `order.sent` | an order is sent to the kitchen from the till | `orderId`, `readyAt`, `lines[]` with `lineId`, `productId`, `quantity` |
| `ticket.live` | a sale is started, or a line is added to one that is still open at the till (told best effort; no price) | `ticketId`, `what` (`started` or `line_added`), `productId`, `quantity` |
| `order.ready` | a kitchen display marks dishes done | `orderId`, `lineId`, `doneLines`, `lines`, `allDone` |
| `sale.closed` | a sale or refund is closed | `saleId`, `kind` (`sale` or `refund`), `refundOf`, `ticketNumber`, `businessDate`, `channel`, `totalCents`, `lines[]`, `payments[]` |
| `cash.counted` | the till counted its drawer at close | `countId`, `businessDate`, `expectedCents`, `countedCents`, `differenceCents` |

Training sales and orders are never sent. New events can be added later, and a message may get new fields: ignore what you do not know.

## Checking the signature

The signature is HMAC-SHA256, with the partner's secret, over the text `<timestamp>.<raw body>`, written as `v1=<hex>`. Check it on the
raw body, before parsing. Refuse a message whose timestamp is more than 5 minutes from your clock, so a saved copy cannot be sent again.

* Node: [`verify.mjs`](verify.mjs)
* Python: [`verify.py`](verify.py)

The secret starts with `whsec_`. The business sees it once when it adds you; keep it like a password. When the business makes a new one,
the old one stays valid for 24 hours, so check against both while you switch.

## Trying it before any business has added you

Every Foodcost server has two public test routes. They touch no business, store nothing and log nothing, and allow 30 tries a minute.

* `GET /api/partner-sandbox/samples` gives one signed sample message for every event and the sample secret
  (`whsec_sample_0000000000000000000000000000000000000000`). The sample is signed for the moment you ask, so it stays fresh for 5 minutes.
* `POST /api/partner-sandbox/echo` takes a message the way you receive it (the same headers and body) and says whether the signature
  fits, how old the message is, and which fields it has. It checks against the sample secret, or against the one you put in the
  `x-sandbox-secret` header. **Use a throwaway secret there, never a business's real one.**

In the back office, the Partners page also has a test message button, which sends a real signed test message to your address.

## Calling in: putting an order in the kitchen

A business can give you a key for one of its sites. Send it as `Authorization: Bearer <key>` to `/api/partner/v1`:

| Call | What it does |
| --- | --- |
| `GET /menu` | the takeaway menu of the site: dish ids, names, descriptions, allergens, price in cents, `soldOut` |
| `POST /orders` | `{ "reference": "your-own-id", "label": "Web 1", "note": "...", "readyAt": 1798000000000, "lines": [{ "menuItemId": "...", "qty": 2, "note": "..." }] }` books a takeout order. `reference` (1 to 64 characters, no spaces) is yours: sending it again answers `200` with the same order and books nothing twice. `readyAt` is optional: a moment in the future, within the days ahead your key allows. |
| `GET /orders/<reference>` | `state` is `waiting`, `in_progress`, `ready` or `cancelled` |

Each key has its own limits (orders an hour, lines in an order, days ahead); past them you get a `400` that says which. A key that is wrong or revoked gets
`401`, and too many asks get `429` with `Retry-After`. You never see a cost, a person, a table or an order you did not book.
