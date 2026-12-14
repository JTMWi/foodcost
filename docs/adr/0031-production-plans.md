# 0031 Production plans feed the suggested orders

Date: 2026-12-13 · Status: accepted

## Context
John wants to plan purchases from planned production: set a recipe and a batch size for a day, and have what that needs added to the
list of suggested orders that low stock already feeds, the two kinds clearly apart. The plan doc is "Purchases from planned production"
(13 Dec). Decisions of 13 Dec: a table of its own (D1), it works with the shifts app off (D2), seven days look-ahead (D3), an overdue plan still counts and
is marked (D9). Giving a plan to a person, finishing it, lead times, the "Not counted here" group and the central kitchen are later phases.

## Decision
- **A plan is a row.** `production_plans` (migration 0037): recipe, site, ISO day, servings (as the recipe counts them), status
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

## Phase 2: giving a plan to a person, and the making site
- A plan has a site (chosen on the form where the business has several; the first otherwise) and optionally a person: `production_plans.staff_id` and
  `assignment_id` (migration 0038, plain data like `tasks.recipe_id`: stock does not know tasks).
- `production-routes.ts` is the one place that joins plans and tasks. Giving a plan makes the recipe's whole-recipe task (`ensureTask`, as "from recipe" does)
  and gives it to that person for the plan's day and site, with the note "Make N servings". It needs the tasks add-on and `task write`.
  Changing the day, site, servings or person takes the old task away and gives a new one; cancelling the plan, or taking the person off, takes it away. A task
  already finished stays as the record. Without the add-on a plan still plans and orders; giving it to a person is refused with a message.
- Not done: giving the parts of a recipe that rests to different people (the existing "plan a recipe over time" does that for tasks alone).

## Phase 3: finishing a plan
- `POST /stock/production/:id/finish` (`stock count`, so cooks too) with two explicit ways, never an automatic stock-off: `record: true` books the plan's servings as
  "made" at its site through `recordUsage`, with an event id derived from the plan (`planEventId`, a fixed UUID from the plan id), so a retry is recorded once;
  `record: false` only closes it, for what was already recorded by hand. Either way the plan becomes `done` and stops counting as demand.
- The task given for the plan is left alone: the person finishes it themselves. A finished plan can't be finished again.

## Phase 4: look-ahead, lead times and order-by dates
- The look-ahead is a business option, `production.lookAheadDays` (1 to 30, 7 until chosen; `getLookAheadDays` in `@foodcost/kitchen`, shown in the back
  office under Business options, and kept in the backup file). `orderSuggestions` reads it unless a caller passes its own. An overdue plan always counts.
- A vendor has an optional `lead_time_days` (0 to 60, migration 0041; set on the vendor form in the phone app). Nothing is assumed when it is empty.
- A line that production plans take now carries `neededBy` (the day of its first plan) and, when its vendor's lead time is known, `orderBy` (that day minus
  the lead time) and `late` (the order-by day is before today at the site). The Stock app says "Order by Tue 15 Dec to have it in time", or "Should have been
  ordered by ...: order now, it will come late". A low stock line has none of these: it is wanted now.

## Phase 5: what the list cannot say
- `planNotes` (`packages/stock/src/plan-notes.ts`, `GET /stock/orders/plan-notes`, `stock read`): **Not counted here** lists what open plans take of an
  ingredient that is not tracked at the site (amounts as the recipes write them, nothing ordered for it); **Kept ready, and short** lists a recipe the
  site keeps ready-made (kind `prep`) whose stock is below what the plans take. Its ingredients are never added to the suggestions: it is made, not ordered.
- A draft order carries `plansChanged` when plans were made, changed or cancelled after the draft was (read from the change history; giving a plan to a
  person does not count). The Stock app says so on the draft and in the list of orders. The draft is never changed by it.

## Phase 6: a central kitchen that supplies other sites
- A plan's `servings` is the whole batch, made at the plan's site, which buys the ingredients on its own list. `production_plan_shares` (migration 0043: plan, site,
  servings, `sent_at`) says how much of it goes to which other site; the shares add up to at most the batch, one per site, and the plan's site is not one.
  Every site involved, the making one too, has to keep the recipe in stock ready-made (ADR 0016); a share is refused until it does. A plan with shares changes its
  shares through the same save (`shares` on `POST`/`PUT /stock/production`, the whole list); a share already sent can't change or go.
- Sending (`POST /stock/production/:id/send`, `stock count`, `sendShares`): `transferRecipe` (`transfer.ts`) takes the servings, as what the recipe makes, out of
  the sending site's places in their order and puts them in the receiving site's first place, refusing when the sending site holds less ("Record it as made first").
  Events belong to one site, so a transfer is two `stock.transferred` events with signed moves (one at each site; `MOVES` counts it as moved in, reports and item history
  treat it like `stock.moved`), their ids derived from the share (`transferEventId`): sending a share again changes nothing. Each move carries the price of one unit then.
- Finishing a plan and sending its shares are separate: record it as prepped, then send. A finished plan with shares left to send stays on the recipe card (`owing=1`) and
  is not demand. Sending is not in the change history (stock has moved), so undoing the plan's creation later would not bring it back.
- Not included: a site asking the central kitchen for a batch, and one supplier order for several sites.

## Phase 7: a plan makes several tasks

A plan can make tasks, and only when its maker ticks "Make tasks for this plan" (the tasks add-on and `task write` are needed). The recipe is
split into parts with the rules the recipe task planner already has (`planOf`: after every step that rests, and after any step the person
chooses). Each part is one task, given to a person (or left open) on a day and time. The first part starts at the time the person gives; the
others follow after the work and the rests, and any part's day and time can be changed by hand.

The parts are plain data on the plan (`production_plans.task_parts`, JSON: steps `from`/`to`, person, day, start, assignment id), kept by
`production-routes.ts`, the one place that joins plans and tasks. Saving asks again for all parts at once: the tasks made before are taken away
(a finished one stays as the record) and the new ones made. When a plan moves without new tasks being asked for, its parts move by the same days.
Unticking, cancelling or giving the plan to one person (the older `staffId` way, still accepted by the API) takes the parts away. Servings, stock
and orders do not change: a split plan is still one batch. A plan made before this phase keeps its single task.

## After phase 7: taking a send back, and a site asking for a batch

A send made by mistake is taken back (`takeBackShare`): a second transfer the other way, and the share waits again under a new id. A finished
plan stays listed for two days after a send so there is a place to do it.

A site can ask another to make a batch (`production_requests`, `requests.ts`). An ask is only a question: it is no demand and moves nothing.
Saying yes puts the amount into an open plan of that recipe at the making site on that day (the batch and the asker's share both grow by it),
or makes a new plan; the tasks of a plan that grew are made again with the new amount. Saying no or taking the ask back only closes it. Asking
needs what counting stock needs, answering what planning needs. Asks are not in the backup file: the plan and share they became are.

## Not decided here
Nothing is left open in this ADR.
