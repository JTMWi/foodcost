# 0051: Food safety records, starting with temperature checks

Status: accepted (1 Jan 2027, phase 1; John chose the order, the simplified default and Stock as its home)

## Context

A food business in Belgium keeps records for the FAVV (AFSCA). The FAVV's own briefing "De weg naar een feilloze controle" (2026) asks for daily checks of fridges and freezers, a traceability register of incoming goods and a record of deviations and what was done. Under the simplified rules only the deviations of the checks have to be written down. The plan (the thread "Plan FAVV food safety forms") has four phases: temperature checks, receiving with batch and best-before date, irregularities and the notification file, checklists and the inspection file. Sources that the FAVV site blocks from automated readers (the G-044 handbook, the restaurant inspection fiche) were not read; the words of the screens never claim that a business is in order.

## Decision

- An optional part `apps.foodsafety`, an add-on of Stock (`APP_NEEDS`: stock), on until switched off (John: "optional addition to Stock, not food costing"). Off closes `/food-safety` (`appsOfPath`) and hides the screens; data stays. A business can switch the whole part off.
- A package `@foodcost/foodsafety` on `@foodcost/db` only. Tables `temp_points`, `temp_readings`, `temp_issues` (migration 0122), plain statements and no change history: a reading is never undone, it may be corrected, and the first figure stays beside it with who corrected it and when (John: editing is allowed). An issue keeps its own figure and time, so readings can be removed after the retention time.
- Two ways to keep records, the company setting `foodsafety.mode`: `simple` (the start: what is wrong is what matters; readings are still stored so the daily round clears itself, and kept 6 months) and `full` (every reading, kept 24 months). `foodsafety.keepMonths` overrides the time. The starting limits of a kind (fridge 7 °C, freezer -18 °C, hot food 60 °C) are those of the FAVV's briefing and the business can change them.
- Every reading has a `source` (`typed` or `sensor`) and an optional `device_id`, so a thermometer of any make can be added later (a sensor door with a token made for the device, and small adapters per make). Nothing of that is built in phase 1; the table is ready for it.
- Switches `foodsafety read|write|setup`: owners, admins and managers all three; cooks, kitchen help, chefs and front of house read and write; viewers read. Presets `check_temperatures` and `set_up_food_safety`.
- Until the restore of food safety records is built, the three tables are `NOT_BACKED_UP` with that reason; the server's own nightly copy of the database holds them.

## Not built yet

Phase 1 part 2 (the screens) is built; still not built: the restore and the backup part. The Home block `temperatures` is built (counts only, `temperaturesHome`). Built since: the push for an open issue (kind `foodsafety`, `queueFoodSafetyPushes` in `kitchen-pushes.ts`, to `noticePeople(...).foodSafety` = `foodsafety write`, counts only) and the job `food-safety-service.ts` that calls `pruneReadings` every six hours. Later phases 2 to 4 and the sensors.
