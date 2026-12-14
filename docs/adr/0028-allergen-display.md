# 0028 Allergen display: who checked, three states, and a database never says "none"

Date: 2026-12-13 · Status: accepted (phases 1 to 3 built; phases 4 and 5 follow)

## Context
John wants allergens shown clearly to every role, including cooks, without ever claiming more than the business knows. The plan
and his answers are in the doc "Allergen display and food data storage: plan". Today an ingredient's `allergens` is null
(not checked) or a list (checked, possibly empty); every list is typed by a person, because neither USDA nor the Open Food Facts
(OFF) search returns allergens, and OFF's own allergen field is empty for 93 % of a sample, so an empty field cannot mean "none".

## Decision
- **Three states, no new column for them.** `allergens` null is unknown, `[]` is "contains none of the 14, checked by a person", and a
  list is "contains". `allergens_by` (user id), `allergens_at` and `allergens_source` (text such as "typed by hand") say who saved
  the list, when and from where. They are stamped only when the list changes, never by a save that leaves it as it was, and cleared
  with the list. A list saved before the columns existed keeps its values and shows "who and when was not recorded".
- **A database never sets "none".** Anything a lookup returns is a suggestion a person accepts (phase 3). An empty list from a
  database is shown as "no allergens listed there".
- **Who may say "none": a switch, not a role name (D4).** `allergen.confirm` is one more permission switch (ADR 0027): owner, admin
  and manager have it, any role a business saves can be given it, and the roles screen lists it. While the display is on, a save
  that makes the list empty needs it; listing what an ingredient contains does not (adding an allergen is the safe direction).
- **The display is a company switch, off until the wording is reviewed (D8).** `company_settings` key `allergens.display`, shown as
  "Allergen display" under Admin, Business options, written with `settings write`. While it is off the server sends none of the
  new data (no per-line marks, no `labels.allergens.detail`, no `allergenCheck`), no screen changes, and the "none" rule is not
  applied, so an update changes nothing until an owner turns it on. `getAllergenDisplay` is the one place that reads it.
- **What the screens show.** Each recipe line carries `allergens`: contains (with the allergens), traces only, checked with none, or
  not checked; marks use a shape and words, never colour alone. The allergen section is a folded `<details>`: "Contains milk, eggs
  (2)", opening to each allergen with the ingredients that bring it in, traces, what is not checked and what was checked with none;
  open by default while anything is not checked, where it reads "Not fully checked", never "No allergens". It says "Based on what
  your business entered. Check the label of the pack in your hands." and that cross-contact is not covered. The breakdown comes from
  `recipeBreakdown` and `partsBreakdown` in `packages/costing/src/allergens.ts`, next to the summary the labels already used.
- **Sent to every role.** Allergens were never hidden from cooks and still are not; costs stay hidden as before.

- **A person's nutrition choice (phase 2, D3, D5).** `person_settings` (company_id, user_id, key, value) holds what one person chose for
  themselves in one business, per person and not per phone; the only key so far is `recipe.showNutrition`. `GET/PUT
  /kitchen/person-settings` read and write the signed-in person's own row (never an id from the request); the route is `APP_ONLY`. The
  server says what to draw (`effective`): the choice, else off for someone who does not see costs (cooks, kitchen help, chefs) and on for
  everyone else. Like the rest it applies only while the allergen display is on; off, everyone sees nutrition and nothing is offered.
  The screens show a Show/Hide nutrition button under the allergens and a select among the personal settings; hidden nutrition takes its
  gaps with it, allergens are never part of the choice. The table is not in the backup (logins are not in it either).

- **Suggestions from Open Food Facts by barcode (phase 3, D2).** `GET /kitchen/ingredients/:id/allergen-suggestions` (needs `price write`,
  empty while the display is off) asks Open Food Facts about each of the ingredient's product barcodes (in-store codes are skipped) through
  `safeGet`, between company transactions, and keeps each answer in `food_lookups` (a cache, 30 days fresh, not in the backup); when the
  service is down the kept answer is returned marked old. A suggestion lists the 14 it can map and the tags it cannot; a record without
  allergen entries reads "no allergens listed there", never none, and offers nothing to apply. The person presses "Use this list", which
  only fills the form; saving stamps the source ("Open Food Facts <code>") if the list is still the accepted one.
