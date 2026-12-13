# 0030 Several pack sizes and the pack rule

Date: 2026-12-13 · Status: accepted

## Context
John wants order suggestions always in whole packs, and an ingredient sold in several sizes (flour per 1 kg, 5 kg or 10 kg)
ordered with the combination that covers the need best. Until now an ingredient had one pack (`pack_qty`, `pack_unit`,
`pack_price_cents`) and one supplier, and a suggestion rounded up to whole packs of that one size. The plan "Purchases from
planned production" (doc, 13 Dec) builds on this: low stock and planned production add up to one need, which becomes packs.

## Decision
- **Other sizes are rows.** `ingredient_packs` (migration 0035): ingredient, quantity, unit, optional price. The ingredient's own pack
  stays the first pack and keeps pricing recipes, price history, invoice import and the price list. Other sizes are for ordering
  only; their prices are not in the price history. One supplier per ingredient stays.
- **The rule** (`choosePacks`, `packages/stock/src/packs.ts`, pure, hand-worked tests): among the whole-pack combinations that cover the
  need, take the one with the least over, then the fewest packs, then the lowest price (an unpriced pack counts as 0, so price only
  decides when every size has one). With one size this is the old rounding. The search is exact: it works in steps of 0.0001 and of the
  sizes' greatest common divisor, tries the smaller packs up to what the largest pack could replace, and fills the rest with the
  largest. A table longer than 200,000 steps (unusual sizes) falls back to the largest pack.
- **Where it is used.** `orderSuggestions` returns `picks` per ingredient (the older single-pack fields describe the first pick) and
  `over`; the order screen sends one order line per pack size, and `createOrder` takes the price of each size from the pack saved for it.
  Packs that do not convert to the item's stock unit are ignored; with none left the counting pack, then loose, applies as before.
- **Same unit kind.** A size must measure the same way as the first pack (weight with weight), checked when it is saved.
- **Safe to delete.** An ingredient with other sizes is archived, not deleted, like one with barcodes, because deleting would cascade
  and undo would not bring the sizes back. Each size is saved and undone like a barcode (`createRow`/`deleteRow`).
- **Routes.** `GET/POST /packs`, `DELETE /packs/:id`: seeing needs `recipe read`, prices `cost read`, saving `price write`.
- **Screen.** "Other pack sizes" under the ingredient form (phone app).

## Not decided here
Several suppliers per ingredient, each with its own pack list; a per-ingredient "never order this pack"; pack sizes read from
invoices. The planned-production phases of the purchasing plan come after this one.
