# 0039 Price requests to suppliers

Date: 2026-12-20 · Status: accepted (phases R1 (the request and its printed page) and R2 (typed answers, comparison, draft orders) built; files and "use these prices" come next)

## Context
John wants to ask several suppliers for their price on one list of ingredients, record what each answers and compare them with
what the supplier statistics already say (ADR of 14 December, "Supplier statistics"). The plan doc "Customer and supplier quotes: plan"
(19 December 2026) holds the phases R1 to R4. This record covers phase R1.

## Decision
- **One optional part, `requests`** (ADR 0034): `apps.requests`, off until a business chooses it, needs food costing (`APP_NEEDS`).
  Off closes `/price-requests` (403 `appOff`); data stays. It is separate from `quotes`: neither needs the other.
- **Rights** `request read` and `request write` (owner, admin, manager; preset `handle_requests`). A cook never sees a request,
  because a request names suppliers.
- **A request is a list and a record of who was asked. Nothing is sent from here.** The person prints the page, copies its words or
  opens a mail link, then says it was sent (the three buttons do that in one tap). No order is made, no price changes and no stock moves.
- **The page one supplier gets names only that supplier** and holds no price, cost or margin of ours (a test lists its keys). It is
  built from the request, the site (commercial name and address) and the supplier's order address, in Dutch, French or English.
- **Tables** (migration 0093): `price_requests` (numbered `PR<year>-<n>`, status draft, sent, closed or cancelled), `price_request_lines`
  (an ingredient by id or free words, quantity and unit, optional pack wanted) and `price_request_suppliers` (one row per supplier asked,
  with `not_sent`, `sent`, `answered`, `declined` or `no_answer`, when and how it went). A draft changes freely; once sent only the title,
  dates and note change; closed and cancelled requests are only read or copied. Written with plain statements, not through the change history.
- **Units:** `price_request_lines.unit` has the same database rule as every unit column, made inside migration 0093 itself because the
  rules of migration 0052 were made from a list that must not change after it shipped (`LATER_UNIT_COLUMNS` in `packages/db/src/units.ts`).
- **Backup:** the three tables travel with the inventory part and come back only into their own business, only what is gone; a supplier
  that is gone is left out and an ingredient that is gone leaves the line with its words.
- **Answers (phase R2, migration 0095):** `price_request_answers` holds, per supplier and request line, whether it is available, the pack (size, unit, optional name), the price of one pack in cents, days to deliver and an alternative in words; the supplier's terms (delivery cost, minimum order, free delivery from, days to pay, prices hold until) are columns of `price_request_suppliers`. Answers are typed by hand (`source` typed) and only while the request is sent. Unit prices are worked out on read, never stored, and only between amounts of the same kind (weight, volume, pieces). A total counts whole packs plus the delivery cost the supplier asked unless its free-delivery amount is reached; a line a supplier did not price is left out of its total and `complete` says so. The comparison gives the cheapest single supplier that priced everything and the cheapest mix; it ranks nobody and gives no score. `POST /price-requests/:id/orders` (`apps/server/src/price-request-order-routes.ts`, the one place joining requests and stock, needs Stock on and `request write` + `stock setup`) makes one draft order per supplier at the quoted pack and price; nothing is sent. Answers never reach the price history before phase R4.
- **Reading a quote file (phase R3, no migration):** `POST /price-requests/:id/read/:vendorId` takes a PDF, photo, CSV or Excel file as a raw body (12 MB, Content-Length needed; rights `request write` and `price write`; only while the request is sent) and reads it with the invoice reader (`readInvoice`, the reader the business chose, between company transactions). Its lines are matched to the request's lines by the words of their names (`proposeAnswers` in `packages/requests/src/quote-read.ts`: accents, digits and little words ignored, more than half of the shorter name must be shared, a file line serves one request line only); the pack comes from `packFor` and is marked when it is only assumed. Charge lines named transport or delivery become the supplier's delivery cost. The answer is a proposal and saves nothing: the screen fills the answer form, the person checks it and saves through the ordinary answers route, and the lines they did not change after reading are stored with `source` `read`. The file is kept under the supplier's papers (kind price list). The one file that joins requests and the invoice reader is `apps/server/src/price-request-read-routes.ts`. **Not verified:** only made-up CSV files were tried; real supplier PDFs and Excel sheets may read worse than invoices do, and the wording memory of invoice import is not used yet.
- **Not in R1:** typing and comparing answers (R2), reading a supplier's file (R3), "use these prices", a supplier's reply link and the
  Home block (R4).
