import { InputError } from "@foodcost/db";

/*
 * How a recipe falls into tasks (ADR 0022, stage 3). A part ends at a step that rests (the dish then waits and
 * nobody has to be there), or after a step the person chose when the recipe says nothing about resting. Pure: the
 * routes in `task-recipe-routes.ts` read the recipe and give the steps here.
 */
export interface RecipeStep {
  text: string;
  handsOnMin?: number;
  restMin?: number;
}
export interface RecipePart {
  /** First and last step of the part, counted from 0. */
  from: number;
  to: number;
  steps: string[];
  handsOnMin: number;
  /** The wait after the part's last step; 0 when the person split there and the recipe has no rest. */
  restAfter: number;
}

/** `splitAfter` are step numbers counted from 1 (split after step 2 = the second part starts at step 3). */
export function splitRecipe(steps: RecipeStep[], splitAfter: unknown = []): RecipePart[] {
  if (!Array.isArray(splitAfter)) throw new InputError("The places to split must be a list of step numbers.", "split");
  const chosen = new Set<number>();
  for (const n of splitAfter) {
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n >= steps.length)
      throw new InputError(`Split after a step from 1 to ${Math.max(steps.length - 1, 1)}, not after the last one.`, "split", {
        key: "Split after a step from 1 to {{v1}}, not after the last one.",
        values: { v1: Math.max(steps.length - 1, 1) },
      });
    chosen.add(n - 1);
  }
  const parts: RecipePart[] = [];
  let from = 0;
  for (const [i, st] of steps.entries()) {
    const last = i === steps.length - 1;
    if (!last && !(st.restMin && st.restMin > 0) && !chosen.has(i)) continue;
    const mine = steps.slice(from, i + 1);
    parts.push({
      from,
      to: i,
      steps: mine.map((x) => x.text),
      handsOnMin: mine.reduce((n, x) => n + (x.handsOnMin ?? 0), 0),
      restAfter: last ? 0 : (st.restMin ?? 0),
    });
    from = i + 1;
  }
  return parts;
}
