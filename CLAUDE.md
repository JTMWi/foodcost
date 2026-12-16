# Foodcost (branch `next`)

TypeScript monorepo (pnpm workspaces + Turborepo). Read `docs/adr/` before changing structure. The app this
one replaced (the old `legacy/` folder) is gone from the tree; "legacy" in comments and ADRs means that app, and
its code is in git history. Tests that compared against it now compare against recorded results
(`test/__snapshots__`): update a snapshot (`vitest run -u`) only when a result is meant to change.

## Layout
- `packages/ui`: design tokens (`src/tokens.ts`, 3 themes x light/dark/contrast), shared React components and the
  screens' words (`src/i18n.ts`: `textsOf`, `startLanguage`, `chooseLanguage`).
  After editing tokens run `pnpm --filter @foodcost/ui tokens`; a test fails if `tokens.css` is stale.
  `TextField` with `type="password"` gets its Show/Hide button by itself (e2e: `getByLabel("Password", { exact: true })`);
  `ScreenHeader` sets the page title, and its `tools` (the page's main buttons) are a bar of their own under the header that stays at the top while the page scrolls (`.fc-header__tools`, sticky, no script); `useLeaveWarning` (spread on a `<form>`) asks before a reload or close once the form was changed; `useUnsavedEntry` with `heldBack` (asked by an app's router) also asks before another screen of the app, used by the stock app's delivery form; `focusFirstInvalid` (called in each app's `main.tsx`) focuses the first `aria-invalid` field after a submit; `Screen` has the skip link.
- `packages/db`: Kysely on Node's built-in SQLite or PostgreSQL. `schema.ts` types every table; migrations in
  `src/migrations/` (never edit one that has shipped on `next`; add a new one). On SQLite each migration runs in a
  transaction of its own (`allOrNothing`), so none may switch `PRAGMA foreign_keys`; `pendingMigrations` says what a
  start would change. A migration that touches a table adds that table's row to the upgrade test in
  `test/migrations.test.ts`. `seal.ts` encrypts personal data.
  `errors.ts`: `InputError` (message shown to the person, `field` for the input) and `ConflictError`, for every package.
- `packages/auth`: Better Auth wrapper (companies = organizations, roles, invitations, 2FA) and device tokens.
  Apps import `@foodcost/auth`, never `better-auth`. `apps.ts`: which apps a business uses (`apps.kitchen`,
  `apps.inventory`, `apps.shifts`, `apps.tasks` (an add-on, true only while shifts is on) and `apps.dimona` (on until hidden: hides the Dimona list, its reminders and the `dimona_unfiled` check, `dimonaHidden` in `packages/shifts/src/findings.ts`; closes no route) in `company_settings`; what it gets before it chooses follows `START_APP`). Optional parts (ADR 0034): `apps.stock`, `apps.screens` and `apps.till` are switches too, on until switched off; `APP_NEEDS` says what a part stands on (stock and till need `kitchen`, `inventory` needs `stock`, `tasks` needs `shifts`) and `withNeeds` switches a part off while its need is off. The owner decides: no licence key, no list per install, no separate image. Screens follow the switches: the phone app's helpers (`setParts`, `stockOn`, `countsStock`... in `apps/web/src/api.ts`), the back office's `groupsFor` and `areaShown` (`apps/admin/src/hub.ts`), the screen app's `SwitchedOff`; a front end treats a part an answer does not name as on (`apps.stock !== false`). A new link between two parts gets a case in `apps/server/test/optional-parts.test.ts` with both on and one off. `apps/server/test/part-combinations.test.ts` saves every setting of the switches (John: every combination is tested) and asks one route per part: a new switch is a name in its `PARTS` and a probe. `team.ts`: invitation details for the join page
  (`#join/<id>`, public `GET /api/invitations/:id`), temporary passwords set by an owner/admin (refused for someone
  who also works in another company). Team routes are `apps/server/src/team-routes.ts`.
  `access.ts` (ADR 0027): a person holds one or more roles (`memberships.role`, commas between); what they allow is a list of
  switches "area.action". A role the business saved is a row in `company_roles` (its own switches and task level); a role with no
  row is the ready-made one in `roles.ts`. `loadAccess` gives the person's `Access` (union of switches, highest task level,
  `isOwner`); routes ask `allowed(c, area, action)`, which reads `c.get("member").access`. A name nobody knows allows nothing.
  The sign-in library refuses role names it does not know, so custom roles are written by our own code (`test/library-roles.test.ts`).
  `presets.ts`: whole-role and small presets as lists of switches with on/off values. `role-admin.ts`: `listRoles`, `saveRole`,
  `removeRole` (read `holdersOf` first, never query `db.kysely` inside `withCompany` on SQLite), `checkGive` (a giver gives only
  switches they hold; `big` asks for the password again), `setMemberRoles`/`setInvitationRoles` (our own SQL). Routes:
  `apps/server/src/role-routes.ts` (`/roles`, owners write, admins read) and `team-routes.ts` (`roles` list per person). Screen: `apps/web` Roles (lazy).
  Whom a role plans shifts for (`plans_all`, `plan_positions`, `plan_sites` on `company_roles`; `Access.plan`; `/api/me` `plan`): the Chef
  role has `roster write` but plans nobody until an owner lists positions. Every route that writes a shift, time off, availability, a
  swap answer or an absence asks `planGuard` (`apps/server/src/plan-guard.ts`, rules in `packages/shifts/src/scope.ts`); a new roster
  write route needs a guard call, and week-wide actions use `everyoneOnly`. `plansForPositions`/`plansSite` (`@foodcost/ui`) only shorten lists.
