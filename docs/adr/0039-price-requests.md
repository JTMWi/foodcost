# 0039 Price requests to suppliers

Date: 2026-12-20 · Status: accepted (phase R1, the request and its printed page, built; answers, comparison, files and "use these prices" come next)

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
- **Not in R1:** typing and comparing answers (R2), reading a supplier's file (R3), "use these prices", a supplier's reply link and the
  Home block (R4).
