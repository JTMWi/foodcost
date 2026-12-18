import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { mayPlan, personInReach, planTeamOf, withTeam, type Reach } from "../src/index.ts";
import { world } from "./setup.ts";

/*
 * "My team" as a reach (ADR 0036, phase 2b), worked by hand. Ann has a login (u-ann). Bob reports to Ann (main manager, all
 * authorities); Cy reports to Bob, so Cy is in Ann's team two levels down. "Gone" has Ann as an extra manager for time off
 * only: not a link that plans, so not in the team. Ann's reach is her team and nothing else (no positions, no sites).
 */
const mine: Reach = { all: false, positions: [], sites: [], team: true };
for (const target of TARGETS) {
  describe(`the team reach on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);

    beforeAll(async () => {
      let admin;
      ({ db, admin, close } = await world(target));
      await admin.kysely.updateTable("staff").set({ user_id: "u-ann" }).where("id", "=", "ann-a").execute();
      const link = (id: string, who: string, boss: string, main: number, authorities: string) =>
        admin.kysely
          .insertInto("staff_managers")
          .values({ id, company_id: "a", staff_id: who, manager_id: boss, main, authorities, created_at: 1 })
          .execute();
      await link("m1", "bob-a", "ann-a", 1, "[]");
      await link("m2", "cy-a", "bob-a", 1, "[]");
      await link("m3", "gone-a", "ann-a", 0, '["timeoff"]');
    }, 60_000);
    afterAll(async () => close());

    it("counts everyone below, through every level, by the links that plan", async () => {
      expect((await a((s) => planTeamOf(s, "ann-a"))).sort()).toEqual(["bob-a", "cy-a"]);
      expect(await a((s) => planTeamOf(s, "bob-a"))).toEqual(["cy-a"]);
      expect(await a((s) => planTeamOf(s, "cy-a"))).toEqual([]);
    });

    it("puts the team in reach whatever their positions, and nobody else", async () => {
      const reach = await a((s) => withTeam(s, mine, "u-ann"));
      expect(await a((s) => personInReach(s, reach, "bob-a"))).toBe(true);
      expect(await a((s) => personInReach(s, reach, "cy-a"))).toBe(true);
      expect(await a((s) => personInReach(s, reach, "gone-a"))).toBe(false);
      expect(await a((s) => personInReach(s, reach, "ann-a"))).toBe(false);
      expect(await a((s) => mayPlan(s, reach, { staffId: "bob-a", positionId: "server-a" }))).toBe(true);
      // An open shift has no person: the team gives no reach over it.
      expect(await a((s) => mayPlan(s, reach, { positionId: "cook-a" }))).toBe(false);
      // Without the team switch, nothing changes.
      const none = await a((s) => withTeam(s, { all: false, positions: [], sites: [] }, "u-ann"));
      expect(await a((s) => personInReach(s, none, "bob-a"))).toBe(false);
      // A login that is nobody's person has an empty team.
      expect(await a((s) => personInReach(s, { ...mine, teamIds: [] }, "bob-a"))).toBe(false);
      expect((await a((s) => withTeam(s, mine, "u-nobody"))).teamIds).toEqual([]);
    });
  });
}
