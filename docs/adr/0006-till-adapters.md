# 0006 Connect tills through one adapter contract

Date: 2026-12-08 · Status: accepted
Extended by ADR 0010: the adapter serves both till modes, our own till is one more adapter, and foodcost never signs for any till.

## Context
John wants to be ready for Unipage, Odoo, Lightspeed and SumUp tills, and may build a GKS 2.0 certified till of
his own later. Research: https://claude.ai/artifact/R8QpsBYbbATqUEcXNccUw5 (integration notes) and the GKS 2.0
reference https://claude.ai/artifact/GwEz9FWjHsKj5yFSFq2NQB.

## Decision
- `packages/till` defines `TillAdapter`: `pushCatalog`, `pullSales` (with a cursor for catch-up), and optional
  live `onSale` / `onOrderFired`, plus `capabilities` so screens can say what a given till can and cannot do.
  Each till gets its own adapter; nothing else in the app knows a till's API.
- Catalogue items carry what a GKS 2.0 till needs, so our own till can reuse them: a stable `productId` that is
  never reused, a department (menu group), a quantity type, a price and VAT code (A/B/C/D/X) per sales channel, and
  components with price shares for deals, so VAT splits per rate.
- Sales carry the till's own ids (safe retries), the business day the till booked them on (separate from the
  calendar date; `sites.business_day_starts_minute`, default 05:00), and a training flag. Training tickets never
  move stock or count in reports (`events.training`).
- Staff at the till map to our `staff` records; their national number stays sealed (ADR 0004).

## Consequences
- The menu module (Phase 2) owns sellable items and builds `CatalogItem`s from them.
- Adapters come after Phase 2, starting with the till John's restaurant uses today.
