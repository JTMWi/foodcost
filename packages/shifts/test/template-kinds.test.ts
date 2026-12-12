import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addShift, listShifts, listTemplates, saveTemplate, useTemplate } from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/* A day, a week or a month kept as a template. 4 January 2027 is a Monday. */
for (const target of TARGETS) {
  describe(`day and month templates on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const at = (s: Parameters<typeof listShifts>[0], from: string, to: string) =>
      listShifts(s, { from, to, siteId: "main-a" }).then((all) => all.map((v) => [v.day, v.start, v.end, v.staffId, v.state]));

    it("keeps one day and lays it over another empty day", async () => {
      await inA(async (s) => {
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-a", ...input }, NOW);
        await add({ staffId: "ann-a", positionId: "cook-a", day: "2027-01-04", start: "09:00", end: "13:00" });
        await add({ day: "2027-01-04", start: "17:00", end: "22:00" });
        await add({ day: "2027-01-05", start: "09:00", end: "10:00" });
        const made = await saveTemplate(s, ctx(), { siteId: "main-a", name: "Busy day", kind: "day", from: "2027-01-04" }, NOW);
        expect(made).toMatchObject({ kind: "day", shifts: 2 });
        const listed = await listTemplates(s, "main-a", { kind: "day", items: true });
        expect(listed.map((t) => [t.name, t.items?.map((i) => i.start_min)])).toEqual([["Busy day", [540, 1020]]]);
        // The list without items stays small, and kinds are told apart.
        expect((await listTemplates(s, "main-a"))[0]).not.toHaveProperty("items");
        expect(await listTemplates(s, "main-a", { kind: "month" })).toEqual([]);
        expect(await useTemplate(s, ctx(), made.id, { to: "2027-02-03" }, NOW)).toEqual({ copied: 2, open: 0 });
        expect(await at(s, "2027-02-03", "2027-02-04")).toEqual([
          ["2027-02-03", "09:00", "13:00", "ann-a", "never"],
          ["2027-02-03", "17:00", "22:00", null, "never"],
        ]);
        // A day that already has shifts is refused.
        await expect(useTemplate(s, ctx(), made.id, { to: "2027-02-03" }, NOW)).rejects.toThrow(
          "That day already has shifts at this site. Choose an empty day.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: "Nothing", kind: "day", from: "2027-03-01" })).rejects.toThrow(
          "That day has no shifts to save.",
        );
        await expect(saveTemplate(s, ctx(), { siteId: "main-a", name: "Odd", kind: "year", from: "2027-01-04" })).rejects.toThrow(
          "Choose a day, a week or a month.",
        );
      });
    });

    it("keeps a month by day of the month and drops days a shorter month doesn't have", async () => {
      await inA(async (s) => {
        const add = (input: object) => addShift(s, ctx(), { siteId: "main-a", ...input }, NOW);
        await add({ day: "2027-03-01", start: "10:00", end: "12:00" });
        await add({ day: "2027-03-15", start: "10:00", end: "12:00" });
        await add({ day: "2027-03-31", start: "10:00", end: "12:00" });
        // From any day of the month: it is the whole of March.
        const made = await saveTemplate(s, ctx(), { siteId: "main-a", name: "March", kind: "month", from: "2027-03-20" }, NOW);
        expect(made).toMatchObject({ kind: "month", shifts: 3 });
        // Laid over April (30 days): the 1st and the 15th come, the 31st doesn't. Any day of April is enough.
        expect(await useTemplate(s, ctx(), made.id, { to: "2027-04-10" }, NOW)).toEqual({ copied: 2, open: 0 });
        expect((await at(s, "2027-04-01", "2027-04-30")).map((r) => r[0])).toEqual(["2027-04-01", "2027-04-15"]);
        await expect(useTemplate(s, ctx(), made.id, { to: "2027-04-20" }, NOW)).rejects.toThrow(
          "That month already has shifts at this site. Choose an empty month.",
        );
      });
    });
  });
}