- `packages/costing`: pure costing rules, money in cents as floats until display. Amounts cross between weight,
  volume and pieces only through what the ingredient weighs (`convertVia`; `gramsPerMl` and `gramsPerPiece`, kept in the
  ingredient's `nutrition` JSON and put on its `Pack`): costing, stock use and nutrition all use that one rule. A recipe
  may say how much it makes (`yield`); a line can then take part of it by amount (`amount` on the line, stored as the
  line's unit; `"serving"` means servings). `subServings` turns an amount into servings for every caller. A dish's part that is a recipe works the same way (`menu_item_components.unit`: `"serving"` or a unit of the recipe's yield): every reader goes through `partLine`/`partServings`/`labelPart` (`packages/kitchen/src/pricebook.ts`), never `qty` as servings by itself. `wholeServings` rounds what is left of a recipe down to whole servings (`getStock` gives `servings` and `servingQty` for a ready-made recipe; screens show the exact amount beside it).
  `test/worlds.test.ts`
  runs them on generated data against recorded results. Allergens (EU 14; null = not checked, never "free") and
  nutrition per 100 g live here too, checked the same way in `test/labels.test.ts`.
- `packages/kitchen`: ingredients (only the name is required: price, pack, vendor, allergens and nutrition are optional everywhere, and a cook may add one by name), groups, vendors, recipes (photos in `images`, bytes in the database, type read from the bytes;
  unused pictures swept after a day unless a recorded change names them), menu items (price + VAT per channel, saved in place: only the prices and parts that changed are written; till fields such as `product_code`, department and `vat_code` are kept on save, ADR 0010), price history, cost reports (CSV). Supplier statistics (plan phase 1): `supplier-prices.ts` (`supplierPriceChanges`: per supplier, the change in price per kg, l or piece over a period, read from the price history step by step; a step on which the supplier changed counts for nobody; `supplierPriceReport` for the periods 30, 90, 365 and `year` with last year as `previous`), `GET /reports/suppliers/prices` (`report read`, `price read` and `cost read`; CSV), screen `#prices/supplier-prices` (`SupplierStats.tsx`, `ChangeBar` in `@foodcost/ui`). Comparing suppliers (phase 2, screen `#prices/suppliers`, `SupplierComparison` in `Invoices.tsx`): `GET /reports/suppliers/compare` (report readers who see prices and costs, or whoever writes prices; CSV) answers `groups` (`groupComparison`: per ingredient group with two or more suppliers, each supplier's cheapest ingredient per kg, l or piece; only same-unit prices, the rest counted in `leftOut`; `used` is the group's default) and the older `supplierPrices` of `packages/importer/src/invoices.ts` (latest applied invoice price per supplier of one ingredient). Delivery conditions (phase 3, migration 0054): optional columns on `vendors` (`VendorConditions`, `conditionsOf` in `catalog.ts`: minimum order, delivery cost, free delivery from, delivery days, order deadline, days to pay; in cents, empty = not said) and `ingredients.shelf_life_days`; `orderAdvice` (`packages/stock/src/order-advice.ts`) puts `advice` on a draft order read with prices (`getOrder`: how far under the minimum or from free delivery, counting the orders that go out with it, and `topUps`: low stock at the site first, then what keeps `KEEPS_FROM_DAYS` or more): it never blocks and never changes an order, and a reader without prices gets none. Spend, reliability and papers (phase 4, migration 0056): `supplierSpend`/`supplierOverview` (`packages/importer/src/supplier-spend.ts`: applied invoices per supplier on the printed date, product lines as read, `invoices.charges` = the charge lines `readInvoice` leaves out of `lines` and now returns as `charges`; `weighted` = each product's price change times the money spent on it, by the ingredient a line matched when read), `supplierReliability` (`packages/stock/src/reliability.ts`: received orders closed in the period, packs in of packs ordered, lines short, days from ordered to closed), `GET /reports/suppliers/overview` and the papers routes in `apps/server/src/supplier-routes.ts` (`supplier-papers.ts`: table `supplier_papers`, in the backup file as part of `inventory` (bytes as `supplier-papers/<id>`, `Bundle.papers`; restored only into its own business, for a supplier that is here, type read from the bytes again, 12 MB and 500 per supplier; replace mode keeps a supplier that holds papers), type from the bytes, 12 MB; `/vendors/:id/papers`, `/vendor-papers/:id[/file]` APP_ONLY, delete asks the password again and is logged); screens `SupplierStats.tsx` and `VendorPapers.tsx`. Order deadline in numbers (migration 0061): `vendors.order_days_before` and `order_by_minute` (`orderDaysBefore`, `orderByTime` "HH:MM" in `VendorConditions`; the older words in `order_deadline` stay until the numbers are saved); `nextOrderDeadline` (`packages/kitchen/src/order-deadline.ts`, pure, on the site's wall clock through `localMoment`) gives the next moment to order and its delivery day; `orderAdvice` puts it on a draft as `deadline`, and `kitchenHome` answers `orderBy` (suppliers whose deadline is within `REMIND_WITHIN_MS` while a draft waits or something of theirs runs low; drawn in the Home block `orders`); no push is sent for it. Saved by switching: `groupComparison(scope, { spendByIngredient })` answers `saving` per group (what was spent on its members in twelve months, from `spendByIngredient` in `supplier-spend.ts`, times how much dearer each is than the cheapest today). Home (phase 5): `kitchenHome` answers `suppliers` (`raised` and names: suppliers with a product that got dearer in the last 30 days; only for readers of the supplier report, null when none; never a price or a percentage), drawn by `KitchenTiles`. Groups are made with `groupTogether` (`POST /groups`, `price write`; `GET /groups`, `listGroups`) and an ingredient joins or leaves one with `groupId` on its form. Throws `InputError` (message shown to the person,
  `field` for the input). `getRecipe(..., { withCosts })`: pass `can(role, "cost", "read")`.
  `deleteIngredient` archives instead of deleting when stock items, barcodes, invoice wording or order lines name it
  (their cascade would not come back on undo).
  Allergen display (ADR 0028): company switch `allergens.display` (`getAllergenDisplay`, off by default; off sends no new data and applies
  no new rule); `ingredients.allergens_by/at/source` stamped only when the list changes; `allergen.confirm` is who may save "contains none"
  (`mayConfirm` on `createIngredient`/`updateIngredient`); per-line `allergens` and `labels.allergens.detail` come from `lineAllergens` and
  `recipeBreakdown`/`partsBreakdown`. A database result never sets "none" (suggestions only). `person_settings` (per person and business, key
  `recipe.showNutrition`; `getPersonSetting`/`setPersonSetting` in `@foodcost/auth`, routes `person-routes.ts`, not in the backup): the cook's
  own choice to see nutrition; only offered while the display is on. Phase 3: `allergen-suggest.ts` in `packages/importer` (OFF by barcode through
  `safeGet`, cache `food_lookups`, `allergens_recheck_at` set only when a changed record lists an allergen the saved list lacks), route
  `allergen-routes.ts`; a suggestion never saves itself and an empty record is never "none"; `refreshAllAllergens` (started by `allergen-refresh.ts`) is the scheduled look: only the re-check mark, only while the display is on. Phase 4: `allergenReport` (`reports.ts`), `GET /reports/allergens`, screen `#recipes/allergens`. Cook proposals: `POST`/`DELETE /ingredients/:id/allergen-proposal` (`proposeNone`/`turnDownProposal` in `catalog.ts`, columns `allergens_proposed_by/at`): a note on an unchecked ingredient, never a list; saving any list clears it. Phase 5: the built-in food lists (`packages/importer/src/builtin-foods.ts`; one folder per list under `src/foods/` with `about.json` (credit and licence, shown under Prices, Lookup settings), `foods.json.gz` and its `build.mjs`: Ciqual, Swiss, CoFID, USDA Foundation and SR Legacy; nutrition only, never allergens) join nutrition search, detail and guess. A list is taken out by deleting its folder (README there); a business switches one off with `lists` on `PUT /nutrition/settings` (`listsOff` in the setting), and a USDA list follows the USDA switch.
- `packages/stock`: stock locations per site, tracked ingredients (pack name + size), counts (each count is a
  `stock.counted` event; a late count keeps its `at`, stock moved since is applied on top, a later count wins, the
  sender's `eventId` makes a resend a no-op) and stocktakes (`stocktake.ts`: events, no table; ADR 0009).
  `recordUsage` is the one stock-movement function (made / sold / thrown away / received): tills and screens use it too.
  `moves.ts`: `moveStock` (between places, a `stock.moved` event with signed moves), waste reasons (company setting
  `stock.wasteReasons`; a waste needs one) and `itemHistory`. Invoice apply with `toStock` records each delivered line
  through `recordUsage` (undoing the prices leaves the stock).
  `reports.ts`: stock value per location, usage between two finished stocktakes (each place followed from its count in
  the first to its count in the second; made/sold/wasted include `short`), waste per reason; `*Table` gives CSV rows.
  Late use: in `recordUsage`, a place whose last count (`stock_levels.counted_at`) is after the event's `at` keeps its figure; the move is written on that place with `late: true` (reports and history count it; `movedSince` and `checkLevels` skip it), and `at` is never in the future.
  `level-check.ts`: `checkLevels` works every `stock_levels.qty` out again from the events (in `seq` order) and lists what differs (`GET /stock/reports/check`, Numbers, Check); it changes nothing, and `test/agree.ts` runs it at the end of every stock test file, so a new way to change a level needs its event.
  `orders.ts`: what to order (below the minimum counting what is on order, up to `par_qty`, whole supplier packs), purchase
  orders draft → ordered → received/cancelled, receiving through `recordUsage` (a delivery id makes a resend a no-op).
  Several pack sizes (ADR 0030): `ingredient_packs` (extra sizes, ordering only; `addPack`/`deletePack` in `packages/kitchen/src/packs.ts`) and `choosePacks`
  (`packages/stock/src/packs.ts`, pure): least over, then fewest packs, then lowest price; `orderSuggestions` returns `picks`, an order gets one line per size.
  Phase 6 (central kitchen): `production_plan_shares` (a plan's `servings` is the whole batch; shares for other sites, `setShares` in `production.ts`), `sendShares`/`POST /stock/production/:id/send` (`stock count`) and `transferRecipe` (`transfer.ts`): two `stock.transferred` events (one per site, ids from the share via `transferEventId`, signed moves; in `MOVES`, reports and item history as moved). A recipe must be kept ready-made at every site involved. `takeBackShare` (`POST /stock/production/:id/take-back`, `stock count`) is the undo of a send: a second transfer the other way (event ids from `<share id>:back`), then the share is replaced by an unsent one with a new id; `owing` lists a finished plan for two days after a send so it can be taken back.
  Asks between sites: `production_requests` (NOT_BACKED_UP) and `requests.ts` (`askForBatch`, `acceptRequest`, `closeRequest`, `listRequests`; the scoped builder takes no table aliases); an ask is no demand, a yes grows the making site's open plan of that recipe and day (or makes one) with a share for the asker. Routes `/stock/production-asks` in `production-routes.ts` (ask and withdraw `stock count`, answer like planning); screen `BatchAsks.tsx`.
  Phase 7 (tasks from a plan): `production_plans.task_parts` (JSON: `PlanPart` from/to step, person, day, start, assignment id; `setPlanParts`); body `tasks` `{ start, split, parts: [{ staffId, day, start }] }` on `POST`/`PUT /stock/production` (`null` takes them away), made by `giveParts` in `production-routes.ts` through `planOf` (exported from `task-recipe-routes.ts`); a plan moved without `tasks` moves its parts by the same days; the single `staffId` way still works and replaces the parts.
  Phase 5: `planNotes` (`plan-notes.ts`, `GET /stock/orders/plan-notes`: `notCounted` = plan ingredients not tracked at the site, `prepShort` = kept-ready recipes short for the plans; neither adds to suggestions) and `Order.plansChanged` on drafts (plan changes in `changes` after the draft).
  Look-ahead and lead times (ADR 0031, phase 4): option `production.lookAheadDays` (`getLookAheadDays`, kitchen `options.ts`, default 7) and `vendors.lead_time_days`; suggestions carry `neededBy`/`orderBy`/`late` on production lines and `leadTimeDays` per vendor.
  Production plans (ADR 0031): `production_plans` (recipe, site, day, servings, status; `production.ts`, routes `/stock/production`, `stock setup` or `task write` to write) are demand:
  `orderSuggestions` nets what open plans within the look-ahead (7 days; overdue ones always) take, expanded like "made" (`planUses`), against stock plus what is on order;
  a line has `kind` (`low_stock`/`production`/`both`), `lowQty`/`productionQty` and `plans`, and the pack rule runs on the whole need. A plan moves no stock. A plan can be given to a person (`staff_id`, `assignment_id`, plain data): `production-routes.ts` makes and removes the recipe's task (`ensureTask`) and is the one place joining plans and tasks. `finishPlan` (`POST /stock/production/:id/finish`, `stock count`): `record` books "made" through `recordUsage` with `planEventId(plan)`, otherwise only closes; never automatic. Where a made recipe is put (`locationId` on "made" and on the finish; default its first place) is asked by `PutAwayField` (`apps/web/src/put-away.tsx`) in every screen that records "made".
  One supplier order for several sites: `purchase_orders.group_id` (`joinOrders`, `leaveGroup`; `POST /stock/orders/:id/join|leave`, `stock setup`): each site keeps its own order and delivery, `markOrdered` marks every draft of the group, `getOrder` gives `together` and `canJoin`, `togetherTable` is the CSV with `?together=1`.
  Orders go out by hand (`sent_via` "manual"); a sender such as email is a new `ORDER_SENDERS` value, nothing else.
  A new movement event type must be added to `MOVES` in `stock.ts`; one amount is at most `QUANTITY_MAX` (10,000,000). Ingredients of kind `supply` never go into recipes.
  ADR 0016: a recipe is kept in stock through an ingredient row of kind `prep` (`recipes.prep_ingredient_id`, `trackItem`
  with `recipeId`), worth what its recipe costs, filled by "made" (a negative move in `production.made`) and used
  instead of its ingredients where the site keeps it; a new list of ingredients for people leaves `prep` rows out.
  Stock is shown in two groups, "Food" and "Non-food" (ADR 0009): `group=food|nonfood` on `getStock`,
  the stock reports and order suggestions (`cleanGroup`, `inGroup`), a view of `ingredients.kind` (`prep` is food), nothing stored.
  Every move, short amount and count on an event carries `unitCents` (the price of one unit then): money about the
  past is `valueThen`, money about stock now is `stockValue` with a pack from `loadPacks`, never a pack built by hand
  (`packOfRow` is the one place that builds one).
- `packages/importer`: recipe import from web pages (schema.org JSON-LD) and Mealie; line parser and price-list
  matcher checked against recorded results (`test/lines.test.ts`). Other hosts only through `safeGet` (private addresses refused, except
  the configured Mealie host), never inside a `withCompany` transaction. The Mealie token is sealed. Also nutrition
  lookups (USDA FoodData Central, Open Food Facts; USDA key sealed and
  sent as a header), barcode services (`barcode.ts`) and import pictures.
  Barcodes on ingredients (`barcodes` table, in-store EAN-13 codes starting with 2) live in `packages/kitchen`.
  Invoice import: `invoice-read.ts` (CSV and the line reader; PDFs through `unpdf` in `pdf-read.ts`, on a thread
  that is stopped after 30 s or 512 MB; Excel through `read-excel-file` in `xlsx-read.ts`; ADR 0014: no other file
  imports either library; checked against recorded results in `test/invoice-read.test.ts`, sample files in `test/fixtures`), `ocr.ts` (Tesseract, pinned packages, no runtime install; per-company switch or
  `FOODCOST_OCR=tesseract`), `invoice-ai.ts` (company's own Anthropic or OpenAI key, sealed; Anthropic through the
  official SDK; `testAiKey` after `aiTestConfig`, `POST /invoices/settings/test`, tries a typed or the saved key and saves nothing), `invoices.ts` (preview stored in `invoices`, wording memory in `invoice_matches`, apply writes prices
  through history with source "import" in one batch; an invoice that repeats an applied one — same supplier and number, or same file — is refused unless `again` is sent; `readInvoice` leaves out deposits, transport and credit lines and says so in `warnings`). On the import screen each line is ticked for its price (`updatePrice`), for the stock (`addStock`, only for someone who counts stock) or both, with a master tickbox for each above the list; a line for the stock alone is sent as `keepPrice` with `ingredientId` and `received`, changes no price and is refused for a new ingredient. `times.ts`: durations and the waiting a step's words ask for, shown
  as guesses on the import screen and saved only as the person sends them back (`stepTimes`, ADR 0022). The effect on recipes and dishes is `priceChangeImpact` in
  `packages/kitchen/src/impact.ts`. Files are read between two company transactions, never inside one.
  Stored Open Food Facts extract (John, 16 Dec; `off-extract.ts`, off unless the server setting `OFF_EXTRACT` is `on`): `runExtractJob` streams the dump (`OFF_DUMP_URL`, through `safeStream` in `fetch.ts`, the guarded twin of `safeGet`), keeps only records whose `countries_tags` hold `en:belgium` or `en:france` and trims them to the fields the screens read (`trimRecord`), builds `off-extract.db` beside the database (table `off_products`) through a temporary file renamed at the end, and writes `off-extract.db.status.json` (built date, count, last error); a failed run keeps the old file. `lookupExtract(code)` is read first by the barcode service `off` and by `fetchOffAllergens`; a code the file lacks goes to the live API as before. The file is shared by all businesses, never in a backup, and never makes a list "none". The job is started by `apps/server/src/off-extract-service.ts` (2 minutes after start, then checked every 6 hours, rebuilt when older than 28 days); `GET /server-settings` answers `offExtract` (`extractStatus`).
- `packages/backup`: company backups (`bundle.ts`: every company table in `tables.ts`, which must list every column;
  a new company table goes there or into `NOT_BACKED_UP` with a reason, a test checks), passphrase encryption
  (`crypt.ts`), files per company in `BACKUP_DIR` (`files.ts`), S3/WebDAV/Azure
  copies (`remote.ts`, SigV4 checked against AWS's example), item-by-item compare and restore (`restore.ts`: matched by
  id then name, new ids for another company's backup, one undoable batch) and the nightly job (`service.ts`).
  Price history (the change rows of ingredients) is a separate optional list in the file (`priceHistory`) and is written back before the
  ingredients, skipping rows already here; the rest of `changes` stays with the server. Settings with keys or passwords are never backed up (`BACKED_UP_SETTINGS` is an allow list).
  Fuller backups (phase 1): menus on screens, schedules and screens are items of their own in `restore.ts` (`screenMenu`, `schedule`, `screen` with its slides; `direct`: written with plain
  statements, not in the change history, so Undo leaves them and the safety copy holds them). An id inside JSON (a box's `itemId`, a schedule's `menuId` and picture, a screen's `menuId`,
  `scheduleId`, `menuIds`, `stations`, the `menus.logo` setting) goes through the same id map as a column (`inJson` leaves the text as written when nothing changes): a new id inside JSON of a
  backed-up table is added there and to `test/screens-and-tasks.test.ts`. `devices` in the file are screens only (never kind `pos`), without `SCREEN_STATE` and without a token: a restore
  makes no token, the screen is listed with `paired: false` (`listScreens`) and `pairOnto` (`POST /screens/:id/pair`) pairs a code onto it, refused for a paired screen. Task pictures travel as
  `task-media/<id>` (`Bundle.media`); videos are never read for a backup. `Bundle.absent` names tables an older file does not mention: their items are not "only here", and the logo setting is not removed. Replace mode never removes menus, schedules or screens.
  Planned production (`production_plans`, shares) comes back like the other records: only into its own business, only what is gone.
  Parts (phase 2, `parts.ts`): a backup made by hand can be of some of the seven `PARTS` (`cleanParts` adds what a part needs, `PART_NEEDS`; all seven = everything); `TABLE_PART` gives every backed-up table a part, `base` (in every file) or `split` (`images` by who names the id, `events` by `partOfEvent`, settings by `SETTING_PART` in `tables.ts`, which is also the allow list), so a new table or setting needs its part there. Such a file is version 3 with `parts`, leaves the other parts' tables out (`Bundle.absent`), and is named `foodcost-part-<letters>-...` (`PART_LETTER`, kind `part`, never pruned); `narrowBundle` is the one cut, used when gathering and when reading (a file is never trusted to hold only its parts). A restore of it says nothing about other parts: their items and settings are not "only here", and replace mode keeps an item that a row of an absent table still uses (`usedOutside`). The nightly backup and the safety copy are always of everything. `POST /backups` takes `parts`; `GET /backups` lists them.
  Parts at restore (phase 3): an opened backup is staged whole with `parts` (null = all it holds); `POST /backups/restore/parts` (`{ id, parts }`, no change, no password) sets them and compares again, and every comparison answers `choose` (the parts the file holds, with needs), `chosen` and `info.parts` (what the file holds). `POST /backups/restore` restores `narrowBundle(staged, parts)`, so what is restored is what was compared; the screen refuses to restore while the ticks differ from the comparison.
  The passphrase has three states (`readPassphrase`: none, open, broken): a business that chose encryption whose
  passphrase can't be opened gets no backup (`PassphraseBrokenError`), never a plain one. The one way past it is the safety copy before a restore, under a passphrase typed for it (`typed` on `makeBackup`, `passphrase` on `POST /backups/restore`, asked for when the comparison answers `needsPassphrase`; never saved). `makeBackup` reads the
  file back and counts its rows before pruning. The nightly job (`nightlyBackups`, driven by `tick` in tests)
  writes each outcome to the company setting `backup.lastRun` (never backed up; errors through `safeError`: no
  password, key or signed address, 300 characters), tries a failure again after 15 minutes three times, and
  `backupNotice` decides what owners are told (`GET /backups`, and `GET /backups/health` for the account screen).
  `server-copy.ts`: the nightly copy of the whole SQLite database (`VACUUM INTO`, accounts included) in
  `BACKUP_DIR/server`, owner-only, never downloadable in the app; PostgreSQL uses `pg_dump` instead.
  The same file writes the copy kept before an update changes the database (`writeUpgradeCopy`,
  `foodcost-before-upgrade-*.db`, newest 3, never counted by the nightly pruning).
- `packages/staff`: what shift planning stands on (ADR 0017), depending on `@foodcost/db` only: people (`people.ts`:
  `staff` rows with positions and an optional login; contracts in `employment_contracts`, where new terms are a new
  contract from a date that ends the running one the day before, and an edit is a correction; the hourly wage is an optional field of a contract, shown only with `hr`, and kept out of backups (`false` in `COLUMNS`: a restore leaves the one here alone and a contract that comes back has none) and out of the change history (`NOT_IN_HISTORY` in `history.ts`: an edit of the wage alone leaves no line, an undo never brings one back, `scrubHistory` removes older lines that held one)), positions (`positions.ts`; `removePositions` deletes what nothing names and archives the rest), sites and their opening hours (`sites.ts`, `hours.ts`: typed per weekday as
  "11:30-14:30, 18:00-23:00"). A position has a colour for the roster (`positions.color`, migration 0063: 1 to `POSITION_COLOURS`, null = the one its place in the list gives it; `listPositions` always answers one). The colours are `.sh-pos--<n>` in `apps/shifts/src/styles.css`, checked against every look's paper by `apps/shifts/test/position-colours.test.ts`; a shift on the roster has that edge, dashed while staff were not told (`sh-shift--draft`, with "Not published" as hidden words). `dimona-mode.ts` (who files Dimona, per quarter, ADR 0004) is parked.
- `packages/shifts` (package name `@foodcost/roster`; the app is `@foodcost/shifts`): the roster (ADR 0019), on
  `@foodcost/db` and `@foodcost/push` (which is on `@foodcost/db` only). `shifts.ts`: a shift is a row (site, day, minutes from midnight with an end past 1440 on the
  next day, optional position and person; no person is an open shift); a repeat is one row per day linked by
  `shift_series` (`repeat.ts`), changed `one`/`following`/`all`. `refuseBusy` is the one check that blocks (two
  shifts at once at any site, approved time off): every way a person gets a shift goes through it. `publish.ts`:
  changes are drafts with undo; `shifts.told` is what staff were told, a told shift taken off is `removed` until the
  next publish; `publish` writes one `roster.published` event and is not undoable. `hours.ts` (week hours against
  contract hours), `holidays.ts` (Belgium), `needs.ts` (staffing needs, short days), `templates.ts` (day, week and month
  templates, ADR 0021),
  `availability.ts` (what people say; blocks nothing), `timeoff.ts` (asked, approved or refused), `mine.ts` (what a
  person sees: told shifts only; requests for open shifts), `notices.ts` (what a publish told one person and their
  `roster.seen`, both read from the events). Staff never get a draft: a new answer for staff reads `told`.
  ADR 0021: `addShifts` is the save of the shift form (several people, weekdays); `publish`/`publishChecked` take `only`;
  `hide_end` and `available` are part of `Told`, and every answer for staff goes through `forStaff` (no end for an
  open-ended shift).
  Moving a shift by hand (ADR 0019, amendment): `apps/shifts/src/move.tsx` (`MoveHandle`: drag with pointer events, or pick up and put down with buttons; fetched by the roster after it is drawn, texts in `locales/en/move.json`) sends only `day` or only `staffId` to `PUT /shifts/:id`; no route of its own, so every refusal and guard is the form's, and the roster asks `/roster/checks` for the moved shift afterwards.
  ADR 0024 (clock): `clock.ts` (clock events in `events`, no table; `sessionsOf` folds `clock.corrected` over them; server time,
  sender's `eventId` makes a resend a no-op), `board.ts` (day board, `lateMinutes`), `absences.ts` (`shift_absences`), `timesheets.ts`
  (`timesheets`: a week approved by `clock correct`, never one's own unless `roster override`; approved weeks refuse corrections),
  `attendance.ts` (counts only, no ranking), `hours-export.ts` (approved weeks, CSV), `local.ts` (site-local day and minute).
  `pin.ts` (ADR 0029, phase 3): a person's clock-in PIN, only a salted PBKDF2 verifier in `staff_pins` (never readable, `NOT_BACKED_UP`); `checkPin` returns its answer (never throws, so the
  count of wrong tries is kept) and locks a person at every kiosk after 5 wrong tries (10 minutes, then an hour, then a day each time: `PIN_LOCKS_MS`, `staff_pins.lock_count`; a right or a new PIN starts again); `weakPin`; `giveOneTimePin` (no login only, `must_change`); `offlineEntries` (check value = SHA-256 of the verifier, only 6 digits (`PIN_MIN_OFFLINE`) and not one-time) and
  `punchSignatureOk` (HMAC under the verifier over `eventId|staffId|action|at`). `PIN_SETTINGS.iterations` (600,000) is lowered only in tests. `clockAction` takes `madeAt` for a queued punch (event `at`; `recorded_at` stays when it arrived).
  Routes: `apps/server/src/clock-routes.ts` (`/my/clock` is `APP_ONLY`); `confirmClockOut` in `@foodcost/tasks`. No payroll, no Dimona filing.
  Labour cost (plan doc "Labour cost on the roster", phase 1): `labour.ts` (`labourCost` pure: paid minutes × the wage of the contract that runs on the day × (1 + the mark-up for its `worker_type`), open shifts in hours only, people without a wage counted in `noWage`; `weekLabour`; mark-ups in the company setting `labour.markups`, percent per Dimona worker type, `getMarkups`/`setMarkups`). Switch `labour read` (owner, admin; a manager only when an owner gives it); `GET /roster/labour` answers totals only, and money for a total over fewer than `MIN_PEOPLE` paid people only with `hr read`; `GET`/`PUT /roster/labour/markups` (`settings write` to type them). Shifty: `Labour.tsx` (lazy, above the week). Not built: the budget (phase 2) and labour against sales (phase 3).
  ADR 0020: `checks.ts` (`runChecks`, pure: block or warn per `CHECKS`; a new check goes there with its level and a
  hand-worked case in `test/checks.test.ts`), `rules.ts` (rule values per country in code, each with source, date
  read and `doubt`; never a number in a check), `findings.ts` (loads the world, `overrideShift`, `publishChecked`:
  the route publishes through it, never `publish`; counters; `checksOff`: the company setting `roster.checksOff`
  lists checks a business switched off, which then say nothing), `documents.ts` (papers with dates in
  `staff_documents`, the file sealed in `staff_files`, type from the bytes, 10 MB; student years), `dimona.ts`
  (`dimonaLines` worked out from the roster, hand-filed records in `dimona_declarations` by `line_key`, sealed
  national numbers, CSV), `reminders.ts` (what is due; `lateChanges` from the publish events). Check messages are
  English sentences from the server.
- `packages/tasks` (`@foodcost/tasks`, ADR 0022), on `@foodcost/db`, `@foodcost/roster` and `@foodcost/push` only: the add-on `apps.tasks`. `tasks.ts`
  (library: task, steps saved by id, level), `assign.ts` (`giveTask`, `listGiven`: planners read the live shift, staff
  `told`; `tickStep`, `completeTask` writes a `task.completed` event, `clock_out_confirmed_at` waits for Phase 4),
  `media.ts` (pictures and videos in `task_media`, type from the bytes, never in the change history; the pictures are in the backup file, a video never is),
  `departments.ts` (company setting `tasks.departments`, a list of `{ id, name }`, front and back of house to start with; `task_assignments.department` is such an id; `GET`/`PUT /tasks/departments`; `changeAssignment`, `PUT /tasks/assignments/:id`: person, department, start), `levels.ts`. Levels staff < cook < chef < manager < owner come from `taskLevel(role)` in `@foodcost/auth`; the role
  `chef` is a cook for permissions. Routes: `apps/server/src/task-routes.ts`, closed by the `TASKS` pattern in `app-routes.ts`.
  Recipe steps carry `handsOnMin`/`restMin`; `tasks.recipe_id` (and `recipe_from_step`..`recipe_to_step` for a part) is plain data, and `task-recipe-routes.ts` is the one place that reads a
  recipe for a task (hands-on minutes + 10 %; `recipe-parts.ts` splits a recipe at rests, `planStarts` in `plan.ts` times the parts), outside the shift files on purpose.
- Announcements (design decision D7, migration 0064): `packages/shifts/src/announcements.ts` (table `announcements`, NOT_BACKED_UP: words, last day `until`, who and when; `postAnnouncement` queues a push of kind `news` to every staff login but the writer's, saying only that there is one; never edited, `removeAnnouncement` sets `removed_at`). Routes `apps/server/src/announcement-routes.ts`: `GET /my/announcements` (everyone), `GET`/`POST /announcements` and `DELETE /announcements/:id` (`roster write` and `everyoneOnly`). One way on purpose: no answer, reaction or read count, and no route for one. Shifty: `Announcements.tsx` (`#roster/announcements`, and `AnnouncementList` at the top of My shifts).
- Swaps and calendar (ADR 0026): `packages/shifts/src/swaps.ts` (`shift_swaps`: offer, yes, planner's answer moves the shifts and
  publishes only those through `publishChecked`; offers end at the shift's start) and `calendar.ts` (`calendar_feeds`: a secret
  address per person, only its hash kept, served by `app.ts` at `/api/calendar/<token>.ics` without a sign-in, same 404 for
  anything not live, 30 asks a minute). Routes: `apps/server/src/swap-routes.ts`. Neither table is in the backup file.
- `packages/mail` (`@foodcost/mail`, ADR 0025): the one SMTP transport (nodemailer, pinned) and `mailConfigOf(env)` (`SMTP_*`; no host =
  no mail; `SMTP_SECURITY` `starttls`/`tls`/`none`, empty = STARTTLS when offered, and required once a user name is set so a password never goes out in the clear, the older `SMTP_SECURE=true` = `tls`). `checkMail` connects and signs in without sending, `explainMailError` turns a failure into a sentence; `server-routes.ts` uses both for `POST /server-settings/mail-test` (the saved settings, before a restart) and the `mail` status in `GET /server-settings`. The test host is `test/fake-smtp.ts` (its certificate in `test/fixtures` protects nothing). No company data. Roster mail is decided in `packages/shifts/src/mailbox.ts` (queued inside the transaction of a
  publish or a time-off answer into `mail_outbox`, off until an owner switches it on, `mail.optOut` per person) and sent by
  `apps/server/src/mail-service.ts` between transactions (3 tries; the table is `NOT_BACKED_UP`). `mail-routes.ts`: settings, test mail
  (password again), `/my/mail`. Mail is English. `SMTP_PASSWORD` is a secret: from `.env`, or, where that sets none, typed on Server settings (`mailPassword` on `PUT /server-settings`, kept in the settings file, never sent back, dropped when `SMTP_HOST` changes there).
- `packages/push` (`@foodcost/push`, ADR 0033), on `@foodcost/db` only: web push. `lib.ts` is the one file importing `web-push` (pinned; types by hand in
  `web-push.d.ts`); `keys.ts` (`pushConfigOf(env)`: `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` and an https `BASE_URL`, else null = no push);
  `hosts.ts` (`PUSH_HOSTS`, `cleanEndpoint`: a new browser maker is a line there); `send.ts` (`payloadOf`: Declarative Web Push, `navigate` always in
  this install; `createPusher`: the library encrypts and signs, `httpsPost` makes the request and refuses private addresses; 404/410 = gone, anything else
  only failed); `store.ts` (company setting `push.enabled`, off by default; `push_subscriptions`: one row per browser found by the hash of its address,
  ten per person, forgotten after five failures; `queuePush` into `push_outbox` inside the transaction of what it is about, a no-op while the business
  is off or the person has no phone; both tables `NOT_BACKED_UP`). `apps/server/src/push-keys.ts` makes the key pair at the first start on https and
  writes it to the settings file (the private key is in `SECRETS`); `push-service.ts` (`pushToPerson`, `sendDuePushes`: between transactions, 3 tries,
  nothing for someone no longer a member); `push-routes.ts` (`/push...`, `SHARED` and `APP_ONLY`; the person from the login, an address or key of a
  phone is never sent back or logged; `/push/settings` is `settings write` and behind the back office door). Browser side: `@foodcost/ui/push` (its own entry, so it stays out of the first scripts;
  `pushSupport`, `switchPushOn` only from a tap, `forgetPushHere` at sign-out), Shifty's `public/sw.js` (shows notifications only: no fetch handler, keeps no
  files) and `PushChoice.tsx` on My shifts; back office `Notifications.tsx`. Phase 1: `packages/shifts/src/pushbox.ts` decides the roster's pushes beside
  each mail (`queueRosterPushes` in `publish`, `queueTimeOffPush` in `decideTimeOff`, `queueSwapPush` in `offerShift` to a named colleague, `takeSwap`,
  `declineSwap` and a planner's no; a yes is a publish). The person is `staff.user_id`. Words are counts and days only, a colleague's first name on a swap:
  never a time, a site, a note, a reason or a price. `choices.ts` (`NOTIFY_KINDS`, person setting `notify.off` = what a person switched off as
  `<push|mail>.<kind>`; `wantsNotice` is asked by `queuePush` and by `recipient` in `mailbox.ts`), routes `GET`/`PUT /push/choices`, tick boxes
  `NotifyKinds.tsx` on both cards of My shifts. A new kind of push is a `queuePush` call next to the mail it goes with and, when people may switch it
  off, a name in `NOTIFY_KINDS`. No quiet hours (John, W5). Phase 2: kinds `asks` and `task` (phone only: `MAIL_KINDS`, `kindsOf`). Planners are told by
  `queuePlannerPushes` (`pushbox.ts`: days off asked, open shift asked, swap taken; reach as in `planGuard`, a swap only to who may publish, never the asker);
  the route reads who plans first with `plannersOf` (`@foodcost/auth`, memberships are never asked inside a company transaction). `queueTaskPush`
  (`packages/tasks/src/notify.ts`) in `giveTask` and `changeAssignment`: only the day, and nothing for a task on a shift staff were not told about.
  `/push/choices` answers `offered` (the kinds worth a box for this person); `pushFigures` has `kinds` and `failures` over `KEPT_DAYS`.
  Phase 3 (what follows the clock): `queueTimedPushes` (`push-service.ts`, once a minute, per business with push and shifts on; `noticePeople` first) calls
  `queueShiftReminders` and `queueNotClockedIn` (`packages/shifts/src/timed.ts`) and `queueLateTaskPushes` (tasks). Each has a key with its moment and is only
  queued within `FRESH_MIN` (30) of it. The reminder is the person setting `notify.reminder` (30/60/120, off by default; `reminder` on `/push/choices`, kind
  `reminder` with no tick box). Not clocked in: after `lateMinutes`, to `clock correct` (sites of their reach), never in a business with no clock event in 15 days.
  Late task (John's rule, only while no step is ticked): "not started" at the task's own start, "start now" at the shift's end minus the task's minutes minus
  `tasks.lateMinutes` (`taskLateMinutes`, default 15, on `/push/settings`). `queueRequestRefusedPush` tells a person they did not get an open shift. A new timed push goes into
  `queueTimedPushes` with a key and the fresh window.
  Phase 4 (food costing side): `apps/server/src/kitchen-pushes.ts` (`queueBackupPushes` from `readLastRun`: a failed night told at its last try + `RETRY_MS` + 5 minutes, a failed copy at once, kind `backup`,
  to `noticePeople(...).keepers` = `settings write` + `hr write`; `queueOrderDuePushes` from `orderReminders` in `packages/stock/src/home.ts`, kind `orderdue`, to `orderers` = `stock setup`, naming the delivery day only, never the supplier; `tellAllergenCheckers`
  called by `allergen-refresh.ts` after the scheduled look, kind `allergen`, to `checkers` = `allergen confirm`). `queueTimedPushes` queues the backup push for any business with push on; `queueKitchenPushes` (every 20th sender tick) the order push for those with food costing. These three kinds are phone only
  and `offered` in `push-routes.ts` by permission. The phone app has `apps/web/public/sw.js` (shows notifications, no fetch handler; a tap focuses a window of the app the address belongs to by its first path segment), registered in `apps/web/src/main.tsx` on https, and the lazy screen
  `Notifications.tsx` (`#account/notifications`, phones saved with `app: "web"`); a new kind there is a line in `KINDS` and its words.
- `packages/till`: `TillAdapter` contract for till connections (ADR 0006). No till API code outside adapters.
  Our own till is a separate, closed-licence product in the private repository `JTMWi/foodcost-till` (ADR 0011);
  it speaks `packages/till-contract` on `/api/till/v1` (below) and uses no `TillAdapter`: that contract is for tills we pull from.
- `packages/till-contract` (`@foodcost/till-contract`, **MIT**, not GPL: its own `LICENSE`): the messages Foodcost and a till send each
  other, as types, JSON Schemas (`check.ts` is the small checker: `problems`, `fits`), and one sample per message (`samples.ts`). It
  imports nothing from the repository and has no dependency (its test checks), every schema refuses fields it does not name, and
  `CONTRACT_VERSION` is the package version: a change an older till can't read is a new major version. First message: `MenuVersion`.
  Menu versions (ADR 0011): `packages/kitchen/src/menu-versions.ts` (`draftMenuVersion`: the site's dishes that have a product code,
  a department, a price and a VAT code a till knows, the rest in `leftOut` with reasons; `publishMenuVersion` writes the next number
  into `menu_versions`, or answers the last version when the menu is the same; prices go over with VAT, an open price as 0; never a
  cost), routes `apps/server/src/menu-version-routes.ts` (`GET`/`POST /menu-versions`, `GET /menu-versions/:number|latest`, `menu write`).
  No function or route changes or deletes a published version.
  The hub of our own till (contract 0.2.0): enrolled like a screen but with its own routes. The hub asks for a code (`POST /api/till/v1/pair`),
  someone types it in the back office (`POST /kitchen/tills`, `till-routes.ts`, `device write`; `claimTill` in `packages/auth/src/devices.ts`
  makes a device of kind `pos`, one live hub per site, and sets the site's `fiscal_mode` to `own_till`; never at an `external_till` site), and the
  hub collects its token once in the answer of `/pair/poll`. `listScreens` leaves `pos` devices out and `DELETE /screens/:id` removes screens only;
  a hub is removed with `DELETE /tills/:id` (password again). `apps/server/src/till-v1-routes.ts` (mounted in `app.ts`, Bearer token of a `pos`
  device only, closed while food costing is off): `GET /site` (`TillSettings`), `GET /menu/:number|latest` (the published bytes, ETag = their
  SHA-256), `POST /events` (Content-Length, at most `EVENTS_MAX`, one answer per event, each event in a transaction of its own).
  `recordTillEvent` (`packages/stock/src/till-events.ts`) is the one place that acts on a till's event: checked against the contract first;
  training events are ignored; `order.sent` books a kitchen order under the till's ids (`bookOrder` with `id`), `order.changed` changes lines the
  kitchen has not finished, `sale.closed` is kept as a `till.sale` event (a management figure: no fiscal data, no signature) and books as sold only
  its lines that never went to the kitchen (the kitchen's Done books the others); a refund moves no stock. The event id makes a resend a no-op.
  Contract 0.4.0: `TillSettings.establishmentNumber` (optional, ten digits or null) is the site's `establishment_number` (typed on the Shifty Sites screen, any spacing) cleaned by `establishmentUnit` in `till-v1-routes.ts`; a value that is not ten digits goes out as null and the till says what to fill in. The till no longer asks for it by hand.
  Contract 0.3.0: `GET /staff` (`TillStaff`: names, and national numbers only while the hub's own setting says so: `setTillNationalNumbers`,
  `PUT /tills/:id/national-numbers`, which asks `device write` and `hr read` and the password again; each answer that carries numbers is logged
  as `till.national_numbers_sent`, a 304 is not), `GET /kitchen` (`KitchenState` from `kitchenState` in `till-events.ts`: sold out, and each
  dish's state for orders open or closed in the last 12 hours) and the events `clock.in`/`clock.out`: `recordTillEvent` hands them to its `clock`
  callback with the same scope (never a second `withCompany`), and the route calls `clockAction` with source `till` (one clock for the till and
  the timesheet); refused while shift planning is off.
  Till fields of a dish: `packages/kitchen/src/till-fields.ts` (`listDepartments`, `saveDepartments`: a department left out is archived, never
  deleted; `tillDishes`; `setTillFields`: two products never share a code, capitals or not; a code a published version carried is never given to
  another product, also after its dish is gone (`publishedCodes` reads the snapshots); a dish keeps the code it was published with; written with a
  plain update on purpose, never `updateRow`, so no undo can move a code). Routes in `till-routes.ts`: `GET /tills/products`, `PUT /tills/products/:id`,
  `PUT /tills/departments` (`menu write`); all of `/tills` is behind the back office door and `APP_ONLY`. Back office page `apps/admin/src/screens/Till.tsx`
  (`#till`: connected tills for `device read|write`; departments, dishes and Publish for `menu write`).
  The contract package also holds the till's side of the routes (`client.ts`: `tillClient(server, fetch)`) and a pretend service (`simulate.ts`:
  `simulateService`), both without imports, so the till repository uses the same ones; `bin/simulate.ts` is the simulator
  (`node packages/till-contract/bin/simulate.ts <server address> [--tables n] [--training] [--state file]`): the only file there that imports `node:` modules.
- `packages/accounting` (`@foodcost/accounting`, ADR 0035), on `@foodcost/db` only: the optional part `apps.accounting` (off until chosen, needs nothing). `books.ts` (set up, accounts, years, drafts, `postEntry`, `reverseEntry`, `trialBalance`, `journalExport`), `entry.ts` (`cleanLines`, `unbalance`), `chart.ts` (starting chart and journals), `vat.ts` (`VAT_RATES` as dated data with doubt). Tables `ledger_*` (migration 0065; posted entries and their lines refused by triggers; numbers gapless per journal and year); NOT in the backup yet (`NOT_BACKED_UP`). Phase 2 (migration 0066): `bills.ts` (`bookBill`, `payBill`, `payables`, `invoicePrefill`, supplier details with a sealed IBAN, `sepaFile`), routes `bill-routes.ts` (`/books/bills`, `/books/payables`, `/books/suppliers/:id`, `/books/payments/sepa` asks the password again, `/books/from-invoice/:id` needs food costing too: `appsOfPath`); the package never imports the importer. Phase 3 (migration 0067): `sales.ts` (customers, `issueSale` with its own gapless number per year, `receiveSale`, `receivables`, `bookTakings` (VAT code by VAT code, one booking per day, entries with source `takings`), `takingsFromTill` reads the `till.sale` events), routes `sales-routes.ts` (`/books/customers`, `/books/sales`, `/books/receivables`, `/books/takings`; `/books/takings/from-till` needs the till too: `appsOfPath`), screens `BookSales.tsx` and `BookPayments.tsx`. Phase 4 (migration 0068): `bank-read.ts` (pure readers of CODA, CAMT.053 and CSV: `readStatement`), `bank.ts` (`importStatement` into `ledger_bank_lines` once per fingerprint, `listBankLines` with suggestions, `bookBankLine` through `payBillEntry`/`receiveSaleEntry` or an account, `ignoreBankLine`, `bankStatus`, `cashBook`, `cashMove`, `countCash` into `ledger_cash_counts`; a booked line is final), routes `bank-routes.ts` (`/books/bank/*` with the raw upload `POST /books/bank/import`, `/books/cash*`), screens `BookBank.tsx`. Phase 5 (migration 0069): `vat-return.ts` (`vatReturn` grids from posted entries, `fileVatReturn` settles 451/411 in one entry and keeps `ledger_vat_returns`, `intervatFile` the Intervat XML; grids not worked out are listed in ADR 0035), routes `vat-routes.ts` (`/books/vat*`), screen `BookVat.tsx`. Routes `apps/server/src/books-routes.ts` (`/books`, switches `books.read|write|close`, back office door, `APP_ONLY`), screen `apps/admin/src/screens/Books.tsx`. A correction is a reversal and a new entry, never an edit.
- `apps/server`: Hono app (`src/app.ts`, testable without a socket) and `src/main.ts` (env, migrations, listen).
  `src/upgrade.ts` is the only place that migrates at start: copy first, then migrate; a copy that can't be written
  stops the start (`UPGRADE_WITHOUT_COPY=1` goes on), and every refusal says what to do.
  Kitchen routes are one file per area (`price-`, `recipe-`, `menu-`, `stock-`, `order-`, `trend-`, `report-`,
  `history-`, `account-routes.ts`); each takes the shared helpers (`Kit` in `route-kit.ts`) that `kitchen-routes.ts`
  builds once. A new group of routes is a new file registered there, not more lines in an existing one.
  `app-routes.ts` closes the routes of an app the business has switched off (403 with `appOff`): a path counts as
  food costing unless `appsOfPath` names it as shared (`SHARED`), shift planning (`SHIFTS`), tasks, stock (`STOCK`), the till (`TILL`) or store screens (`SCREENS`; `SCREEN_MENUS` need food costing and screens both), so a new shift
  route is added there. A paired screen (`screen-routes.ts`) and a till hub (`till-v1-routes.ts`) get the same 403 with `appOff` while their part is off, never a 401, so they stay paired. `people-routes.ts` (people, contracts, positions), `site-routes.ts`,
  `roster-routes.ts` (the planners' roster), `leave-routes.ts` (availability, time off, requests and "seen" for planners;
  notes only with `roster write`), `check-routes.ts` (checks, counters, reminders, Dimona list; letting a shift
  through needs `roster override`), `document-routes.ts` (papers, uploads, student year, national number, bank account (`PUT /people/:id/bank-account`), home address, `GET /people/:id/private-details`: `hr`
  only, sealed, downloads and looks logged, files and numbers in `APP_ONLY`) and `my-routes.ts` (`/my/*`: the signed-in person's own, any role, the person found
  from the login and never from an id in the request) are the shift routes.
  `START_APP` (`kitchen` or `shifts`) and `PRODUCT_NAME` say what the install is; `GET /api/setup` tells the browser (also the version from `apps/server/package.json` and the build from `BUILD_SHA`, set by the image build; `CHANGELOG.md` says what each version changed: add a line with every release). `proxyWatcher` (`client-ip.ts`) logs once when proxy headers arrive and `TRUSTED_PROXIES` is empty.
  ADR 0018: `main.ts` reads settings from the environment first and, for what that leaves open (empty counts as not
  set), from the settings file in the data folder (`settings-file.ts`; `foodcost.env`, mode 600). Without an address
  or sign-in secret it starts `setup-mode.ts` instead: the set-up wizard (`apps/web/src/screens/ServerSetup.tsx`), a
  one-time code from the log, nothing else answered; then the real server starts in the same process.
  `server-routes.ts` is Admin, Server settings: for the owner of the oldest business, password again to change or
  download, only the names in `CHANGEABLE`, secrets never sent, used from the next restart. A `CHANGEABLE` setting
  the environment sets can be changed there too: the file then holds the value and names it in `SET_ON_SCREEN`,
  and `mergeSettings` takes the file's value for those names only (never a secret, the database, a folder or the port; `TRUSTED_PROXIES` is changeable since 2026-12-15: checked like the start checks it, and a range of nearly every address is refused). A new server-wide setting goes into `CHANGEABLE`, `READ_ONLY` or `SECRETS` there.
- `apps/web`: the phone app (React + Vite, hash routes `#home` (the default), `#recipes`, `#prices`, `#menu`, `#stock`, `#account`).
  Home (ADR 0032): `GET /my/home` and `/my/home/planner` (`myHome`, `plannerHome` in `@foodcost/roster`, shift routes, app only) drawn by `HomeBlocks` (`@foodcost/ui/home`: one block per id in `HOME_DEFAULT`, `packages/ui/src/home-blocks.ts`; a new block is an id there, in `HOME_BLOCKS` (`@foodcost/auth`) and a case in `home.tsx`; a person's own order and hidden blocks are the person setting `home.layout`, `GET`/`PUT`/`DELETE /home-layout` in `home-layout-routes.ts`, a `SHARED` path, app only, merged with the standard order by `arrangedOrder`; a layout never shows a block, the routes behind the blocks decide; arranging is `ArrangeHome` (`packages/ui/src/home-arrange/`, lazy, its words in the part `ui-arrange` with their own `locales`, named in `scripts/texts.mjs`): `availableBlocks` lists, `placeBlock` moves and keeps unlisted blocks in place, saved only on Done; a row's grip drags (rows stay put until let go, `dropPlace` says where it lands) and takes Space, arrows and Escape; `GET /kitchen/home`, `kitchenHome` in `@foodcost/stock`, lazy, shared with Shifty's Home); tiles follow permissions, a new one is a new route per app, never a role name.
  The Menu list draws each dish's food cost against its target with `DishCostBar` (`Menu.tsx`; only where `seesCosts`, plain while a part has no cost); Deletes use `DeleteButton` and `offerUndo` (`src/undo.tsx`: two taps, then an Undo bar that calls the history);
  Admin, Changes lists saves (`GET /kitchen/history/saves`, one line per batch). Role helpers in
  `src/api.ts` only hide buttons; the server's `can()` decides. Built `dist/` is served by `apps/server` (`WEB_ROOT`).
- `apps/inventory`: the inventory app (React + Vite, base `/inventory/`, served by `apps/server` from `INVENTORY_ROOT`,
  hidden when the company setting `apps.inventory` is "0"). Offline: `public/sw.js` keeps the files, `src/offline.ts`
  keeps the last answers and queues counts for `POST /stock/counts` (each count names who made it and is sent only under that person's sign-in; an answer that will never change, a 4xx other than 401/408/429, moves the counts to the problems list). The phone app's stock steppers save one tap after another per item and place, and a failed save puts back only its own cell. Barcode reading is `@foodcost/ui/scanner`.
- `apps/admin`: the back office (ADR 0029; React + Vite, base `/admin/`, served from `ADMIN_ROOT`): a sidebar hub for owners, admins and
  managers. Entry is the permission `backoffice enter` (`GET /kitchen/backoffice` answers 403 for the rest); every screen and route still
  asks its own permission, and `hub.ts` (`groupsFor`) lists what a role sees. Moved here from the phone app, as they were: Team, Roles,
  Business options, Backups, Server settings, the security log; Apps is new there. Not moved, linked: People, Positions, Sites (Shifty),
  API tokens, Changes, Password and 2FA (the phone app). It imports no food costing code (`shifts-alone.test.ts`), every screen but the
  overview is `later(...)` (the overview is a status page: `overview-status.ts`, fetched after it is drawn, asks each entry's own route and gives a line per card and what needs a look; a new line is a `tryFor` there), and old `#account/team|roles|backups|security|server` links go to `/admin/#...`. Optional: the company setting `backoffice.twoStep` (`packages/auth/src/backoffice.ts`, off by default; back office, Security, Two-step sign-in) refuses people without two-step sign-in at the door and on the routes `behindTheDoor` names (`apps/server/src/backoffice-routes.ts`: a new route only the back office uses is added there); switching it on needs two-step sign-in oneself. Screens (pair, name, choose what each shows) is there too; clock
  settings are planned (ADR 0029, phase 4); the clock kiosk's offline switch and how to lock the tablet are on the Screens form.
- `apps/screen`: the paired screens (ADR 0029, phase 2; React + Vite, base `/screen/`, served from `SCREEN_ROOT`). A screen has no sign-in: unpaired it
  shows a six-character code (`POST /api/screen/pair`, polled with a secret); an owner/admin types the code in the back office (Screens,
  `POST /kitchen/screens`, `screens-routes.ts`, `device read|write`, managers too) which makes a device (`packages/auth/src/devices.ts`:
  `startPairing`, `claimPairing`, `collectPairing`; `device_pairings` holds the token for at most 15 minutes until the screen collects it) and
  the token reaches the screen only as an HttpOnly cookie (`fc_screen`, path `/api/screen`), never in a body. `devices.mode` and `config`
  (JSON, `cleanConfig`) say what it shows: kitchen display = kind `kds` mode `kitchen`, the others kind `other`; the kind check was not widened.
  Routes in `apps/server/src/screen-routes.ts` (`GET /config`, `/kitchen`, `/display`, `/today`; each answers only its mode) are cookie-only and
  named in `SHARED`; the kitchen answer never has prices, costs or totals (ADR 0013, tested). The app imports no food costing code.
  The menu mode (`GET /screen/menu`, `screen-menu-routes.ts`, added to `screenRoutes` through `extras` because it needs `@foodcost/kitchen`) answers
  `menuForDisplay` (`packages/kitchen/src/display.ts`): customer fields only, a test lists the JSON keys; an `ETag` makes the screen's 30-second ask cheap.
  Order History (`packages/stock/src/order-history.ts`, `GET /kitchen/orders/history`, `POST /kitchen/orders/:id/sent-back`, and `/screen/orders` for a kitchen
  screen via `screen-orders-routes.ts`): the sold entries of today, newest first, with no price; `sendBack` books a `stock.wasted` event of the dish with the reason
  "Sent back by a guest" and `sentBackOf` naming the sold entry. Switches `order read|sendback` (owner, admin, manager and kitchen staff; the ready-made role `front_of_house` has them with
  menu, recipes and stock to read and clock-in, and no prices; other roles can get them through the preset `handle_orders`). Real till orders will join the same list.
  How a dish is served (migration 0062): `menu_items.serving_instructions` and `serving_photos` (a JSON list of `images` ids, kept by `sweepImages` and mapped at a restore like a recipe's `photos`), for the people who plate it: set with the dish (`servingInstructions`, `servingPhotos` on `saveMenuItem`; left out = unchanged), shown on the dish's page, never part of `menuForDisplay`. On a kitchen display a ticket line only says `served` (true or false); the words and picture ids come from `servingOfLine` (`kitchen-orders.ts`) through `GET /screen/tickets/:id/lines/:lineId/served` and `.../served-picture/:imageId` after a tap on the dish (John's rule: never on the order by default). On the recipe and dish pages the lines are inside `IngredientFold` (`apps/web/src/screens/Labels.tsx`, closed to start; `gaps` per line from `lineGaps` in `packages/kitchen/src/labels.ts`, marks drawn by `GapIcons`).
  Menu items carry `customer_description`, `hidden_from_display`, `sold_out` (`setSoldOut` is one undoable tap, `PUT /menu/:id/sold-out`, `menu write`).
  Place rules for own phones (ADR 0029, phase 4): `packages/shifts/src/place.ts` (pure: `cleanRules`, `evaluate`, address ranges, circle, `tagToken`; the rotating code (`codeFor`, 30 seconds, the QR code a phone scans) is back on 2026-12-15 for a clock kiosk only: its config `clockEntry` is `qr` (the default; the kiosk shows the PIN pad while it has no connection), `both` (QR with a button to the PIN pad) or `pin`; `GET /screen/place-code` answers only a clock kiosk not set to `pin`, `placeKeysBySite` only has keys for such kiosks, and no other screen mode ever draws one, John's rule), `sites.clock_rules` (null = anywhere), `apps/server/src/place-routes.ts`
  (`/clock/rules`, `/clock/my-address`, new tag; `clock correct`, APP_ONLY; the check is the `placeCheck` of `clockAction`, only at clock in; a site without rules that the person picked themselves, while another site has rules, is recorded as from outside, never refused; records `place` and never coordinates or addresses; the tag key is the company setting `clock.nfcKey:<site>`). Shifty: `here.ts` (`#tag/<site>.<token>`), `ClockCard`; back office: Clock rules.
  Pictures (ADR 0029, phase 5): screen mode `pictures`; `packages/media` (`@foodcost/media`, on `@foodcost/db` only: `sniffPicture`, limits, `drawPdf` on a guarded thread, the second and last file importing `unpdf` is `pdf-pages.ts`; `slides.ts`: `prepareUpload` before the transaction, `addSlides`, `updateSlide`, `moveSlide`, `removeSlide`, `activeSlides`) and table `display_slides` (in the backup with its screen; pictures are rows of `images`, which `sweepImages` keeps while a slide uses them). Back office routes `apps/server/src/slide-routes.ts` (`/screens/:id/slides`, `device write`, upload needs Content-Length, 20 MB), the screen reads `GET /screen/slides` and `/screen/slides/:id/picture`.
  Built menus (ADR 0029, phase 6): tables `menus` and `menu_schedules` (in the backup; ids inside their JSON are rewritten on restore), all in `packages/media`: `look.ts` (`cleanLook`: style, theme, brand colour refused under 4.5 to 1, fonts only from the list), `fonts.ts` (`FONTS`, 38 OFL families by mood; a new family is a line there and a pinned `@fontsource` package in `apps/screen/package.json`), `schedule.ts` (`pickMenu` on the site's wall clock; `fallbackMenu`: with nothing scheduled, the schedule's own `outside.menuId`, else its own picture (`outside.kind` `picture`, `fallbackPicture`; uploaded with `PUT /menu-schedules/:id/picture`, `setSchedulePicture` in `menus.ts`, a row of `images` named in the `outside` JSON, never taken from a save's body, deleted when the choice changes, served to a screen by `GET /screen/menu-picture/:imageId`), else the one such menu among all schedules, else the notice), `menus.ts` (save, remove unless a screen or schedule names it, the logo in `images` under the setting `menus.logo`). `scripts/copy-fonts.mjs` runs before the screen app's build and fills `apps/screen/public/fonts` (ignored by git). Back office routes `apps/server/src/menu-build-routes.ts` (`/menus`, `/menu-schedules`, `/menu-logo`, previews; `device read|write`, APP_ONLY); `apps/server/src/built-menu.ts` (`builtAnswer`) is the one answer for `GET /screen/menu` (when the screen's config has `menuId` or `scheduleId`) and for the preview, drawn by `BuiltMenuView` (`@foodcost/ui/menu-display`) in both places. Back office: Menus on screens, schedules (no page lists the fonts: each font folder still serves its `LICENSE.txt`). Added fonts (ADR 0029, amendment of 2026-12-15): `packages/media/src/added-fonts.ts` (`fetchFont` before the transaction with a getter the route hands in, `addFont`, `removeFont`, `fontsFor`, `addedFontFile`; tables `menu_fonts` and `menu_font_files`, NOT_BACKED_UP): a Google font under the OFL fetched once by name from the Fontsource packages on `cdn.jsdelivr.net` (`FONT_SOURCE_BASE` in tests) and served by this server; `cleanLook`/`cleanLayout` only check that a font id is spelled like one (`fontShaped`), `saveMenu` asks whether the business has it (`refuseUnknownFonts`), `builtAnswer` drops a font that is gone and lists the business's own in `ownFonts`; pages load those from `/api/screen/fonts/` or `/api/kitchen/menus/fonts/` (`ownFontsBase`), built-in ones from `/screen/fonts/`.
  Picture menus (ADR 0029, amendment "picture menus"): a menu of `kind` `picture` is the owner's artwork with live boxes on it (migration 0046 on `menus`). `packages/media`: `boxes.ts` (`cleanLayout`, `readLayout`; places and text sizes are fractions of the picture, never pixels; a new box kind is a value of `BOX_KINDS` and a case in `boxText`), `size.ts` (`pictureSize` from the bytes), `menus.ts` (`prepareMenuPicture` before the transaction, `setMenuPicture`, `menuPicture`). Routes in `menu-build-routes.ts` (`PUT`/`GET /menus/:id/picture`, `GET /menus/:id/dishes`; boxes are saved with the menu as `layout`); a screen gets kind `picture` from `builtAnswer` with only the dishes its boxes name, and the artwork from `GET /screen/menu-picture/:imageId`. `PictureMenuView` (`@foodcost/ui/picture-menu`) draws it on the TV and in the editor (`apps/admin/src/screens/PictureMenu.tsx`, sums in `picture-boxes.ts`); it is not a design tool and gets no layers, shapes or file imports (D13). Part 2: the layout's `price` (`symbol`/`plain`/`short`, written by `priceText`), and in the editor `columnBelow`, `pixelAt`, `hardToRead` (contrast under 3 to 1 warns, never refuses; colours read once by `picture-pixels.ts`), `gone` on `GET /menus` (`goneBoxes`), and `DesignerBrief.tsx`. Part 3: box kinds `description`, `allergens` (never "free of") and `note` (own `text`, no dish: every "dish is gone" check skips it); `menus.layout_before` (migration 0047, `putBackLayout`, `POST /menus/:id/layout-back`: one step, the two swap); `layout-file.ts` (`layoutFile`, `readLayoutFile`: by id then name, never saves; `GET`/`POST /menus/:id/layout-file`); a menu screen's `quarterTurn` (`none`/`right`/`left`: the screen app wraps the menu in `.sc-turn`, and `.mb-turned` and `@media (orientation: portrait)` in `menu-display.css` size a built menu for a standing screen) and `menuIds` + `turnSeconds` (`cleanConfig`): the screen asks `GET /screen/menu?n=<place>` and the answer carries `turn`. Prices per kind of sale: a price box may name its own `channel` (null = the menu's, which the editor can change), box kind `channel` is a column header (word or `icon`; names no dish, `noDish`), `ChannelIcon`/`channelWords` (`packages/ui/src/channel-icon.tsx`) draw it for both kinds of menu; in the editor the kinds ticked above the add buttons (kept only while the editor is open) make "Add a price" add a box per kind, guide lines (`Guides` in `picture-boxes.ts`, kept in `localStorage` per menu, never saved or sent) pull a dragged box like the lines of other boxes do, and `FileDrop` is the file field that also takes a dropped file; a built menu's look has `priceColumns` and `priceHeaders`, and either answer carries `prices` per dish only for the kinds asked for.
  Tasks on the kitchen display (ADR 0029, amendment): a kitchen screen's config has `shows` (`orders`/`tasks`/`both`, both = one page at a time with a switch) and `flash`, `sound`, `volume` (what a new order does while the tasks are open; `apps/screen/src/modes/alarm.ts` makes the sound, no file). `apps/server/src/screen-task-routes.ts` (`GET /screen/tasks`, `/tasks/:id`, `PUT .../steps/:stepId`, `POST .../complete`, `GET /screen/task-media/:id`; shift code only, registered by `screenRoutes`): today's tasks of the screen's site up to the level in its config `taskLevel` (`staff`/`cook`/`chef`/`manager`, `taskLevelOf`, `cook` to start so recipe tasks show; kitchen and prep displays), every id looked up in that list; a tick or a finish is the screen's (`Viewer.ticksAll`, the `task.completed` event carries the device id, no user). `showsOf` closes the task routes on an orders-only screen and the order routes on a tasks-only one. The tasks page (`Tasks.tsx`) is fetched on first use.
  The recipe in a task (same ADR, next amendment): `prepCard` and `recipeTree` (`packages/kitchen/src/prep-card.ts`: amounts for the batch, steps, allergens, a picture; never a cost, a test lists the keys) and `batchOfAssignment` (`packages/stock/src/production.ts`: the servings of the plan a given task belongs to); `apps/server/src/screen-recipe-routes.ts` (`GET /screen/tasks/:id/recipe[?recipe=&servings=]`, `/tasks/:id/recipe-image/:imageId`, added through `extras`): only the task's own recipe and the recipes inside it, and `{ recipe: null }` where food costing is off. Drawn by `TaskRecipe.tsx`. Prep display (same ADR, amendment "the prep display"): mode `prep` shares those routes (`KITCHEN_SCREENS`; `need` takes a list); `config.ordersUntil` is written only by `setPrepOrders` (`POST /screen/prep/orders` in `screen-prep-routes.ts`, `POST /kitchen/screens/:id/orders`), ends at `endOfDay` (the site's next business day start) and `showsOf(d, at)` is the one place that says whether a screen may read orders or tasks now; the page is `apps/screen/src/modes/Prep.tsx`. Kitchen stations (same ADR, amendment "kitchen stations"): `packages/kitchen/src/stations.ts` (`stations` per site; `menu_item_stations` = the station of a dish at a site, migration 0053; `setCategoryStation` is the shortcut), routes `station-routes.ts` (`/stations`, `device read|write`), back office `Stations.tsx`; a kitchen display's `config.stations` and a helping prep display's `config.ordersStation` are read by `stationsShown` (`@foodcost/auth`), and `GET /screen/orders` filters by them: a dish without a station, and everything when none of the screen's stations is left, is shown on every display. Orders, courses and the timer (same ADR, amendment of that name): `packages/kitchen/src/courses.ts` (`menu_items.course` = an id from the company setting `menu.courses`, `plate_minutes`; set through `PUT /stations/dish|category|courses`), `packages/stock/src/kitchen-orders.ts` (`kitchen_orders`, `kitchen_order_lines`, migration 0055, NOT_BACKED_UP: `bookOrder` moves no stock; `acceptOrder` stamps a display's own lines once; `finishLines` books "sold" through `recordUsage` with the line id as event id), `kitchen-order-routes.ts` (`/orders/menu`, `/orders/open`, `POST /orders`; switch `order book`, never a price), `GET /screen/tickets` and `POST /screen/tickets/:id/accept|done` in `screen-orders-routes.ts`; phone screen `BookOrder.tsx` (`#stock/orders/new`), display page `apps/screen/src/modes/Orders.tsx` (lazy: open orders, History behind a button). On a card: the same-course line for other stations and its timer bar (`othersOf` in `timer.ts`, pure; a `<progress>`, never an inline style; settings `othersLine` and `timerNumbers` in a kitchen display's config), and Correct (`correctOrder`, `POST /screen/tickets/:id/correct`: own dishes that are not done only; quantity, add-ons, undo accept). Correct, wait and out of stock (same ADR, amendment of that name, migration 0057): add-ons of a dish are `menu_items.addons` (JSON `{ id, name, ingredientId, qty, unit }`, `packages/kitchen/src/addons.ts`, set by `PUT /stations/dish`), a line keeps a copy of those chosen, and `finishLines` passes them as `extras` to `recordUsage` (same `sale.recorded` event; screens get id and name only); `addWait` and `markOut` (`POST /screen/tickets/:id/wait|out`; out also calls `setSoldOut`) write a row of `kitchen_order_notices` (NOT_BACKED_UP) through `tell`; `orderNotices` gives the booker theirs at once (wait, `changed`, `removed`: what the kitchen changes for that order's guests, written by `correctOrder` and `addWait`) and the others who book orders after `orders.noticeMinutes`; `out` and `back` have no `for_user` and go to everyone at once (`everyone`) (`PUT /stations/notice`), `GET /orders/notices`, `POST /orders/notices/:id/seen` (`order book`); the phone app polls them in `KitchenNotices.tsx` (lazy, above every screen).
  Clock kiosk (ADR 0029, phase 3; mode `clock`, config `offline`): `screen-clock-routes.ts` (`GET /screen/clock/people`, `POST /clock/punch`, `/clock/change-pin`, `/clock/sync`; imports shift code only, registered by `screenRoutes`)
  is an allow list; names are today's told shifts at its site plus whoever is clocked in there; a punch is `source: "kiosk"` with the device id. Own PIN: `/my/pin` (APP_ONLY); managers (`clock correct`): `/clock/pins` (list, clear, one-time).
  Offline (`apps/screen/src/modes/clock/offline.ts`, https only): non-extractable AES key in IndexedDB encrypts the saved list and queue; the PIN is checked by hashing what PBKDF2 derives against the check value, and each queued punch is
  signed with that key; the server checks the signature again on `/clock/sync` (max 200, nothing older than 72 h, nothing in the future). The tablet wipes itself when the server says it is not paired. `public/sw.js` loads the page without a connection.
- `apps/shifts`: the shift planning app (React + Vite, base `/shifts/`, served from `SHIFTS_ROOT`; ADR 0017): the
  roster (`screens/Roster.tsx` by day and week, `RosterOverview.tsx` by month and quarter, `Shift.tsx`, `Needs.tsx`,
  `Asks.tsx` for the planners' answers, `Checks.tsx`, `Dimona.tsx`, `Papers.tsx`), My shifts for everyone (`Mine.tsx`, `Times.tsx`), people with their
  contracts, positions, sites. `src/roster.ts` and `src/mine.ts` hold what the screens share. Only Home and the roster
  are in the first script; every other screen, the shift form included, is `later(...)` in `App.tsx`. No sign-in of its
  own: the last tab is `/#account` in the phone app, which shows only that and a way here when food costing is off.
- `apps/preview`: theme preview page with sample data.
- `Dockerfile` keeps the workspace layout (pnpm symlinks to package `src/`), because Node won't strip types under
  `node_modules`. A new workspace package needs its `package.json` and `src` copied there (a front end: its `package.json` and `dist`). CI publishes
  `ghcr.io/jtmwi/foodcost:main|next|sha-*` on push, and moves `:latest` on a push to `main`.

## Rules
- Company data only through `withCompany(db, companyId, fn)` and its helpers. A new company table needs a
  `company_id` column and, on PostgreSQL, `enableCompanyIsolation` in its migration (ADR 0001). Tables without
  company_id must be listed in `SHARED_TABLES` with a reason. Tests enforce both.
- Permissions only through `can(role, resource, action)` (`packages/auth/src/roles.ts`, built-in roles; list-aware) or, in routes,
  `allowed(c, ...)` (`Access`, which also knows roles a business saved). Never `role === "..."`, and never a role name in a
  screen: front-end helpers ask `mayDo` (`@foodcost/ui`, filled from `/api/me`'s `permissions`). `test/permissions-matrix.test.ts` and
  `apps/server/test/route-roles.test.ts` record who may do what and reach which route; a change there is a change of rights. The role `kitchen_help` is `cook`
  under another name (one definition, `kitchenStaff`): a rule for cooks is a rule for both, so screens ask a helper
  such as `seesCosts(role)`, never `role === "cook"`. Cooks never receive
  prices or costs; HR data (contracts) needs the `hr` permission, so a manager's list of people carries none.
- Shift planning must run without food costing (ADR 0017): `apps/shifts`, `packages/staff`, a later `packages/shifts`
  or `packages/tasks` and the shift routes never import `@foodcost/kitchen`, `costing`, `stock`, `importer` or `till`
  (`apps/server/test/shifts-alone.test.ts`). What both sides need goes into `@foodcost/db`, `auth` or `ui`. A screen
  never writes "Foodcost": the name is `productName()` (`@foodcost/ui`).
- Foodcost holds no fiscal code or fiscal tables and never talks to an FDM: signing, VAT receipts and payments
  belong to a till (ADR 0010, 0011). Each site is fiscal one way (`sites.fiscal_mode`); sales from another till arrive
  through a `TillAdapter`, sales from our own through `recordTillEvent` (the till contract), and both are management figures, checked against the till's Z report.
- Never copy code between this repository (GPL-3.0) and the till's (closed). Shared code goes into an MIT package first.
- A published `menu_versions` row is never edited or deleted. A menu item's `product_code` is never given to another
  product. National numbers leave foodcost only to an enrolled till hub at an `own_till` site for which someone who may read them switched that on (ADR 0011).
- Kitchen screens, kitchen printers and the inventory app never receive prices, totals or payment actions (ADR 0013).
- Staff may use their own phones for every foodcost app; only our registered till needs company handhelds, and
  that rule lives in the till.
- Units: the database refuses a unit it does not know (migration 0052: a CHECK per unit column on PostgreSQL, triggers on SQLite; `UNIT_NAMES` and `UNIT_COLUMNS` in `packages/db/src/units.ts`). A new unit in `UNITS` needs a new migration that makes the rules again, and a new unit column a line in `UNIT_COLUMNS` plus its rule (`packages/kitchen/test/unit-rules.test.ts` keeps the two lists in step).
- Money is integer cents; timestamps are epoch ms (bigint); dates are ISO strings; flags are 0/1.
- A screen that edits a record loads it first with `useRecord`/`RecordGate` (`@foodcost/ui`), so no form is live before its data is there; a stock movement sent from a screen takes its `eventId` from `useAttemptId`, so a try again is recorded once.
- Edits users may want to undo go through `createRow`/`updateRow`/`deleteRow` (ADR 0005), not raw writes.
  Saving something with many child rows writes only the rows that changed (`matchLines` in `recipes.ts`), never
  "delete all, make again". The history is listed by save (`listBatches`, paged with `before`) and trimmed after
  the months each business chose (`pruneOldChanges`; `HISTORY_KEEP_MONTHS` for one that has not), except the tables in
  `HISTORY_KEPT_FOREVER`: price history is read from them.
- `events` is append-only (triggers refuse UPDATE/DELETE). Corrections are new events.
- National numbers, IBANs and addresses are stored only sealed (`sealerFromKey`), with context
  `"<table>.<column>:<row id>"`.
- Sign-in locks for 15 minutes after 10 wrong passwords in 15 minutes for one account from one address, and for
  everyone after 50 from all addresses together (`packages/auth/src/security.ts`), on top of the per-address limit:
  whoever guesses locks their own address, not the account's owner. Security-relevant actions are written with `logSecurity` (never a password, code or
  token; kept 180 days). Restoring, downloading or deleting backups needs the password typed again
  (`apps/server/src/session.ts`, 10 minutes per session); add new destructive actions there too.
- Only an owner creates a business, or the person who starts an install that has none yet (`mayCreateCompany` in `packages/auth/src/auth.ts`, ADR 0003; `/api/me` sends `mayCreateCompany` to someone in no business, and the phone app shows them `NoBusiness.tsx` instead of the set-up form). The sign-in library's
  organization routes are closed unless listed in `ALLOWED_ORGANIZATION_ROUTES` (`app.ts`); team changes go through `team-routes.ts`.
  Sending a backup out (new place, copy to it, new passphrase) needs the password again, and a saved password, key or token never
  follows a changed address.
- `/api/v1` serves the same `kitchenRoutes` with a personal API token (ADR 0008): the token owner's current role,
  `read` tokens GET only. Routes that must stay in the app go into `APP_ONLY` (`apps/server/src/api-v1.ts`).
- Upload routes need Content-Length (411 otherwise), so limits and guards run before the body is read.
- Every kitchen route that reads a JSON body has its shape in `apps/server/src/schemas.ts` (Zod, by method and path);
  `body()` checks it first, so a body of the wrong shape is a 400, never a 500. Shapes check kinds (text, number,
  list), the packages check values and keep their own messages. `test/bodies.test.ts` sends wrong values for every
  named field and fails for a route without a shape: name each field the code reads.
- Sign-in throttling keys on the connection's address (`apps/server/src/client-ip.ts`, `TRUSTED_PROXIES`), never on a
  header the client writes. Every account after the first signs up with `X-Invitation-Id`.
- Anything unpacked from an upload (zip, PDF streams, backups) has a total size limit, not only a per-entry one.
- Outbound requests go through `safeGet`, backup `remote.ts` or push `httpsPost`; each checks every resolved address with `isPrivateIp` (`packages/db/src/net.ts`).
- No inline scripts or styles: the CSP is `'self'` only (`apps/server/src/app.ts`).
- The apps must work on plain http at a network address (not a secure context): ids in the browser come from
  `newId()` (`packages/ui/src/ids.ts`), never `crypto.randomUUID` (ESLint refuses it). Copying is `copyText` (`packages/ui/src/copy.ts`), never
  `navigator.clipboard` directly: it falls back to the old copy command and says when nothing worked. What browsers only give on
  https (camera, service worker) checks `secureConnection()` and says so. `e2e/plain-http.spec.ts` runs on such an address.
- Use `.ts` extensions in relative imports in server-side packages (Node runs them with type stripping); only
  erasable TypeScript syntax (no enums, namespaces or constructor parameter properties).
- Exact dependency versions (`.npmrc` save-exact); commit `pnpm-lock.yaml`.
- A choice a business can make for itself is an option in the app (`company_settings`), not a line in `.env`:
  `packages/kitchen/src/options.ts` (months of history, time zone, and the business's VAT number in
  `companies.vat_number`, checked by `cleanVatNumber`; `GET`/`PUT /options`, kept out of `/api/v1`) and
  `getBackupKeep` in `packages/backup/src/settings.ts`. `.env` is for what the server needs before it can start, for
  secrets, and for what holds for every business at once (sign-in rules, backup time, proxies). An older `.env`
  setting that became an option stays as the value for a business that has not chosen (README, "Older settings").

## Reserved, not in use yet
Built ahead of the features that need them, and parked on 2026-12-10 after a code review: they stay as they are and
get no new code, columns or screens until that feature is actually being built. Starting one is a decision to take
with John first, not a side effect of other work.
- `packages/staff/src/dimona-mode.ts` (who files Dimona, ADR 0004: `getDimonaSchedule`, `setDimonaMode`, `modeOn`,
  `DimonaModePeriod`) and `packages/till` (the `TillAdapter` contract, ADR 0006): nothing uses them.
- The till ADRs (0006, 0010, 0011, 0013) still describe where this is going; they are plans, not work in progress.
`apps/server/test/reserved.test.ts` fails when a feature starts using one of these: take it off this list and that
test's list in the same change.

## Checks
- `pnpm check` (type check, tests, ESLint, Prettier), `pnpm build`. CI runs them on Node 24 with a PostgreSQL service.
  `pnpm format` rewrites files to the Prettier style (line width 140); `pnpm lint` runs ESLint (`eslint.config.mjs`).
  A lint rule is switched off only with a comment that says why. `.git-blame-ignore-revs` lists formatting-only commits.
- pnpm 12 and TypeScript 7: the compiler (`tsc`, the type check) is TypeScript 7, installed as `typescript-7`; the name
  `typescript` is the TypeScript 6 API (`@typescript/typescript6`), which typescript-eslint needs until it supports 7.
  pnpm 12 keeps its own version in `pnpm-lock.yaml` (a `packageManager` change needs `pnpm install` and the lockfile
  committed), refuses packages published less than a day ago, and reads build-script choices from `allowBuilds` in
  `pnpm-workspace.yaml`.
- Dependency updates come from Renovate (`renovate.json`): weekly, grouped, into `next`, a week after release.
- Tests run with a 20 s limit per test (`--testTimeout` in each package's script) and at most four packages at once
  (`--concurrency=4` in the root `test` and `check` scripts): with all of them at once, the ones that hash passwords,
  encrypt, unpack or read PDFs timed out now and then on CI. Each front end's `test/setup.ts` waits up to 5 s for a
  screen to show what it loads.
- `pnpm budget` after `pnpm build`: fails when the first script of either app is over its size in
  `scripts/bundle-budget.mjs` (gzipped). Screens people open rarely are `later(...)` in `apps/web/src/App.tsx`, fetched on
  first use; `apps/server/src/static.ts` sends text files packed (brotli or gzip) and never packs an API answer.
- Screen tests (`apps/web/test`, `apps/inventory/test`, `apps/shifts/test`; Vitest with jsdom and Testing Library, part of `pnpm check`):
  a screen is drawn and used through its labels and buttons, the server is `fakeServer` (`test/server.ts`: answers per
  "METHOD /path", keeps what was sent). They check what a screen sends and shows, with amounts worked out by hand; a
  screen that works out or checks something before sending (recipe editor, invoice import, counting, the offline queue)
  gets one. Find things by what people read, never by class name where a label exists.
- `pnpm e2e` after `pnpm build`: Playwright, one server and empty database per spec file (`smoke` on 3100, `basics`
  on 3101, a serial walk-through at phone size; `plain-http` on 3102, opened as `http://foodcost.test:3102`; `inventory`
  on 3103, the inventory app with a count made without signal; `shifts` on 3104, a server started with `START_APP=shifts`; `setup` on 3105, a server with nothing set, through the wizard). A new screen of the basics gets a step in `e2e/basics.spec.ts`.
  `PLAYWRIGHT_CHROMIUM` points at an installed Chromium when the downloaded one is missing.
- Database tests also run on PostgreSQL when `FOODCOST_TEST_PG_URL` is set to a superuser URL (they create a
  throwaway database and a normal role, so row-level security is really applied).
- UI copy: plain, specific, no jargon; say what happened and what to do next.
- At a desk (D5): `Screen` takes `desk` (the phone app: `entersBackOffice`, Shifty: `worksAtDesk`, both the permission `backoffice enter`); from 1100 px `.fc-screen--desk` in `packages/ui/src/styles.css` drops the phone-wide column, stands `BottomNav` at the left and keeps forms and fields at 720 px. It is CSS only: a screen that needs more of the width adds its own rule under `.fc-screen--desk`. The back office has the same widths in `apps/admin/src/styles.css`.
- One filled button per screen (or per form: its submit): the screen's main action, in `ScreenHeader`'s `tools` on a list screen; everything else is `variant="secondary"`, small choices are `.fc-chip`, and Delete or Archive comes last. A confirm step of a two-tap may be filled while it shows.
- The last tab (`#account`) is called "Admin" for owners and admins and "You" for everyone else (`runsBusiness` in
  `apps/web/src/api.ts`). The business is run in the back office at `/admin/`: a text only owners, admins and managers read says "in the back
  office, Team"; one that anyone may read names the screen without the tab ("under Password, on the last tab of the app").
- Words on a screen are never written in the screen (ADR 0015): they are in `src/locales/en/<screen>.json` (shared
  components: `packages/ui/src/locales/en.json`) and read with `t("screen.name", { values })`, where
  `const t = textsOf("<app>", en)` (`@foodcost/ui`; only `packages/ui/src/i18n.ts` imports i18next). One and many are
  `name_one` / `name_other` with `count`; write whole sentences, not pieces to join (a case that adds words is a text of its
  own, `pnpm texts` refuses a text that starts with a comma or a space). Call `t` when the screen is drawn,
  not when the file loads (a list of labels is a function). ESLint refuses words in JSX and text props; `pnpm texts`
  (in `pnpm check`) fails for a text nobody uses. Another language is a folder next to `en`; server messages are
  still English only.
