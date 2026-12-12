# 0022 Tasks: an add-on of shift planning

Date: 2026-12-12 · Status: accepted

## Context
John asked for tasks in Shifty: standard tasks with steps that are ticked, given to people or shifts, seen by
level, completed with a log. A separate plan (doc "Tasks module") has four stages; this ADR is stage 1. His answers:
tasks are an optional add-on an owner or admin switches on, like the other apps; there is a Chef role; clock-out asks
for confirmation of an open task (Phase 4, clock-in, not built yet).

## Decision
- **An add-on.** Company setting `apps.tasks`, true only while `apps.shifts` is. Off: no Tasks tab, no shift-form field,
  and the routes `/tasks/*` and `/my/tasks` answer 403 with `appOff: "tasks"` (`appOfPath`). The switch is under
  Admin, Apps and needs an owner or admin.
- **A package on `@foodcost/db` and `@foodcost/roster` only** (`packages/tasks`, `@foodcost/tasks`), so it runs without
  food costing (ADR 0017); `shifts-alone.test.ts` checks it. Recipes enter in stage 2 as a plain id and minutes.
- **Tables:** `tasks` (the library; archived when it was given out, deleted otherwise), `task_steps`, `task_media`
  (pictures up to 5 MB and videos up to 20 MB, ten per task, type from the bytes, not in the change history and not
  in the backup file: the nightly copy of the whole database holds them) and `task_assignments` (a task on a day for a
  site, optionally a shift, a person and a start; the ticked steps; `completed_at`; `clock_out_confirmed_at`).
- **Levels.** staff, cook, chef, manager, owner. Roles map to a level (`taskLevel`): `kitchen_help` staff, `cook` cook,
  new role `chef`, `manager`, and `owner`, `admin` and `viewer` owner. A person sees tasks of their level and
  below, plus any given to them; a planner can give a task only at or below their own level. "Hide lower tasks"
  is kept on the device.
- **The Chef role** is a cook (`kitchenStaff`) in permissions: no prices or costs.
- **Shift-linked tasks follow the publish rule:** staff see them only once the shift is published, read from `told`.
- **Completing.** Every step is ticked, then Complete opens. Completion writes a `task.completed` event with site,
  business date and the steps; a second press changes nothing.

## Stage 2: tasks from recipes
- A recipe's steps carry `handsOnMin` (work by a person) and `restMin` (the wait that follows: proving, chilling,
  baking); both are optional whole minutes in the step's JSON, set in the recipe editor.
- `tasks.recipe_id` (migration 0024) is the plain id of the recipe a task was made from, with no foreign key: shift
  planning runs without food costing and a recipe can go. `@foodcost/tasks` knows only that id and the minutes.
- `apps/server/src/task-recipe-routes.ts` is the one place that reads a recipe: `GET /tasks/recipes` and `POST
  /tasks/library/from-recipe`, for `task write` plus `recipe read`, and only where food costing is on. The task takes
  the recipe's name and step texts; its minutes are the hands-on minutes plus 10 %, rounded up. Waiting is not counted.
  Making it again for the same recipe updates the task, keeping the steps' ids (and ticks) by place.

## Stage 3: a recipe over time
- A recipe falls into parts (`apps/server/src/recipe-parts.ts`, pure): a part ends at every step that rests, and
  after any step the person splits after when the recipe says nothing about resting (a note can say what happens in
  between). Each part is a task covering steps `recipe_from_step`..`recipe_to_step` (migration 0025); the part tasks
  are reused when the same recipe is planned again, so the library does not fill up.
- `planStarts` (`packages/tasks/src/plan.ts`, pure): a part starts when the one before is done and its rest is over;
  a start past midnight is the next day. A part with no known hands-on minutes takes no time in the plan.
- `GET`/`POST /tasks/recipes/:id/plan`: the preview with the starts, and the save that gives each part to its person
  with a note. Screen: `RecipePlan.tsx`, from the task library when a recipe is chosen.

## Stage 4: waiting times on import
- `packages/importer/src/times.ts` (pure, hand-worked tests): schema.org and Mealie durations (`prepTime`, `cookTime`,
  `totalTime`), and the waiting a step's words ask for (rest, rise, chill, marinate, bake; "overnight" = 12 h, the
  shorter end of a range). What the total leaves after preparing and cooking is shown as waiting time.
- All of it is a guess shown on the import screen under "Times of the steps", with the words it came from; the person
  corrects or clears it. Only the minutes sent back are saved on the recipe's steps (`stepTimes` in the commit).
  Nothing is read silently into a recipe.

## Not decided here
The clock-out question (Phase 4).
