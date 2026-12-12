import { InputError } from "@foodcost/db";

/**
 * The levels a task is made for (ADR 0022), lowest first. A task is seen by its level and every level above it,
 * never by one below. Which role is which level is `taskLevel` in `@foodcost/auth`; this package only knows the names.
 */
export const LEVELS = ["staff", "cook", "chef", "manager", "owner"] as const;
export type Level = (typeof LEVELS)[number];

export const rankOf = (level: string): number => LEVELS.indexOf(level as Level);

export function levelOf(raw: unknown): Level {
  if (raw == null || raw === "") return "staff";
  if (typeof raw !== "string" || rankOf(raw) < 0) throw new InputError("Choose a level from the list.", "level");
  return raw as Level;
}

/** Whether someone at `viewer` sees a task made for `task`. */
export const seesLevel = (viewer: string, task: string): boolean => rankOf(task) <= rankOf(viewer);
