import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addDays,
  addEntry,
  addSlot,
  changeEntry,
  copyDay,
  copyWeek,
  ensureSlots,
  getWeek,
  isDay,
  listSlots,
  mondayOf,
  removeEntry,
  removeSlot,
  renameSlot,
} from "../src/index.ts";
import { world } from "./setup.ts";

let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `m${++n}` });
// Monday 28 December 2026.
const MON = "2026-12-28";

describe("days", () => {
  it("knows a real day from a made-up one", () => {
    expect(isDay("2026-12-28")).toBe(true);
    expect(isDay("2026-02-30")).toBe(false);
    expect(isDay("28/12/2026")).toBe(false);
    expect(isDay(20261228)).toBe(false);
  });
  it("starts the week on Monday, also over a year end and from a Sunday", () => {
    expect(mondayOf("2026-12-28")).toBe("2026-12-28");
    expect(mondayOf("2027-01-03")).toBe("2026-12-28"); // a Sunday
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
});

for (const target of TARGETS) {
  describe(`meal plan on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const b = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "b", fn);
    const refused = async (p: Promise<unknown>) => {
      const err = await p.then(
        () => null,
        (e: unknown) => e,
      );
      expect(err, String(err)).toBeInstanceOf(InputError);
    };
    const recipe = (id: string, name: string, servings = 4, company: "a" | "b" = "a") =>
      withCompany(db, company, (s) =>
        s
          .insertInto("recipes", {
            id,
            name,
            servings,
            yield_qty: null,
            yield_unit: null,
            steps: null,
            photos: null,
            source: null,
            reference_nutrition: null,
            prep_ingredient_id: null,
            archived_at: null,
            created_at: 1,
            updated_at: 1,
          })
          .execute(),
      );
    let lunch = "";
    let dinner = "";

    beforeAll(async () => {
      ({ db, close } = await world(target));
      await recipe("soup", "Tomato soup", 6);
      await recipe("stew", "Beef stew", 4);
      await recipe("other", "Their recipe", 2, "b");
      [lunch, dinner] = (await a((s) => ensureSlots(s))).map((x) => x.id) as [string, string];
    }, 30_000);
    afterAll(async () => close?.());

    it("starts a business with Lunch and Dinner, once, and keeps another business's meals apart", async () => {
      expect((await a((s) => listSlots(s))).map((x) => x.name)).toEqual(["Lunch", "Dinner"]);
      expect((await a((s) => ensureSlots(s))).map((x) => x.id)).toEqual([lunch, dinner]);
      expect(await b((s) => listSlots(s))).toEqual([]);
    });

    it("plans a recipe with its own servings by default, and a note alone for one", async () => {
      await a((s) => addEntry(s, ctx(), { siteId: "a-site", day: MON, slotId: lunch, recipeId: "soup" }));
      await a((s) => addEntry(s, ctx(), { siteId: "a-site", day: MON, slotId: lunch, note: "Bread from the bakery", servings: 12 }));
      const week = await a((s) => getWeek(s, "a-site", "2026-12-30"));
      expect(week.from).toBe(MON);
      expect(week.days).toHaveLength(7);
      expect(week.entries.map((e) => [e.recipeName, e.note, e.servings])).toEqual([
        ["Tomato soup", null, 6],
        [null, "Bread from the bakery", 12],
      ]);
    });

    it("refuses what makes no sense, with the field that is wrong", async () => {
      const ok = { siteId: "a-site", day: MON, slotId: lunch, recipeId: "soup" };
      await refused(a((s) => addEntry(s, ctx(), { ...ok, day: "2026-02-30" })));
      await refused(a((s) => addEntry(s, ctx(), { ...ok, slotId: "nope" })));
      await refused(a((s) => addEntry(s, ctx(), { ...ok, siteId: "b-site" })));
      await refused(a((s) => addEntry(s, ctx(), { ...ok, recipeId: "other" })));
      await refused(a((s) => addEntry(s, ctx(), { ...ok, servings: 0 })));
      await refused(a((s) => addEntry(s, ctx(), { ...ok, servings: "lots" })));
      await refused(a((s) => addEntry(s, ctx(), { siteId: "a-site", day: MON, slotId: lunch })));
      await refused(a((s) => addEntry(s, ctx(), { ...ok, note: "x".repeat(201) })));
    });

    it("moves a dish to another day or meal, to the end of its cell, and writes nothing when nothing changed", async () => {
      const id = await a((s) => addEntry(s, ctx(), { siteId: "a-site", day: MON, slotId: dinner, recipeId: "stew", servings: 8 }));
      expect(await a((s) => changeEntry(s, ctx(), id, { day: "2026-12-29", slotId: lunch }))).toBe(true);
      const moved = (await a((s) => getWeek(s, "a-site", MON))).entries.find((e) => e.id === id)!;
      expect([moved.day, moved.slotId, moved.servings]).toEqual(["2026-12-29", lunch, 8]);
      const before = await a((s) => s.selectFrom("changes").select("id").execute());
      expect(await a((s) => changeEntry(s, ctx(), id, { servings: 8, day: "2026-12-29" }))).toBe(true);
      expect(await a((s) => s.selectFrom("changes").select("id").execute())).toHaveLength(before.length);
      expect(await a((s) => changeEntry(s, ctx(), "missing", { servings: 1 }))).toBe(false);
      await refused(a((s) => changeEntry(s, ctx(), id, { servings: -1 })));
    });

    it("copies a day, adds only what is missing, and does it again to nothing", async () => {
      expect(await a((s) => copyDay(s, ctx(), { siteId: "a-site", from: MON, to: "2026-12-30" }))).toEqual({ added: 2 });
      expect(await a((s) => copyDay(s, ctx(), { siteId: "a-site", from: MON, to: "2026-12-30" }))).toEqual({ added: 0 });
      await refused(a((s) => copyDay(s, ctx(), { siteId: "a-site", from: MON, to: MON })));
    });

    it("copies a week onto the next, keeping each dish on the same weekday", async () => {
      const before = (await a((s) => getWeek(s, "a-site", MON))).entries;
      const done = await a((s) => copyWeek(s, ctx(), { siteId: "a-site", from: "2026-12-30", to: "2027-01-06" }));
      expect(done.added).toBe(before.length);
      const next = (await a((s) => getWeek(s, "a-site", "2027-01-04"))).entries;
      expect(next.map((e) => e.day)).toEqual(before.map((e) => addDays(e.day, 7)));
      expect(next.map((e) => e.recipeName)).toEqual(before.map((e) => e.recipeName));
    });

    it("keeps the words of a dish whose recipe was deleted, and shows no recipe", async () => {
      await recipe("gone", "Short-lived", 2);
      const id = await a((s) =>
        addEntry(s, ctx(), { siteId: "a-site", day: "2026-12-31", slotId: dinner, recipeId: "gone", note: "Serve cold" }),
      );
      await a((s) => s.deleteFrom("recipes").where("id", "=", "gone").execute());
      const e = (await a((s) => getWeek(s, "a-site", "2026-12-31"))).entries.find((x) => x.id === id)!;
      expect([e.recipeId, e.recipeName, e.note]).toEqual([null, null, "Serve cold"]);
    });

    it("removes a dish, and refuses to take away a meal that still has dishes", async () => {
      const id = await a((s) => addEntry(s, ctx(), { siteId: "a-site", day: "2027-01-01", slotId: dinner, recipeId: "soup" }));
      expect(await a((s) => removeEntry(s, ctx(), id))).toBe(true);
      expect(await a((s) => removeEntry(s, ctx(), id))).toBe(false);
      await refused(a((s) => removeSlot(s, ctx(), lunch)));
      const brunch = await a((s) => addSlot(s, ctx(), { name: "Brunch" }));
      await refused(a((s) => addSlot(s, ctx(), { name: " brunch " })));
      expect(await a((s) => renameSlot(s, ctx(), brunch, { name: "Late lunch" }))).toBe(true);
      expect(await a((s) => removeSlot(s, ctx(), brunch))).toBe(true);
      expect((await a((s) => listSlots(s))).map((x) => x.name)).toEqual(["Lunch", "Dinner"]);
    });

    it("never shows or touches another business's plan", async () => {
      expect((await b((s) => getWeek(s, "b-site", MON))).entries).toEqual([]);
      const mine = (await a((s) => getWeek(s, "a-site", MON))).entries[0]!;
      expect(await b((s) => removeEntry(s, ctx(), mine.id))).toBe(false);
      expect(await b((s) => changeEntry(s, ctx(), mine.id, { servings: 2 }))).toBe(false);
    });
  });
}
