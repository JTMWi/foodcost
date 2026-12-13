# 0031 Production plans feed the suggested orders

Date: 2026-12-13 · Status: accepted

## Context
John wants to plan purchases from planned production: set a recipe and a batch size for a day, and have what that needs added to the
list of suggested orders that low stock already feeds, the two kinds clearly apart. The plan doc is "Purchases from planned production"
(13 Dec). Decisions of 13 Dec: a table of its own (D1), it works with the shifts app off (D2), seven days look-ahead (D3), an overdue plan still counts and
is marked (D9). Giving a plan to a person, finishing it, lead times, the "Not counted here" group and the central kitchen are later phases.

## Decision
- **A plan is a row.** `production_plans` (migration 0036): recipe, site, ISO day, servings (as the recipe counts them), status
  `planned` / `done` / `cancelled`, a note, who made it. It moves no stock. Saved and undone like any edit (`createRow`/`updateRow`);
  cancelled and finished plans stay as a record. The recipe is not deleted while a plan is open; closed plans go with it and come back on undo.
- **Demand is computed, not copied.** `orderSuggestions` takes the open plans of the site that fall within the look-ahead (today at
  the site, by its own business day, plus seven days; later plans do not count yet) and every overdue one, expands them with
  `ingredientAmounts` (the same call "made" uses, so a recipe kept in stock ready-made is taken from that stock, not from its ingredients;
  groups use their default ingredient), and converts to the stock unit with `convertVia`. A plan whose unit cannot be turned into the
  item's unit is left out for that ingredient.
- **The rule.** `projected = on hand + on order − demand`. A line is suggested when `projected` is below the minimum (or below 0 for an item
  with no minimum or "order up to": it is then only ordered for plans, and only what they lack), up to "order up to". `need` is the
  whole of it; `lowQty` is what would be needed without plans and `productionQty` the rest. The pack rule (ADR 0030) is applied to the whole `need`, so low stock
  and production share the same packs.
- **Two kinds, apart.** Each line has `kind`: `low_stock`, `production` or `both`, and the plans that take it (`plans`: recipe, day, servings,
  amount, overdue). The stock app shows the reason as a word tag, an edge (solid, dashed, double) and the plans under the line; a filter picks
  All, Low stock or For production. Colour is never the only sign.
- **Who.** Seeing plans needs `stock read`; making, changing or cancelling one needs `stock setup` or `task write` (managers and up). Routes
  `/stock/production` (`production-routes.ts`). No prices anywhere in a plan.
- **Screen.** "Plan to make this" on the recipe card (phone app): servings, day, note; the recipe's open plans listed with a cancel.
- **Backup.** `production_plans` is in the backup file and restored with the same business only.

## Not decided here
Giving a plan to a person or choosing the making site (phase 2), finishing a plan with "record as made" (phase 3), look-ahead and lead
times as options (phase 4), the hint for a kept-in-stock recipe that is short (phase 5), the central kitchen (phase 6).
