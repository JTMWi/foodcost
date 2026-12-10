# 0002 Shape the first data model so a till and kitchen display can plug in

Date: 2026-12-08 · Status: accepted
Later: fiscal adapters do not read the event stream; a till keeps its own fiscal journal (ADR 0010, 0011).

## Context
John may later add a kitchen display (KDS), his own till (POS) and an accounting app. The POS research
(https://claude.ai/artifact/R8QpsBYbbATqUEcXNccUw5) recommends building a KDS fed by a certified till first,
and a till of our own later, market by market. Belgian GKS 2.0 thresholds apply per establishment, VAT
depends on the item and the sales channel, and fiscal rules want a tamper-evident order trail.

## Decision
Build these into the foundation now, so nothing has to be migrated later:
1. **Company, site and station** are separate records. Devices, fiscal modules, stock locations and tax
   thresholds belong to a site; stations (grill, cold, bar, coffee) route items on a KDS.
2. **Money** is integer cents in the company's currency. Each company states whether its menu prices include
   tax (EU) or not (US, Canada). Sales lines will store the VAT rate used at the time of sale.
3. **An append-only `events` table** (id from the sender for safe retries, site, device, device sequence,
   user, type, JSON payload, time). Database triggers refuse updates and deletes on both SQLite and
   PostgreSQL. Orders, stock movements and later fiscal records are written here.

Planned for Phase 2, recorded here so the modules are built to fit:
4. **Sellable item separate from recipe**: name, prices and VAT rate per channel (dine-in, takeaway,
   delivery), station, modifiers, pointing to a recipe or straight to a stock item.
5. **One stock-movement function** ("sold N of item X at site Y") that expands the recipe, used alike by a
   bought till, our KDS and a future till. Built as `recordUsage` in `packages/stock` (made, sold, thrown
   away): stock comes off the item's locations in their listed order and never below 0 (the rest is reported
   as short); a sender's event id makes retries safe; training events never move stock.
6. **Devices** (KDS screen, POS tablet, terminal) registered per site with their own API tokens, added with
   sign-in.
7. **Offline**: tills and KDS screens must keep working without internet. Not built yet; event ids made by
   the device and per-device sequence numbers keep that door open.

## Consequences
- A few tables exist before any screen uses them. They are small and covered by tests.
- Fiscal adapters (Belgian FDM, German TSE, ...) stay out of the core: they will read the event stream.
