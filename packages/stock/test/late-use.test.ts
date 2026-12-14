import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { createIngredient } from "@foodcost/kitchen";
import { levelsAgree } from "./agree.ts";
import {
  createLocation,
  finishStocktake,
  getStock,
  itemHistory,
  recordCount,
  recordUsage,
  startStocktake,
  trackItem,
  usageReport,
} from "../src/index.ts";

/*
 * Use that arrives late (a till's batch, a phone without signal) against a count made in between. A count says "this
 * is what is on the shelf now": whatever was used before it is already gone from that shelf, so sending it afterwards
 * must not take it off again.
 */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `late-${++n}`, now: Date.now() });
const pause = () => new Promise((r) => setTimeout(r, 5));
const HOUR = 3_600_000;

for (const target of TARGETS) {
  describe(`stock use that arrives after a later count on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const levels = async (item: string) => (await a((s) => getStock(s))).items.find((i) => i.id === ids[item])!.levels;
    const waste = (ingredient: string, qty: number, at?: number, locationId?: string) =>
      a((s) =>
        recordUsage(s, {
          kind: "wasted",
          ingredientId: ids[ingredient]!,
          qty,
          unit: "kg",
          reason: "Spoiled",
          userId: "u1",
          at,
          locationId,
        }),
      );

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      await admin.kysely
        .insertInto("sites")
        .values({
          id: "site-a",
          company_id: "a",
          name: "Main",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await a(async (s) => {
        ids.cellar = await createLocation(s, ctx(), { name: "Cellar" });
        ids.kitchen = await createLocation(s, ctx(), { name: "Kitchen" });
        for (const name of ["flour", "sugar", "rice", "salt", "oats"]) {
          ids[name] = await createIngredient(s, ctx(), { name });
          ids[`${name}Item`] = await trackItem(s, ctx(), {
            ingredientId: ids[name]!,
            unit: "kg",
            locationIds: name === "rice" ? [ids.cellar!, ids.kitchen!] : [ids.cellar!],
          });
        }
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("leaves the figure alone: 2 kg used at 10:00, counted 8 kg at 12:00, the use sent at 13:00 stays 8 kg", async () => {
      const now = Date.now();
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cellar!, qty: 10, userId: "u1", at: now - 5 * HOUR }));
      // 12:00 (an hour ago): the shelf holds 8 kg, the 2 kg are already gone.
      await a((s) => recordCount(s, { itemId: ids.flourItem!, locationId: ids.cellar!, qty: 8, userId: "u1", at: now - HOUR }));
      // 13:00 (now): the phone gets signal and sends the use of 10:00 (three hours ago).
      const r = await waste("flour", 2, now - 3 * HOUR);
      expect(await levels("flourItem")).toEqual({ [ids.cellar!]: 8 });
      expect(r.moves.map((m) => [m.locationId, m.qty, m.late])).toEqual([[ids.cellar, 2, true]]);
      expect(r.short).toEqual([]);
      // The item's history still shows the use, at its own time, marked as already counted.
      const entry = (await a((s) => itemHistory(s, ids.flourItem!))).find((e) => e.eventId === r.eventId)!;
      expect([entry.kind, entry.at, entry.changes, entry.late]).toEqual([
        "wasted",
        now - 3 * HOUR,
        [{ locationId: ids.cellar, qty: -2 }],
        true,
      ]);

      // Use after the count comes off as always: 8 - 1.5 = 6.5 kg, sent now or sent late.
      const after = await waste("flour", 1, now - HOUR / 2);
      expect(after.moves.map((m) => [m.qty, m.late])).toEqual([[1, undefined]]);
      await waste("flour", 0.5);
      expect(await levels("flourItem")).toEqual({ [ids.cellar!]: 6.5 });
    });

    it("does not add a delivery again that came in before the count either", async () => {
      const now = Date.now();
      // 5 kg came in two hours ago and were on the shelf when it was counted an hour ago: 12 kg with them.
      await a((s) => recordCount(s, { itemId: ids.sugarItem!, locationId: ids.cellar!, qty: 12, userId: "u1", at: now - HOUR }));
      const r = await a((s) =>
        recordUsage(s, { kind: "received", ingredientId: ids.sugar!, qty: 5, unit: "kg", userId: "u1", at: now - 2 * HOUR }),
      );
      expect(r.moves.map((m) => [m.qty, m.late])).toEqual([[5, true]]);
      expect(await levels("sugarItem")).toEqual({ [ids.cellar!]: 12 });
      // One that came in after the count is added: 12 + 3 = 15 kg.
      await a((s) => recordUsage(s, { kind: "received", ingredientId: ids.sugar!, qty: 3, unit: "kg", userId: "u1", at: now - HOUR / 2 }));
      expect(await levels("sugarItem")).toEqual({ [ids.cellar!]: 15 });
    });

    it("takes from a place not counted since, and leaves the rest with the place that was", async () => {
      const now = Date.now();
      // Cellar: 5 kg, counted four hours ago. Kitchen: 3 kg, counted an hour ago.
      await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.cellar!, qty: 5, userId: "u1", at: now - 4 * HOUR }));
      await a((s) => recordCount(s, { itemId: ids.riceItem!, locationId: ids.kitchen!, qty: 3, userId: "u1", at: now - HOUR }));
      // 7 kg used two hours ago, sent now. The cellar (first place, not counted since) gives its 5 kg; the other 2 kg
      // had left the kitchen before it was counted, so the kitchen keeps its 3 kg and nothing is short.
      const r = await waste("rice", 7, now - 2 * HOUR);
      expect(r.moves.map((m) => [m.locationId, m.qty, m.late])).toEqual([
        [ids.cellar, 5, undefined],
        [ids.kitchen, 2, true],
      ]);
      expect(r.short).toEqual([]);
      expect(await levels("riceItem")).toEqual({ [ids.cellar!]: 0, [ids.kitchen!]: 3 });
      // Thrown away from the kitchen itself, before its count: nothing changes anywhere.
      const k = await waste("rice", 1, now - 2 * HOUR, ids.kitchen);
      expect(k.moves.map((m) => [m.locationId, m.qty, m.late])).toEqual([[ids.kitchen, 1, true]]);
      expect(await levels("riceItem")).toEqual({ [ids.cellar!]: 0, [ids.kitchen!]: 3 });
    });

    it("still puts a late count right when use was sent late before it", async () => {
      const now = Date.now();
      await a((s) => recordCount(s, { itemId: ids.saltItem!, locationId: ids.cellar!, qty: 20, userId: "u1", at: now - 6 * HOUR }));
      // Used 4 kg three hours ago, sent now: no count since, so it comes off. 16 kg.
      await waste("salt", 4, now - 3 * HOUR);
      expect(await levels("saltItem")).toEqual({ [ids.cellar!]: 16 });
      // A count of two hours ago arrives: 15 kg then. It had seen the use of three hours ago, so nothing goes on top.
      await a((s) => recordCount(s, { itemId: ids.saltItem!, locationId: ids.cellar!, qty: 15, userId: "u1", at: now - 2 * HOUR }));
      expect(await levels("saltItem")).toEqual({ [ids.cellar!]: 15 });
      // And a use from before that count, sent after it, changes nothing: still 15 kg.
      await waste("salt", 1, now - 4 * HOUR);
      expect(await levels("saltItem")).toEqual({ [ids.cellar!]: 15 });
    });

    it("counts late use in the usage between two stocktakes, and never puts a use in the future", async () => {
      const first = (await a((s) => startStocktake(s, { userId: "u1" }))).stocktake.id;
      await a((s) => recordCount(s, { itemId: ids.oatsItem!, locationId: ids.cellar!, qty: 10, userId: "u1", stocktakeId: first }));
      await a((s) => finishStocktake(s, { id: first, userId: "u1" }));
      await pause();
      const used = Date.now();
      await pause();
      const second = (await a((s) => startStocktake(s, { userId: "u1" }))).stocktake.id;
      await a((s) => recordCount(s, { itemId: ids.oatsItem!, locationId: ids.cellar!, qty: 8, userId: "u1", stocktakeId: second }));
      await a((s) => finishStocktake(s, { id: second, userId: "u1" }));
      // 2 kg thrown away between the two counts, sent after the second.
      await waste("oats", 2, used);
      expect(await levels("oatsItem")).toEqual({ [ids.cellar!]: 8 });
      const oats = (await a((s) => usageReport(s, { fromId: first, toId: second }))).items.find((l) => l.name === "oats")!;
      // 10 - 8 = 2 kg used, 2 kg recorded as thrown away: nothing unexplained.
      expect([oats.opening, oats.closing, oats.used, oats.wasted, oats.gap]).toEqual([10, 8, 2, 2, 0]);

      // A clock that runs an hour ahead: the use is recorded as of now, so it comes off. 8 - 1 = 7 kg.
      const before = Date.now();
      const r = await waste("oats", 1, before + HOUR);
      const entry = (await a((s) => itemHistory(s, ids.oatsItem!))).find((e) => e.eventId === r.eventId)!;
      expect(entry.at).toBeGreaterThanOrEqual(before);
      expect(entry.at).toBeLessThanOrEqual(Date.now());
      expect(await levels("oatsItem")).toEqual({ [ids.cellar!]: 7 });
    });
  });
}
