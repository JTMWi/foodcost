# 0016 Stock of what the kitchen makes, and the price of the moment on stock events

Date: 2026-12-11 · Status: accepted

## Context
An audit of recipes, costing and stock (https://claude.ai/artifact/4MrSyD7mPszTCnsjeJiokE) found three gaps. Stock
could only hold what is bought, so "made 5 l of stock" took ingredients off and put nothing anywhere. Stock events
kept amounts only, so usage, waste and stocktake money was worked out at today's price and changed whenever a price
did. And two places built a pack without what the ingredient weighs, so cost trends and stock value failed for a line
in spoons, or an item counted in litres, of something bought by the kilo.

## Decision
- **A recipe is kept in stock through a price-list row of kind `prep`** (`recipes.prep_ingredient_id`, migration
  0018), made the first time the recipe is kept track of (`trackItem` with `recipeId`). `stock_items` keep pointing at
  an ingredient, so counts, moves, waste, stocktakes, history and the inventory app work unchanged. The other way,
  a recipe id on `stock_items`, would have needed the table rebuilt on SQLite (its `ingredient_id` is `NOT NULL`)
  and every stock query taught a second kind of item.
- **A `prep` row is not an ingredient to people.** It is left out of the price list and of import and invoice
  matching, can't be edited there, is never ordered, and recipes and dishes refuse it (they use the recipe). It
  follows its recipe: renamed with it, and the recipe must keep saying how much it makes in the kind of unit its
  stock is counted in. A recipe that is kept track of can't be deleted.
- **It is worth what its recipe costs**: the price book gives it a pack of one whole batch at the recipe's cost
  (`loadPriceBook`), and no pack while a line of the recipe can't be costed.
- **Making it fills its stock.** `recordUsage` "made" takes the ingredients off as before and adds what the servings
  made come to, in the same `production.made` event, as a move with a negative amount (see `MOVES`). A dish or
  recipe that uses a recipe kept in stock at the site takes it from that stock (`recipeAmounts` in
  `packages/costing`) and no longer expands it into ingredients. Stock still never goes below zero: what is missing
  is `short`.
- **Every amount on a stock event carries `unitCents`**: the price of one unit at that moment, on each move, each
  short amount and each count. Reports about the past use it (`valueThen`): waste per reason, what recipes and sales
  took, and a stocktake's found and difference. Used and unaccounted-for stock between two stocktakes is worth the
  price at the second count. Events from before this have no `unitCents` and fall back to today's price. What is in
  stock now is always worth today's price. John chose "price at the time" over a weighted average on 2026-12-11.
- **Every pack is built by `packOfRow`** (`packages/kitchen/src/pricebook.ts`) and stock reads packs from the price
  book (`loadPacks`), so what an ingredient weighs is never dropped.

## Consequences
- No new table. A weighted average, or a table with one row per move, can be built later from the same events.
- `unitCents` is money: it stays in the event and in reports for roles that see costs, never in what a count or a
  movement answers.
- A dish recorded as made and as sold still comes off twice; and a late sale sent with an old time is not yet
  held against a later count. Both are for the till work.
