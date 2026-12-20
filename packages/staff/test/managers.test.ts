import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listBatches, undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addPerson, allManagers, managersFor, managersOf, passReportsUp, setManagers, teamOf, updatePerson } from "../src/index.ts";

/* Managers of people (ADR 0036): one main manager, extra managers with chosen authorities, no loops. */
const NOW = Date.UTC(2027, 0, 15, 12);
const opts = { today: "2027-01-15", now: NOW };
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `m-${++n}`, now: NOW });

for (const target of TARGETS) {
  describe(`managers on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"])
        await admin.kysely
          .insertInto("companies")
          .values({
            id,
            name: id,
            slug: id,
            country: "BE",
            currency: "EUR",
            prices_include_tax: 1,
            enterprise_number: null,
            employer_number: null,
          })
          .execute();
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const person = (s: Parameters<Parameters<typeof inA>[0]>[0], name: string) => addPerson(s, ctx(), { name }, opts);

    it("sets a main manager and extra managers with their authorities", async () => {
      await inA(async (s) => {
        const [boss, chef, anna] = [await person(s, "Boss"), await person(s, "Chef"), await person(s, "Anna")];
        await setManagers(s, ctx(), anna, { main: chef, extra: [{ managerId: boss, authorities: ["timesheets", "timeoff"] }] });
        expect(await managersOf(s, anna)).toEqual([
          { managerId: chef, main: true, authorities: ["plan", "timeoff", "swaps", "timesheets"] },
          { managerId: boss, main: false, authorities: ["timeoff", "timesheets"] },
        ]);
        expect(await managersFor(s, anna, "timeoff")).toEqual([chef, boss]);
        expect(await managersFor(s, anna, "plan")).toEqual([chef]);
        // Saving the same thing again writes nothing.
        const before = (await listBatches(s, {})).length;
        await setManagers(s, ctx(), anna, { main: chef, extra: [{ managerId: boss, authorities: ["timeoff", "timesheets"] }] });
        expect(await managersOf(s, anna)).toHaveLength(2);
        // The main manager can change, and an extra one can take over.
        await setManagers(s, ctx(), anna, { main: boss });
        expect(await managersOf(s, anna)).toEqual([
          { managerId: boss, main: true, authorities: ["plan", "timeoff", "swaps", "timesheets"] },
        ]);
        expect(before).toBeGreaterThan(0);
        await setManagers(s, ctx(), anna, { main: null });
        expect(await managersOf(s, anna)).toEqual([]);
      });
    });

    it("refuses oneself, loops, extras without a main, bad authorities and archived managers", async () => {
      await inA(async (s) => {
        const [a, b, c] = [await person(s, "Ann"), await person(s, "Ben"), await person(s, "Cy")];
        await setManagers(s, ctx(), b, { main: a });
        await setManagers(s, ctx(), c, { main: b });
        await expect(setManagers(s, ctx(), a, { main: a })).rejects.toThrow("can't be their own manager");
        await expect(setManagers(s, ctx(), a, { main: c })).rejects.toThrow("Cy already reports to Ann, so Ann can't report to Cy.");
        // A loop through an extra manager counts too.
        await expect(setManagers(s, ctx(), a, { main: null })).resolves.toBeUndefined();
        await expect(setManagers(s, ctx(), a, { main: b })).rejects.toThrow("already reports to");
        await expect(setManagers(s, ctx(), c, { main: b, extra: [{ managerId: b, authorities: ["plan"] }] })).rejects.toThrow("twice");
        await expect(setManagers(s, ctx(), c, { main: null, extra: [{ managerId: a, authorities: ["plan"] }] })).rejects.toThrow(
          "Choose a main manager",
        );
        await expect(setManagers(s, ctx(), c, { main: b, extra: [{ managerId: a, authorities: [] }] })).rejects.toThrow("Choose what each");
        await expect(setManagers(s, ctx(), c, { main: b, extra: [{ managerId: a, authorities: ["pay"] }] })).rejects.toThrow(
          "Choose what each",
        );
        await updatePerson(s, ctx(), a, { archived: true }, opts);
        await expect(setManagers(s, ctx(), c, { main: b, extra: [{ managerId: a, authorities: ["plan"] }] })).rejects.toThrow(
          "isn't in the list",
        );
        await expect(setManagers(s, ctx(), c, { main: "nobody" })).rejects.toThrow("isn't in the list");
      });
    });

    it("lists a team at any depth, optionally for one authority", async () => {
      await inA(async (s) => {
        const [top, mid, low, other] = [await person(s, "Top"), await person(s, "Mid"), await person(s, "Low"), await person(s, "Other")];
        await setManagers(s, ctx(), mid, { main: top });
        await setManagers(s, ctx(), low, { main: mid });
        await setManagers(s, ctx(), other, { main: mid, extra: [{ managerId: top, authorities: ["swaps"] }] });
        expect([...(await teamOf(s, top))].sort()).toEqual([low, mid, other].sort());
        expect([...(await teamOf(s, mid))].sort()).toEqual([low, other].sort());
        expect([...(await teamOf(s, low))]).toEqual([]);
        // An extra manager is over the team for the authorities listed only.
        expect([...(await teamOf(s, top, "swaps"))].sort()).toEqual([low, mid, other].sort());
        const helper = await person(s, "Helper");
        await setManagers(s, ctx(), helper, { main: mid, extra: [{ managerId: other, authorities: ["swaps"] }] });
        expect([...(await teamOf(s, other, "swaps"))]).toEqual([helper]);
        expect([...(await teamOf(s, other, "plan"))]).toEqual([]);
        expect((await allManagers(s)).get(low)?.[0]?.managerId).toBe(mid);
      });
    });

    it("moves reports up when their manager is archived, and undoes with the save", async () => {
      await inA(async (s) => {
        const [top, mid, low, extra] = [await person(s, "T2"), await person(s, "M2"), await person(s, "L2"), await person(s, "E2")];
        await setManagers(s, ctx(), mid, { main: top });
        await setManagers(s, ctx(), low, { main: mid, extra: [{ managerId: top, authorities: ["plan"] }] });
        await setManagers(s, ctx(), extra, { main: top, extra: [{ managerId: mid, authorities: ["timeoff"] }] });
        const batch = ctx();
        await updatePerson(s, batch, mid, { archived: true }, opts);
        // low had an extra row for top already: it is the main one now. extra's extra row for mid ended.
        expect(await managersOf(s, low)).toEqual([{ managerId: top, main: true, authorities: ["plan", "timeoff", "swaps", "timesheets"] }]);
        expect((await managersOf(s, extra)).map((m) => m.managerId)).toEqual([top]);
        await undoBatch(s, { ...ctx() }, batch.batchId);
        expect((await managersOf(s, low)).map((m) => m.managerId)).toEqual([mid, top]);
        expect((await managersOf(s, extra)).map((m) => m.managerId)).toEqual([top, mid]);
      });
    });

    it("moves reports to nobody when the archived person has no manager, and keeps businesses apart", async () => {
      await inA(async (s) => {
        const [boss, worker] = [await person(s, "Lone"), await person(s, "Worker")];
        await setManagers(s, ctx(), worker, { main: boss });
        expect(await passReportsUp(s, ctx(), boss)).toBe(1);
        expect(await managersOf(s, worker)).toEqual([]);
      });
      await withCompany(db, "b", async (s) => expect([...(await allManagers(s)).keys()]).toEqual([]));
    });
  });
}
