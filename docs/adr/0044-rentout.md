# 0044: RentOut, equipment rental as a product of its own

Status: accepted (22 Dec 2026, phase 0 of the plan "Rental module: plan")

## Context

John wants to rent out equipment (and later perhaps vehicles) with the same base as Foodcost: sign-in, roles, sites, backup, accounting and the till. The product is called RentOut. It must install on its own and show nothing food-related. Foodcost and Shifty must behave exactly as they do now.

## Decision

- A third install mode, `START_APP=rental` (product name RentOut, `defaultProductName` in `packages/auth/src/apps.ts`). The set-up wizard needs no new question: an install made for RentOut gets `START_APP=rental` from its compose file, so the wizard asks nothing about it. The choice in the wizard of the other installs is unchanged.
- A new part `apps.rental` (ADR 0034 pattern): stands on nothing, on only where the install is for it (`appDefaults("rental")`), closes its routes (`^/rental`, `RENTAL` in `app-routes.ts`) while off, data stays. Every other install has it off and its answers from `GET /apps` do not name it, so what they read is byte for byte as before. In a rental install food costing, stock, shifts, the till and every other part are off by default, so their routes answer 403 with `appOff`.
- Rights: a new resource `rental` with `read`, `write`, `handover` and `price` (owner, admin and manager have all four; presets `handle_rentals` and `set_rental_prices`). No ready-made role of the other installs gets it. The permissions record gains only these lines; no other role's rights moved.
- The front end is a small app of its own, `apps/rentout` at `/rent/` (`RENT_ROOT`), made like Shifty: sign-in and the account page stay in the shared phone app at the front door, which in a rental install shows only the name RentOut, redirects to `/rent/` after sign-in and hides the page about changes to recipes and prices. `apps/rentout` imports no food costing code and has no food word in its texts; `apps/server/test/rental-alone.test.ts` checks both, and that the server's refusals in this mode say nothing about food.
- The route `GET /rental/overview` only answers zeros: the assets, calendar and bookings are the next phases.
- Two images, one source: CI will build a Foodcost image and a RentOut image from the same commit under the same version, so one update reaches both (the RentOut image starts as a mode of this code; a stripped image without the food code is a possible later step). Built in `ci.yml`: the `publish` job builds the same Dockerfile a second time with `--build-arg START_APP=rental` (the last lines of the Dockerfile, so every layer before them is shared) and pushes it as `ghcr.io/jtmwi/rentout` with the same tags (`main`, `next`, `sha-<commit>`, and `latest` from main). `docker-compose.rentout.yml` starts it as RentOut.

## Not built (phase 0)

- Assets, rate cards, bookings, the availability check, deposits, hand-over checklists, invoices, the till link, the public request page (phases 1 to 7 of the plan).
- A RentOut-specific list of ready-made roles: the built-in role names of the other installs (cook, chef, kitchen help, front of house) still exist and appear on the Roles and Team screens of the back office. A rental install should offer only rental roles and say nothing food-related there; that is the first thing to do before RentOut is used by anyone.
- Dutch and French words for the rental screens and the two new server sentences (shown in English until then).

## Phase 1 (items and the availability check)

- New package `@foodcost/rental` (`packages/rental`, on `@foodcost/db` only) and migration 0106: `rental_assets` (one row per item; `kind` `single` forces a quantity of 1), `rental_rates` (rate card per item and period `hour|day|weekend|week`; the column is `per` so the unit rules of migration 0052 do not apply) and `rental_blocks` (units taken out of use for a period). All three are `NOT_BACKED_UP` until the bookings exist and the rental part of the backup is built (phase 5).
- Prices (purchase and replacement value, the rate card) are written and answered only with `rental price`; a reader without it gets the list without them.
- `availability.ts` is pure: a claim holds `[from, to + the item's buffer)`, so two rentals back to back are fine when the buffer is zero. `claimsOf` in `check.ts` is the one place that says what claims an item; today only blocks do, and bookings join it in phase 2. `checkAvailability` answers free units for a period, `assetCalendar` the fewest free on each day of the item's site (its time zone).
- Routes (`apps/server/src/rental-routes.ts`): `/rental/assets` (list, make, change, archive, restore, delete), `/rental/availability`, `/rental/assets/:id/calendar`, `/rental/assets/:id/blocks`, `/rental/blocks/:id`. Screens in `apps/rentout`: Items, Is it free?, an item's page.
- No photos, no price calculation (the rate card is only stored) and no part in the combination test yet; adding `rental` to `part-combinations` would double its runs and waits for the bookings.

## Phase 2 (bookings, price by period, customers)

- Migration 0110: `rental_customers` (kind, name and a business's VAT number plain; `email`, `phone`, `address` and `note` sealed with context `rental_customers.<column>:<id>`), `rental_bookings` (`RB<year>-<n>`, place, period, status, delivery, delivery fee and total in cents) and `rental_booking_lines` (item, how many, the line's price, `typed` when a person typed it). All three are `NOT_BACKED_UP` until the backup part of phase 5.
- A booking in `request`, `confirmed` or `out` (`HOLDING` in `status.ts`) is a claim in `claimsOf`, for its whole period plus the item's buffer; `out`, `returned` and `closed` are used from phase 3. Saving a booking refuses a line that has fewer free than asked (the booking being changed does not clash with itself); reopening a cancelled one checks again. Items of a booking are kept at the booking's place.
- `pricing.ts` is pure: `priceForPeriod(rates, minutes, { coversWeekend })` is the cheapest of whole weeks, days and hours the card allows, a started unit charged whole, each rate's `minPeriods` kept; the weekend rate holds for a rental of at most three days that takes in a Saturday and a Sunday on the place's clock (`coversWeekend`). An item with no usable rate refuses the booking unless the price is typed. Typing a line price or the delivery fee needs `rental price`; money on a booking is answered only to `rental write` or `rental price`.
- Customers' details open only for `rental write`; the list holds names. `eraseCustomer` (route `DELETE /rental/customers/:id`, password again) deletes a customer with no booking and blanks one with bookings (the bookings and invoices keep the name). There is no button for it yet. No ID or licence copy is kept.
- Routes: `/rental/customers`, `/rental/bookings` (list, make, change, `/status`, delete a cancelled one). Screens: Bookings, a booking's page, Customers, a customer's page.
- `rental` is still not a name in the combination test: it stands on nothing and is linked to no other part yet, so its combinations add nothing. It joins when the Accounting link is built (phase 4).
- Not built: deposits, hand-over and return, damage notes (phase 3); VAT and invoices (phase 4); delivery fee as a rule of the rate card; a price preview before saving; retention periods for customers.

