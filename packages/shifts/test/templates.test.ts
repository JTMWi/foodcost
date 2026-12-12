import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { undoBatch, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, listShifts, listTemplates, removeShift, removeTemplate, saveTemplate, useTemplate } from "../src/index.ts";
import { ctx, lastBatch, NOW, world } from "./setup.ts";

/* A week kept as a template and laid over later weeks. 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`roster templates on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    let id = "";
    const week = (s: Parameters<typeof listShifts>[0], from: string, to: string) =>
      listShifts(s, { from, to, siteId: "main-a" }).then((all) =>
        all.map((v) => [v.day, v.start, v.end, v.staffId, v.positionId, v.breakMin, v.note, v.state]),
      );

    it("keeps a week under a name", async () => {
      await withCompany(db, "a", async (s) => {
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-a", ...input }, NOW);
        const monday = await add({
          staffId: "ann-a",
          positionId: "cook-a",
          day: "2027-01-04",
          start: "09:00",
          end: "17:00",
          breakMinutes: 30,
        });
        await add({ positionId: "server-a", day: "2027-01-06", start: "12:00", end: "15:00", note: "Terrace" });
        await add({ staffId: "bob-a", day: "2027-01-10", start: "22:00", end: "03:00" });
        // Another site and another week: not part of it.
        await add({ siteId: "bar-a", staffId: "cy-a", day: "2027-01-05", start: "09:00", end: "10:00" });
        await add({ staffId: "cy-a", day: "2027-01-11", start: "09:00", end: "10:00" });

        const made = await saveTemplate(s, ctx(), { siteId: "main-a", name: "  Winter   week ", from: "2027-01-04" }, NOW);
        id = made.id;
        expect(made).toEqual({ id, siteId: "main-a", name: "Winter week", kind: "week", shifts: 3, createdAt: NOW });
        expect(await listTemplates(s, "main-a")).toEqual([made]);
        expect(await listTemplates(s, "bar-a")).toEqual([]);
        expect(await listTemplates(s)).toEqual([made]);

        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: "winter week", from: "2027-01-04" })).rejects.toThrow(
          "There is already a template called winter week for this site.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: " ", from: "2027-01-04" })).rejects.toThrow(
          "Give the template a name.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: "x".repeat(61), from: "2027-01-04" })).rejects.toThrow(
          "Keep the name under 60 characters.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: "Empty", from: "2027-06-07" })).rejects.toThrow(
          "That week has no shifts to save.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "", name: "X", from: "2027-01-04" })).rejects.toThrow("Choose the site.");
        await expect(saveTemplate(s, ctx(), { siteId: "main-b", name: "X", from: "2027-01-04" })).rejects.toThrow(
          "That site isn't in the list any more. Choose again.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: "X", from: "Monday" })).rejects.toThrow(
          "Use a date like 2027-01-31.",
        );

        // A template is a copy: the week it came from can change without it.
        await removeShift(s, ctx(), monday.shift.id);
      });
      expect(await withCompany(db, "b", (s) => listTemplates(s))).toEqual([]);
    });

    it("lays the template over an empty week", async () => {
      await withCompany(db, "a", async (s) => {
        expect(await useTemplate(s, ctx(), id, { to: "2027-02-01" }, NOW)).toEqual({ copied: 3, open: 0 });
        expect(await week(s, "2027-02-01", "2027-02-07")).toEqual([
          ["2027-02-01", "09:00", "17:00", "ann-a", "cook-a", 30, null, "never"],
          ["2027-02-03", "12:00", "15:00", null, "server-a", 0, "Terrace", "never"],
          ["2027-02-07", "22:00", "03:00", "bob-a", null, 0, null, "never"],
        ]);
        await expect(useTemplate(s, ctx(), id, { to: "2027-02-01" })).rejects.toThrow(
          "That week already has shifts at this site. Choose an empty week.",
        );
        await expect(useTemplate(s, ctx(), id, { to: "soon" })).rejects.toThrow("Use a date like 2027-01-31.");
        await expect(useTemplate(s, ctx(), "nope", { to: "2027-03-01" })).rejects.toThrow("That template was deleted. Choose another.");
      });
      await expect(withCompany(db, "b", (s) => useTemplate(s, ctx(), id, { to: "2027-03-01" }))).rejects.toThrow(
        "That template was deleted. Choose another.",
      );
    });

    it("leaves out who left and what is no longer a position, and double-books nobody", async () => {
      // Bob left and nobody is a cook any more; Ann already works at the bar on the Monday.
      await admin.kysely.updateTable("staff").set({ archived_at: 9 }).where("id", "=", "bob-a").execute();
      await admin.kysely.updateTable("positions").set({ archived_at: 9 }).where("id", "=", "cook-a").execute();
      await withCompany(db, "a", async (s) => {
        await addShift(s, ctx(), { siteId: "bar-a", staffId: "ann-a", day: "2027-03-01", start: "16:00", end: "20:00" }, NOW);
        expect(await useTemplate(s, ctx(), id, { to: "2027-03-01" }, NOW)).toEqual({ copied: 3, open: 2 });
        expect(await week(s, "2027-03-01", "2027-03-07")).toEqual([
          ["2027-03-01", "09:00", "17:00", null, null, 30, null, "never"],
          ["2027-03-03", "12:00", "15:00", null, "server-a", 0, "Terrace", "never"],
          ["2027-03-07", "22:00", "03:00", null, null, 0, null, "never"],
        ]);
      });
    });

    it("deletes a template, with undo", async () => {
      await withCompany(db, "a", async (s) => {
        await removeTemplate(s, ctx(), id);
        const removal = lastBatch();
        expect(await listTemplates(s)).toEqual([]);
        await removeTemplate(s, ctx(), id);
        await undoBatch(s, ctx(), removal);
        expect((await listTemplates(s)).map((t) => [t.id, t.name, t.shifts])).toEqual([[id, "Winter week", 3]]);
      });
    });
  });
}
