# 0042: Orders from guests (online ordering)

Status: accepted (20 Dec 2026, phase 3 of the kiosk, scale and online sales plan, first slice)

## Context

John wants guests to order without staff: from the business's own web page, later on a kiosk, and later still with payment (Mollie). Payment, and the fiscal ticket for an order paid before pickup, wait for the certifier (questions 46 to 51 in the certifier document). The first slice is only the door: a guest picks dishes and a pickup time, and pays at pickup.

## Decision

- An optional part `apps.online` (off until chosen, needs food costing and stock: `APP_NEEDS`). It closes `/online` and the public order address; a business without it never exposes either.
- `packages/online` (`@foodcost/online`, on `@foodcost/db` only). Tables `online_pages` (one per site: a secret `code`, an on/off switch, the least notice in minutes) and `guest_orders` (what the guest typed, the kitchen order it became, the guest's own code, `pay_status` `at_pickup`). Both are `NOT_BACKED_UP`: the address is a secret that a restore must not bring back, and guest names and phones are kept only as long as they are needed.
- Public address `/api/order/<companyId>.<code>/...`, no sign-in, like the quote page (ADR 0038): an unknown, switched-off or replaced address gets the same plain 404; one client address may ask 60 times and order 8 times a minute; answers are `no-store` and `noindex`. `replaceCode` makes the old address stop at once.
- A guest sees the takeaway menu through `menuForDisplay` (customer fields and menu prices only, never a cost, a supplier or a component). Sold-out dishes, dishes without a takeaway price and dishes not on the menu are refused.
- An order becomes an ordinary `takeout` kitchen order through `bookOrder` with `readyAt`, so it is parked until shortly before pickup and the kitchen screens, notices and History work as they do now. The kitchen never sees a price. The server file `online-page-routes.ts` is the only place joining the guest door and stock.
- The guest keeps a code to look at the order again. Staff read the list with `order read`; the switch, the notice and a new address need `settings write`.
- The pickup is at least the page's notice from now and at most 14 days ahead.

## Not built

- The ordering page itself for people (slice 2: plain HTML, no script, a basket that is a form).
- Payment (slice 3, Mollie: hosted page and webhook, no card data on our server). It does not go live before the certifier says what ticket an order paid online needs.
- Add-ons on a dish (`menuForDisplay` does not carry them).
- Forgetting the phone numbers on a schedule: `forgetPhones` exists and is tested but no job calls it yet.
- The kiosk (a till-repository item) and delivery platforms.