- **Re-check mark.** A refresh that finds the record changed, and now listing an allergen the ingredient's saved list lacks, sets
  `ingredients.allergens_recheck_at` and changes nothing else. Only a changed record counts, so a person who kept their list is not asked
  again until the source changes. The mark is cleared by changing the list or by "I checked it, keep my list" (`allergenRecheckDone`).
  A record is fetched again when someone looks (30 days after the last time, or "Look again"); the scheduled refresh below does the same on
  its own.

## Not done
The Open Food Facts snapshot (phase 5, second half): decision 1 says only if offline or heavy use asks for it. CIQUAL: its licence for the current file is unconfirmed. Phase 0's measurements (the Belgian share of the OFF export, which OFF fields carry
allergens) could not be taken: the OFF download host was not reachable from the build environment.

## Phase 4: the list

`GET /kitchen/reports/allergens` (needs `report read` and `recipe read`; 404 with a message while the display is off; JSON or CSV like the
cost reports) is `allergenReport` in `packages/kitchen/src/reports.ts`. The screen is `#recipes/allergens` (`AllergenList.tsx`, lazy),
offered on the recipe list only while the display is on. "Checked, without X" means checked and not containing X: unchecked ingredients
appear only under "Not checked". Nutrition per 100 g follows the person's setting (phase 2). Open Food Facts is credited when any saved
list names it as its source.

## Phase 5: the built-in food lists

First one list (USDA Foundation Foods, 13 December 2026), then five (14 December 2026, on the owner's decision to bundle the tables
that could be downloaded): Ciqual 2020 (ANSES, with French names), the Swiss Food Composition Database 7.1, CoFID 2021 (UK), USDA
Foundation Foods and USDA SR Legacy. About 14,500 foods, about 0.5 MB packed, about 4 MB in memory once a search has read them.

Each list is a folder under `packages/importer/src/foods/` (`about.json`, `foods.json.gz`, `build.mjs`), and `builtin-foods.ts` reads
whatever folders are there on first use. That is how a list stays removable: deleting its folder takes it out of the search, the
settings screen and the tests, and nothing else names it. The README in that folder says where each file comes from and how to
make it again. NEVO, the Canadian file and the German BLS are not in the app: they could not be fetched, and NEVO's terms need a
request of its own.

Every list is shown with its publisher's credit and licence under Prices, Lookup settings (`lists` on `GET /nutrition/settings`).
A list of another publisher has its own switch per business (`listsOff` in the setting `nutrition.lookups`, so a list added by an
update is on); the two USDA lists answer with USDA's switch, as USDA (`follows`), so a live hit for the same food is dropped and
`/nutrition/detail` answers from them without calling USDA. A search shows at most four foods per list, built-in lists first;
`guessNutrition` falls back on them last. A saved ingredient keeps the list's short name as its source. No list carries allergens,
by design. CoFID's licence is read two ways by its own publisher (Open Government Licence on GOV.UK, non-commercial in an API
document): it is in on the owner's decision, credited under the Open Government Licence, and is the first folder to delete if that
turns out wrong.

## Cook proposals

A role without `allergen confirm` still cannot save "contains none" (it is refused, as before). It can say, with `POST /ingredients/:id/allergen-proposal`
(`recipe write`), that an unchecked ingredient contains none: `ingredients.allergens_proposed_by/at` (migration 0040). The list itself stays empty,
so the ingredient is still "Not checked" everywhere and nothing is said to guests. It is refused while the display is off and for an ingredient that
already has a list; saying it twice keeps the first note. Someone who may confirm opens the ingredient and saves the list (which clears the
note) or turns it down (`DELETE`, `allergen confirm`). Shown on the recipe's "Ingredients with gaps", the ingredient form, the allergen list
("To confirm") and the allergen file (last column). Not verified: how a real kitchen uses it; the wording is new and needs John's review.

## Scheduled record check

`refreshAllAllergens` / `refreshAllergenRecords` (`packages/importer/src/allergen-suggest.ts`, started by `apps/server/src/allergen-refresh.ts`):
every six hours (the first run twenty minutes after the start), for each business with the display on, the barcodes of ingredients that have a
saved list and whose kept record is missing or 30 days old, oldest first, 25 per run, 1.5 s apart, through `safeGet`. It stops at once on
"slow down". Same effect as "Look again": a kept record, and the re-check mark when a changed record lists an allergen the list lacks; no list is
changed and nothing reaches guests. A missing record is fetched once as the baseline, which marks nothing. Only barcodes leave the server,
as with a hand look-up. Not verified: against the real service (tests use a stand-in), and how many records a real menu has.