## Phase 3 (deposit, hand-over, take-back, damage)

- Migration 0111: deposit and time columns on `rental_bookings` (`deposit_cents`, `deposit_taken_at`, `deposit_settled_at`, `deposit_kept_cents`, `deposit_note`, `out_at`, `returned_at`, `closed_at`) and the tables `rental_checklists` (per item category; no category = every other item; the built-in list holds until a business makes its own), `rental_inspections` (one per booking line and phase `out`/`back`, answers keep the words they were given under), `rental_damage` and `rental_files` (pictures, bytes in the database, type read from the bytes, 5 MB and 80 per booking). All `NOT_BACKED_UP` until phase 5.
- The deposit is only recorded: amount agreed, when taken, what was kept and why (`handover.ts`). RentOut takes and pays back no money. A booking is closed only once a taken deposit is settled.
- Hand-over (`confirmed` to `out`) and take-back (`out` to `returned`) check every line against its list, and the customer's typed name is the signature (a drawn one is not built). `out` still holds the items; `returned` and `closed` free them (`HOLDING`).
- Damage notes (`damage.ts`) may hold the item back from booking: that is an ordinary block (far end date) that `markFixed` takes away, so the availability check needed nothing new. A damage cost is money and goes only to readers who see booking money.
- Routes under `/rental` (deposit, handover, hand-out, take-back, close, files, damage, checklists); `rental handover` (or `write`) for the actions; `POST .../files` is a raw upload with Content-Length and a 5 MB limit. Screens: the panel on a booking's page, Damage, Checklists.
- Not built: drawn signature, pictures taken inside the app camera (a file field is used), invoices and the deposit's VAT (phase 4), tasks and push (phase 5).

## Phase 4 (invoice from a booking)

- Migration 0112: `rental_bookings.sale_id` (plain data: the invoice of the books made from the booking, once).
- `invoice.ts` in `packages/rental` says what is billed (each item's price and the delivery fee, as net amounts, because the rate cards are typed without VAT) and remembers the invoice; `apps/server/src/rental-invoice-routes.ts` is the only place joining rental and the books (`GET`/`POST /rental/bookings/:id/invoice`, `rental write` + `books write`, Accounting on). All lines are at one VAT rate chosen on the button (0, 6, 12 or 21). A request or cancelled booking is refused. A business customer must have a Belgian VAT number, so its invoice can be downloaded as a Peppol file (ADR 0035).
- The deposit is money held, not turnover, and is never on the invoice. A part of it kept for damage is not invoiced either: how that is treated for VAT is left to the business and its accountant, and nothing in the app decides it.
- Not built: several VAT rates on one invoice, a separate invoice for kept deposit or damage, credit notes from a booking (the books make those), and the till link (phase 6).



## Phase 5 (reports first; backup, reminders and shift tasks follow as their own changes)

- `reports.ts` (`rentalReport`, `reportCsv`): per item over a period of at most 366 days, from bookings that went out (`out`, `returned`, `closed`). Held time is the overlap with the period times how many; a booking's price is shared out by the same overlap. Utilisation is held unit-days over period days times the number of units. Idle days are the rest. Money (revenue, damage cost, deposits held) only for a reader who sees booking money. Route `GET /rental/reports?from=&to=&siteId=&format=csv` (`rental read`), screen `Reports.tsx` (`#reports`). No table, no migration.

Phase 5, backup part (no migration): all ten `rental_*` tables are backed up as the part `rental` (letter `n`, no needs; `RENTAL_TABLES` in `packages/backup/src/tables.ts`). A photo's bytes travel as `rental-files/<id>` (`Bundle.rentalFiles`), so `data` is not a column of the file. `rental-restore.ts` restores like loyalty does: only into its own business, only rows that are gone, each only where what it hangs on is here (items need their site, a booking its customer and site, lines their booking and item), a booking whose year and number are taken is left out, a sealed customer value this server cannot open comes back empty, photos checked again from the bytes (png, jpeg or webp, 5 MB, 80 per booking). A booking's invoice link comes back only if that invoice is here. Replace mode never removes rental rows.

Phase 5, Home: `bookingFigures` (and so `GET /rental/overview`) also answers `overdue` (out, end passed) and `requests` (requests that have not ended); RentOut's Home draws them when above zero. A push for returns due is not built: it needs RentOut to ship a service worker and phone sign-up, and a decision on who is told and when (asked of John).

Phase 5, push for returns due (John, 28 Dec 2026): RentOut gets a service worker (shows notifications only, no fetch handler, like the other apps) and a phone sign-up page. Whoever may write rentals (`rental write`) gets one push each morning, from 08:00 on the first place's wall clock, when returns are due that day or late: how many, never a customer, an item, a price or a time. One per person and day (the key holds the day); phone only; each person can switch it off (`rentdue`). Nothing is sent where push is off for the business.
