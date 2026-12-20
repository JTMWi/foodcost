import type { Context } from "hono";
import { getShift, mayPlan, personInReach, withTeam, type Reach, type Target } from "@foodcost/roster";
import type { CompanyScope } from "@foodcost/db";
import type { Env, Kit } from "./route-kit.ts";

/**
 * Whom a planner may plan for (ADR 0027, `@foodcost/roster` `scope.ts`). A person who plans everyone is never asked
 * anything: nothing changes for them. Anyone else is checked here, before a route writes: by the shift, the person, or the
 * request it is about. A refusal is a 403 that says what is out of reach.
 */
export function planGuard(k: Kit) {
  /** The reach, with the planner's team filled in once a transaction has read it (`asks`). */
  const resolved = new WeakMap<Context<Env>, Reach>();
  const reachOf = (c: Context<Env>): Reach => resolved.get(c) ?? c.get("member").access.plan;
  const outside = (c: Context<Env>) => c.json({ error: "That is outside the people and positions you plan for. Ask an owner." }, 403);
  const text = (v: unknown) => (typeof v === "string" && v ? v : null);

  /** Asks `check` inside one company transaction; people who plan everyone skip it. */
  const asks = async (c: Context<Env>, check: (s: CompanyScope) => Promise<boolean>): Promise<Response | null> => {
    if (reachOf(c).all) return null;
    const ok = await k.run(c, async (s) => {
      resolved.set(c, await withTeam(s, c.get("member").access.plan, c.get("member").userId));
      return check(s);
    });
    return ok ? null : outside(c);
  };

  return {
    /** For actions that touch a whole week or site (copy, templates, needs): only someone who plans everyone. */
    everyoneOnly(c: Context<Env>): Response | null {
      return reachOf(c).all ? null : c.json({ error: "Only someone who plans for everyone can do this." }, 403);
    },
    /** Every one of these targets is in reach. */
    targets: (c: Context<Env>, targets: Target[]) =>
      asks(c, async (s) => {
        for (const t of targets) if (!(await mayPlan(s, reachOf(c), t))) return false;
        return true;
      }),
    /** The shifts with these ids, as they are now. */
    shifts: (c: Context<Env>, ids: string[]) =>
      asks(c, async (s) => {
        for (const id of ids) {
          const v = await getShift(s, id);
          if (!(await mayPlan(s, reachOf(c), v))) return false;
        }
        return true;
      }),
    /** Everyone named (people ids). */
    people: (c: Context<Env>, ids: (string | null)[]) =>
      asks(c, async (s) => {
        for (const id of ids) if (id && !(await personInReach(s, reachOf(c), id))) return false;
        return true;
      }),
    /** The person a time-off request, availability entry or shift request is about; `table` says which. */
    rowOf: (c: Context<Env>, table: "time_off" | "availability" | "shift_requests", id: string) =>
      asks(c, async (s) => {
        const row = await s.selectFrom(table).select("staff_id").where("id", "=", id).executeTakeFirst();
        if (!row) return true; // the route answers "not found" itself
        if (table === "shift_requests") {
          const r = await s.selectFrom("shift_requests").select("shift_id").where("id", "=", id).executeTakeFirst();
          const v = r ? await getShift(s, r.shift_id) : null;
          return v ? (await mayPlan(s, reachOf(c), v)) && (await personInReach(s, reachOf(c), row.staff_id)) : true;
        }
        return personInReach(s, reachOf(c), row.staff_id);
      }),
    /** The shift an absence (a mark that someone didn't come) is about. */
    absence: (c: Context<Env>, id: string) =>
      asks(c, async (s) => {
        const row = await s
          .selectFrom("shift_absences")
          .select(["shift_id", "site_id", "staff_id"])
          .where("id", "=", id)
          .executeTakeFirst();
        if (!row) return true;
        return mayPlan(s, reachOf(c), row.shift_id ? await getShift(s, row.shift_id) : { siteId: row.site_id, staffId: row.staff_id });
      }),
    /** A swap: both its shifts. */
    swap: (c: Context<Env>, id: string) =>
      asks(c, async (s) => {
        const row = await s
          .selectFrom("shift_swaps")
          .select(["shift_id", "swap_shift_id", "taker_staff_id"])
          .where("id", "=", id)
          .executeTakeFirst();
        if (!row) return true;
        for (const sid of [row.shift_id, row.swap_shift_id]) {
          if (!sid) continue;
          if (!(await mayPlan(s, reachOf(c), await getShift(s, sid)))) return false;
        }
        return row.taker_staff_id ? personInReach(s, reachOf(c), row.taker_staff_id) : true;
      }),
    text,
    outside,
  };
}
