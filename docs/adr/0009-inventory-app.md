# 0009 Inventory as a second front end, stocktakes as events

Date: 2026-12-09 · Status: accepted

## Context
John wants inventory as its own app (long-term item 3), later possibly sold on its own, used on phones in walk-in
coolers and cellars where there is often no signal. Stock rules already live in `packages/stock`, with counts as
`stock.counted` events and `recordUsage` as the one movement function (ADR 0002). Plan:
https://claude.ai/artifact/P7TtNjzzFbDAiTNLQ3UhHU (decisions answered 2026-12-09).

## Decision
- **One server, two front ends.** `apps/inventory` (React + Vite, like `apps/web`) is built separately and served by
  `apps/server` under `/inventory/` (`INVENTORY_ROOT`). Same sign-in cookie, companies, roles, themes and database;
  no second server and no syncing. Every route it uses is a `kitchenRoutes` route, so it is on `/api/v1` too.
- **A per-company switch** (`company_settings` key `apps.inventory`, default on) hides the app. Data and API stay.
  It is the place a licence would turn the app on later.
- **Stocktakes are events, not a table.** `stocktake.started` (its event id is the stocktake id),
  `stocktake.finished`, `stocktake.cancelled`; each count during it carries `stocktakeId`. One open stocktake per
  site (advisory lock on PostgreSQL). Stock may keep moving while it runs. The comparison is worked out when asked:
  per place, the level before its first count in the stocktake against its last count.
- **A count is the truth at the moment it was made.** A count arriving later keeps its `at`: stock moved at that
  place since then is applied on top, and a count made after it wins (the late one is kept as history only). Counts
  carry the sender's own id, so sending one twice records it once. The server takes counts up to a week old.
- **Offline on the phone.** A service worker keeps the app's files; the app keeps the last stock list, the running
  stocktake and the barcodes in `localStorage`, and queues counts there until `POST /stock/counts` takes them.
  Starting, reviewing and finishing a stocktake need signal.
- **Packs.** A stock item may have a pack name and size in its own unit; a count is whole packs plus loose units.
- **Supplies.** `ingredients.kind` is `food` or `supply`. Supplies have vendors, prices, invoices and stock, but
  `saveRecipe` refuses them (and an ingredient used in a recipe can't become one). Menu items may still use them,
  for example a takeaway cup on a takeaway coffee.
- **Value only for costs.** Stock and difference values are added only when `can(role, "cost", "read")`.

## Consequences
- Stocktakes are in every backup with the events, and can't be edited; a wrong count is fixed by counting again.
- Reading a stocktake scans that site's count events since it started; fine for one site's day, to revisit if
  stocktakes ever span months of events.
- Phase 2 (built): `stock.moved` is in `MOVES`, so late counts stay right after a move. Waste needs a reason from
  the company's list. Movements need signal; only counts are queued offline. An invoice can put its delivered
  amounts into stock; undoing its prices leaves that stock, which is fixed by counting. Emailing orders to suppliers (Phase 3) is left out but needs only a sender added later.
- Phase 4 (built): numbers are read from levels, counts and events, with no table. Usage between two finished
  stocktakes follows each place from its last count in the first to its last count in the second; what recipes made
  and dishes sold say should have gone includes amounts that were short. Training events never count. Money is at
  today's prices. Only roles with `report` and `cost` read see them.
- Phase 3 (built): `stock_items.par_qty` ("order up to"), `purchase_orders` and `purchase_order_lines` (migration
  0013; backed up, and restored into the same business only, like events). An item is suggested when stock plus what
  is on order is below its minimum, up to "order up to", in whole packs of the price list's pack. Orders are records,
  not undoable edits: a draft is changed, a sent order is received (in parts) or closed. Receiving writes
  `stock.received` events with ids made from the delivery's own id, so a resend counts once. Orders go out by hand
  (shared, printed or downloaded; `sent_via` "manual"). Emailing suppliers was left out on purpose; adding it later is a
  new `ORDER_SENDERS` value and a send step in `markOrdered`, plus a mail server setting.
- Two groups, one stock (2026-12-12): people see "Stock (food)" and "Inventory (non-food)" as two groups of the same list. Renamed "Food" and "Non-food" on 2026-12-13, when the Inventory app became Stock.
  It is a view of `ingredients.kind` and stores nothing: food and `prep` (made here) are food, `supply` is non-food.
  `getStock`, the three stock reports and the order suggestions take `group` (`food` or `nonfood`, else a 400; none
  means everything); `StockGroupChips` and `useStockGroup` (`@foodcost/ui`) keep the choice per device. Stocktakes,
  counts, places, permissions and the `apps.inventory` switch are shared, and the screens' names (Stock tab,
  Inventory app) did not change. Turning the two into separate add-ons is a later decision.
