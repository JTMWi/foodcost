import { addDays } from "@foodcost/roster";

/*
 * Tasks planned one after the other (ADR 0022, stage 3). A recipe that has to rest is several tasks: the next one
 * starts when the one before is done and its rest is over. This knows nothing of recipes, only minutes.
 */
export interface PartTime {
  /** How long the part takes (null: no hands-on time is known, so it takes no time in the plan). */
  minutes: number | null;
  /** Minutes the dish then waits before the next part can start. */
  restAfter: number;
}
export interface PartStart {
  day: string;
  /** Minutes from midnight of `day`, 0 to 1439. */
  startMin: number;
}

/** When each part starts, given when the first does. A start past midnight is the next day, past a second one the day after. */
export function planStarts(parts: PartTime[], day: string, startMin: number): PartStart[] {
  const out: PartStart[] = [];
  let at = startMin;
  for (const p of parts) {
    out.push({ day: addDays(day, Math.floor(at / 1440)), startMin: at % 1440 });
    at += (p.minutes ?? 0) + p.restAfter;
  }
  return out;
}
