import type { Hono } from "hono";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { getImage, prepCard, recipeTree } from "@foodcost/kitchen";
import { batchOfAssignment } from "@foodcost/stock";
import { getTask } from "@foodcost/tasks";
import type { ScreenKit, Vars } from "./screen-routes.ts";
import { KITCHEN_SCREENS, showsOf, taskOnScreen } from "./screen-task-routes.ts";

/**
 * The recipe inside a task on a kitchen display (ADR 0029, amendment "the recipe in a task"). A task made from a recipe opens that
 * recipe: ingredients with amounts for the batch (the plan's servings when the task comes from a production plan, otherwise the
 * recipe as written), steps with their times, allergens, pictures. A line that is itself a recipe opens the same way. The screen
 * may open the task's recipe and what that recipe is made of, nothing else, and never gets a cost (`prepCard`, ADR 0013). It needs
 * food costing, so it is added to the screen routes from outside (`extras`), as the menu and the orders are.
 */
export function screenRecipeRoutes(db: Db, opts: { now?: () => number } = {}) {
  const now = opts.now ?? Date.now;
  return (app: Hono<Vars>, kit: ScreenKit) => {
    app.get("/tasks/:id/recipe", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      if (showsOf(d, kit.now()) === "orders") return c.json({ error: "This screen shows orders only." }, 403);
      if (!(await kit.appOn(d, "tasks"))) return c.json({ error: "Tasks are switched off for this business." }, 403);
      // No food costing, no recipes: the task still shows its own steps.
      if (!(await kit.appOn(d, "kitchen"))) return c.json({ recipe: null });
      const wanted = c.req.query("recipe") ?? "";
      const asked = Number(c.req.query("servings"));
      const answer = await withCompany(db, d.companyId, async (s) => {
        const given = await taskOnScreen(s, d, c.req.param("id") ?? "", now());
        // The task was shown to this screen already; "owner" here only reads the row, whatever its level.
        const task = await getTask(s, given.taskId, "owner");
        if (!task.recipeId) return { recipe: null };
        const tree = await recipeTree(s, task.recipeId);
        if (!tree.recipes.has(task.recipeId)) return { recipe: null };
        if (wanted && wanted !== task.recipeId) {
          if (!tree.recipes.has(wanted)) throw new InputError("That recipe isn't part of this task.", "recipe");
          return { recipe: await prepCard(s, wanted, Number.isFinite(asked) && asked > 0 ? asked : null), part: null, fromPlan: false };
        }
        const batch = await batchOfAssignment(s, given.id);
        const servings = batch && batch.recipeId === task.recipeId ? batch.servings : null;
        // A task for part of a recipe says which steps are its own (counted from 1, as the card counts them).
        const part = task.recipePart ? { from: task.recipePart.from + 1, to: task.recipePart.to + 1 } : null;
        return { recipe: await prepCard(s, task.recipeId, servings), part, fromPlan: servings != null };
      });
      return c.json(answer);
    });

    /** A picture of the task's recipe or of a recipe inside it; any other picture is "not there". */
    app.get("/tasks/:id/recipe-image/:imageId", kit.need(KITCHEN_SCREENS), async (c) => {
      const d = c.get("screen");
      if (showsOf(d, kit.now()) === "orders" || !(await kit.appOn(d, "tasks")) || !(await kit.appOn(d, "kitchen")))
        return c.json({ error: "That picture isn't there." }, 404);
      const image = await withCompany(db, d.companyId, async (s) => {
        const given = await taskOnScreen(s, d, c.req.param("id") ?? "", now());
        const task = await getTask(s, given.taskId, "owner");
        const imageId = c.req.param("imageId") ?? "";
        if (!task.recipeId || !(await recipeTree(s, task.recipeId)).images.has(imageId)) return null;
        return getImage(s, imageId);
      });
      if (!image) return c.json({ error: "That picture isn't there." }, 404);
      c.header("Content-Type", image.mime);
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Cache-Control", "private, max-age=3600");
      return c.body(image.data as Uint8Array<ArrayBuffer>);
    });
  };
}
