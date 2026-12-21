import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { listBatches, undoBatch, withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addContract,
  addPerson,
  addPosition,
  addSite,
  addUsualPositions,
  correctContract,
  currentContract,
  getPerson,
  linkLoginByEmail,
  listPeople,
  listPositions,
  listSites,
  removeContract,
  removePositions,
  todayOf,
  updatePerson,
  updatePosition,
  updateSite,
} from "../src/index.ts";

/* People, positions, contracts and sites: the base of shift planning (ADR 0017). */
const NOW = Date.UTC(2027, 0, 15, 12);
const TODAY = "2027-01-15";
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `p-${++n}`, now: NOW });
const opts = { today: TODAY, now: NOW };

describe("the contract that counts", () => {
  const c = (startsOn: string, endsOn: string | null) => ({ startsOn, endsOn });
  it("is today's, else the next, else the last", () => {
    const past = c("2026-01-01", "2026-06-30");
    const now = c("2026-07-01", null);
    const next = c("2027-03-01", null);
    expect(currentContract([now, past], TODAY)).toBe(now);
    expect(currentContract([next, past], TODAY)).toBe(next);
    expect(currentContract([c("2027-06-01", null), next, past], TODAY)).toBe(next);
    expect(currentContract([past], TODAY)).toBe(past);
    expect(currentContract([], TODAY)).toBeNull();
    // The first and the last day both count.
    expect(currentContract([c("2027-01-15", "2027-01-15")], TODAY)).not.toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`people and positions on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      let admin: Db;
      ({ db, admin, close } = await target.open());
      for (const id of ["a", "b"]) {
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
        await admin.kysely
          .insertInto("sites")
          .values({
            id: `main-${id}`,
            company_id: id,
            name: "Main",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            clock_rules: null,
            archived_at: null,
            created_at: 1,
          })
          .execute();
      }
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);

    it("keeps a list of positions per business", async () => {
      await inA(async (s) => {
        expect(await listPositions(s)).toEqual([]);
        expect((await addUsualPositions(s, ctx(), NOW)).map((p) => p.name)).toEqual(["Bartender", "Busser", "Cook", "Runner", "Server"]);
        // Asking again adds nothing.
        expect(await addUsualPositions(s, ctx(), NOW)).toHaveLength(5);
        await expect(addPosition(s, ctx(), { name: " cook " })).rejects.toThrow("There is already a position called cook.");
        await expect(addPosition(s, ctx(), { name: "" })).rejects.toThrow("Give it a name.");
        // A message with a value in it names its text and carries the value, so a screen can say it in its own language (ADR 0015).
        await expect(addPosition(s, ctx(), { name: "cook" })).rejects.toMatchObject({
          say: { key: "There is already a position called {{name}}.", values: { name: "cook" } },
        });
        // Every position has a colour from the start: its place in the order they were added, 1 to 10.
        expect((await listPositions(s)).map((p) => `${p.name} ${p.color}`)).toEqual([
          "Bartender 2",
          "Busser 5",
          "Cook 1",
          "Runner 4",
          "Server 3",
        ]);
        const host = await addPosition(s, ctx(), { name: "Host" }, NOW + 10);
        expect(host).toEqual({ id: host.id, name: "Host", archived: false, color: 6, people: 0 });
        // A colour that is chosen is kept; anything outside the set is refused.
        expect((await updatePosition(s, ctx(), host.id, { color: 9 })).color).toBe(9);
        for (const color of [0, 11, 2.5, "3"])
          await expect(updatePosition(s, ctx(), host.id, { color })).rejects.toThrow("Choose one of the colours.");
        expect((await updatePosition(s, ctx(), host.id, { name: "Host" })).color).toBe(9);
        expect((await updatePosition(s, ctx(), host.id, { name: "Hostess" })).name).toBe("Hostess");
        await expect(updatePosition(s, ctx(), host.id, { name: "Cook" })).rejects.toThrow(/already a position called Cook/);
        expect((await updatePosition(s, ctx(), host.id, { archived: true }, NOW)).archived).toBe(true);
        expect((await listPositions(s)).map((p) => p.name)).not.toContain("Hostess");
        // The same name again brings the archived one back instead of making a second.
        expect((await addPosition(s, ctx(), { name: "hostess" })).id).toBe(host.id);
        expect((await listPositions(s, { archived: true })).filter((p) => p.name.toLowerCase() === "hostess")).toHaveLength(1);
        await expect(updatePosition(s, ctx(), "nope", { name: "X" })).rejects.toThrow(/doesn't exist any more/);
      });
      expect(await withCompany(db, "b", (s) => listPositions(s))).toEqual([]);
    });

    it("refuses a phone number that is not one", async () => {
      await inA(async (s) => {
        for (const bad of ["abc", "12", "0470 12 34 5x", "+++32470123456"]) {
          await expect(addPerson(s, ctx(), { name: "Bo", phone: bad }, opts), bad).rejects.toThrow(/doesn't look like a phone number/);
        }
      });
    });

    it("adds a person with what they can do, and changes only what is named", async () => {
      await inA(async (s) => {
        const positions = await listPositions(s);
        const id = (name: string) => positions.find((p) => p.name === name)!.id;
        const ana = await addPerson(
          s,
          ctx(),
          {
            name: "  Ana  Peeters ",
            email: "ana@example.com",
            phone: "0470 12 34 56",
            birthDate: "2004-05-17",
            positionIds: [id("Cook"), id("Runner")],
          },
          opts,
        );
        expect(await getPerson(s, ana, { withContracts: false, today: TODAY })).toEqual({
          id: ana,
          name: "Ana Peeters",
          legalName: null,
          email: "ana@example.com",
          phone: "0470 12 34 56",
          birthDate: "2004-05-17",
          userId: null,
          archived: false,
          positionIds: [id("Cook"), id("Runner")],
        });
        expect((await listPositions(s)).find((p) => p.name === "Cook")!.people).toBe(1);

        await updatePerson(s, ctx(), ana, { phone: "", positionIds: [id("Runner"), id("Server")] }, opts);
        const after = await getPerson(s, ana, { withContracts: false, today: TODAY });
        expect([after.name, after.email, after.phone]).toEqual(["Ana Peeters", "ana@example.com", null]);
        expect(after.positionIds).toEqual([id("Runner"), id("Server")]);
        // Runner was kept as it was: the save wrote the person, took Cook away and added Server.
        const [save] = await listBatches(s, { limit: 1 });
        expect(save!.changes).toBe(3);

        // An archived position stays on the person, out of sight, and comes back with it.
        await updatePosition(s, ctx(), id("Runner"), { archived: true }, NOW);
        expect((await getPerson(s, ana, { withContracts: false, today: TODAY })).positionIds).toEqual([id("Server")]);
        await updatePerson(s, ctx(), ana, { positionIds: [id("Server")] }, opts);
        await updatePosition(s, ctx(), id("Runner"), { archived: false });
        expect((await getPerson(s, ana, { withContracts: false, today: TODAY })).positionIds).toEqual([id("Runner"), id("Server")]);

        await expect(addPerson(s, ctx(), { name: "" }, opts)).rejects.toThrow("Give it a name.");
        await expect(addPerson(s, ctx(), { name: "Bo", email: "bo at example" }, opts)).rejects.toThrow(/email address/);
        await expect(addPerson(s, ctx(), { name: "Bo", birthDate: "2027-02-01" }, opts)).rejects.toThrow(/in the past/);
        await expect(addPerson(s, ctx(), { name: "Bo", birthDate: "2004-02-30" }, opts)).rejects.toThrow("Use a date like 2027-01-31.");
        await expect(addPerson(s, ctx(), { name: "Bo", positionIds: ["nope"] }, opts)).rejects.toThrow(/isn't in the list any more/);
        await expect(addPerson(s, ctx(), { name: "Bo", positionIds: "cook" }, opts)).rejects.toThrow("Choose positions from the list.");
        await expect(updatePerson(s, ctx(), "nope", { name: "X" }, opts)).rejects.toThrow(/isn't in the list any more/);
      });
    });

    it("gives a login to one person only, and archives instead of deleting", async () => {
      await inA(async (s) => {
        const [ana] = await listPeople(s, { withContracts: false, today: TODAY });
        await updatePerson(s, ctx(), ana!.id, { userId: "user-1" }, opts);
        await expect(addPerson(s, ctx(), { name: "Twin", userId: "user-1" }, opts)).rejects.toThrow(
          "That login already belongs to Ana Peeters. A login goes with one person.",
        );
        const bo = await addPerson(s, ctx(), { name: "Bo" }, opts);
        await expect(updatePerson(s, ctx(), bo, { userId: "user-1" }, opts)).rejects.toThrow(/already belongs to Ana/);
        // Saving Ana again with her own login is fine, and "" unlinks it.
        await updatePerson(s, ctx(), ana!.id, { userId: "user-1", name: "Ana P." }, opts);
        await updatePerson(s, ctx(), ana!.id, { userId: "" }, opts);
        expect((await getPerson(s, ana!.id, { withContracts: false, today: TODAY })).userId).toBeNull();

        await updatePerson(s, ctx(), bo, { archived: true }, opts);
        expect((await listPeople(s, { withContracts: false, today: TODAY })).map((p) => p.name)).toEqual(["Ana P."]);
        expect((await listPeople(s, { withContracts: false, today: TODAY, archived: true })).map((p) => [p.name, p.archived])).toEqual([
          ["Ana P.", false],
          ["Bo", true],
        ]);
        await updatePerson(s, ctx(), bo, { archived: false }, opts);
        expect(await listPeople(s, { withContracts: false, today: TODAY })).toHaveLength(2);
      });
      expect(await withCompany(db, "b", (s) => listPeople(s, { withContracts: true, today: TODAY }))).toEqual([]);
    });

    it("keeps contracts by date: new terms end the ones before, and nothing overlaps", async () => {
      await inA(async (s) => {
        const ana = (await listPeople(s, { withContracts: false, today: TODAY })).find((p) => p.name === "Ana P.")!.id;
        const student = await addContract(
          s,
          ctx(),
          ana,
          { kind: "student", startsOn: "2026-09-01", endsOn: "2027-06-30", weeklyHours: 12.5, siteId: "main-a", variableRoster: true },
          NOW,
        );
        let person = await getPerson(s, ana, { withContracts: true, today: TODAY });
        expect(person.contracts).toEqual([
          {
            id: student,
            kind: "student",
            startsOn: "2026-09-01",
            endsOn: "2027-06-30",
            // 12.5 hours are kept as 750 minutes.
            weeklyHours: 12.5,
            hourlyWageCents: null,
            siteId: "main-a",
            variableRoster: true,
            written: true,
            viaAgency: false,
          },
        ]);
        expect(person.contract).toEqual(person.contracts![0]);
        const stored = await s.selectFrom("employment_contracts").selectAll().where("id", "=", student).executeTakeFirstOrThrow();
        expect([stored.worker_type, stored.weekly_minutes, stored.hourly_wage_cents, stored.joint_committee]).toEqual([
          "STU",
          750,
          null,
          null,
        ]);

        // An hourly wage is kept in cents and read back in cents; nonsense is refused with the field named.
        await correctContract(s, ctx(), ana, student, {
          kind: "student",
          startsOn: "2026-09-01",
          endsOn: "2027-06-30",
          weeklyHours: 12.5,
          siteId: "main-a",
          variableRoster: true,
          hourlyWage: 14.555,
        });
        expect((await getPerson(s, ana, { withContracts: true, today: TODAY })).contracts![0]!.hourlyWageCents).toBe(1456);
        for (const bad of [-1, 0, "abc", 5000])
          await expect(
            correctContract(s, ctx(), ana, student, { kind: "student", startsOn: "2026-09-01", hourlyWage: bad }),
          ).rejects.toMatchObject({ field: "hourlyWage" });
        // A manager's list carries no contract and so no wage.
        expect((await listPeople(s, { withContracts: false, today: TODAY })).every((p) => p.contract === undefined)).toBe(true);
        await correctContract(s, ctx(), ana, student, {
          kind: "student",
          startsOn: "2026-09-01",
          endsOn: "2027-06-30",
          weeklyHours: 12.5,
          siteId: "main-a",
          variableRoster: true,
          hourlyWage: "",
        });

        // New terms from 1 February: the student contract ends on 31 January.
        const flexi = await addContract(s, ctx(), ana, { kind: "flexi", startsOn: "2027-02-01", written: false, viaAgency: true }, NOW);
        person = await getPerson(s, ana, { withContracts: true, today: TODAY });
        expect(person.contracts!.map((c) => [c.kind, c.startsOn, c.endsOn, c.written, c.viaAgency, c.weeklyHours])).toEqual([
          ["flexi", "2027-02-01", null, false, true, null],
          ["student", "2026-09-01", "2027-01-31", true, false, 12.5],
        ]);
        // Today is 15 January: the student contract still counts.
        expect(person.contract!.kind).toBe("student");
        expect((await getPerson(s, ana, { withContracts: true, today: "2027-02-01" })).contract!.kind).toBe("flexi");
        // One save: the old contract's end and the new contract.
        expect((await listBatches(s, { limit: 1 }))[0]!.changes).toBe(2);

        await expect(addContract(s, ctx(), ana, { kind: "extra", startsOn: "2027-01-20" })).rejects.toThrow(
          /already has a contract from 2027-02-01/,
        );
        await expect(
          correctContract(s, ctx(), ana, student, { kind: "student", startsOn: "2026-09-01", endsOn: "2027-02-01" }),
        ).rejects.toThrow(/runs into the contract from 2027-02-01/);
        // Only a flexi-job may be oral: "written: false" on another kind is kept as written.
        await correctContract(s, ctx(), ana, student, {
          kind: "fixed",
          startsOn: "2026-09-01",
          endsOn: "2027-01-31",
          weeklyHours: 38,
          written: false,
        });
        const fixed = (await getPerson(s, ana, { withContracts: true, today: TODAY })).contract!;
        expect([fixed.kind, fixed.weeklyHours, fixed.written, fixed.siteId, fixed.variableRoster]).toEqual([
          "fixed",
          38,
          true,
          null,
          false,
        ]);

        await removeContract(s, ctx(), ana, flexi);
        expect((await getPerson(s, ana, { withContracts: true, today: TODAY })).contracts).toHaveLength(1);
        // Undo brings it back.
        await undoBatch(s, ctx(), (await listBatches(s, { limit: 1 }))[0]!.batchId);
        expect((await getPerson(s, ana, { withContracts: true, today: TODAY })).contracts).toHaveLength(2);

        const bad = (input: object) => addContract(s, ctx(), ana, input);
        await expect(bad({ startsOn: "2028-01-01" })).rejects.toThrow(/Choose the kind of contract/);
        await expect(bad({ kind: "OTH", startsOn: "2028-01-01" })).rejects.toThrow(/Choose the kind of contract/);
        await expect(bad({ kind: "extra" })).rejects.toThrow("Enter the contract start date.");
        await expect(bad({ kind: "extra", startsOn: "2028-01-02", endsOn: "2028-01-01" })).rejects.toThrow(
          /can't be before the start date/,
        );
        await expect(bad({ kind: "fixed", startsOn: "2028-01-01", weeklyHours: 61 })).rejects.toThrow(/at most 60/);
        await expect(bad({ kind: "fixed", startsOn: "2028-01-01", weeklyHours: "38" })).rejects.toThrow(/at most 60/);
        await expect(bad({ kind: "fixed", startsOn: "2028-01-01", siteId: "main-b" })).rejects.toThrow(/site isn't in the list/);
        await expect(bad({ kind: "fixed", startsOn: "2028-01-01", viaAgency: "yes" })).rejects.toThrow("Choose yes or no.");
        await expect(addContract(s, ctx(), "nope", { kind: "extra", startsOn: "2028-01-01" })).rejects.toThrow(
          /isn't in the list any more/,
        );
        await expect(removeContract(s, ctx(), ana, "nope")).rejects.toThrow(/isn't there any more/);
        // Without HR access the answer carries no contract at all.
        const plain = await getPerson(s, ana, { withContracts: false, today: TODAY });
        expect("contract" in plain || "contracts" in plain).toBe(false);
      });
    });

    it("adds, changes and archives sites, with opening hours", async () => {
      await inA(async (s) => {
        expect(await todayOf(s, Date.UTC(2027, 0, 15, 23, 30))).toBe("2027-01-16");
        const bar = await addSite(
          s,
          ctx(),
          { name: "Bar", establishmentNumber: " 2.345.678.901 ", hours: { fri: "17-2", sat: "17-2" } },
          NOW,
        );
        expect(bar).toMatchObject({
          name: "Bar",
          timeZone: "Europe/Brussels",
          establishmentNumber: "2.345.678.901",
          archived: false,
          hours: { mon: "", fri: "17:00-02:00", sat: "17:00-02:00" },
        });
        // What the food costing side reads on a site is filled in as for the first site.
        const row = await s.selectFrom("sites").selectAll().where("id", "=", bar.id).executeTakeFirstOrThrow();
        expect([row.fiscal_mode, row.till_cash, row.business_day_starts_minute, row.has_registered_till]).toEqual(["none", 1, 300, 0]);

        await expect(addSite(s, ctx(), { name: "main" })).rejects.toThrow("There is already a site called main.");
        await expect(addSite(s, ctx(), { name: "Shed", timeZone: "Brussels" })).rejects.toThrow(/Choose a time zone/);
        await expect(addSite(s, ctx(), { name: "Shed", hours: { mon: "late" } })).rejects.toThrow(/isn't a period/);

        const changed = await updateSite(s, ctx(), bar.id, { hours: { fri: "", sun: "12-18" }, timeZone: "Europe/Amsterdam" });
        expect(changed.hours).toMatchObject({ fri: "", sat: "17:00-02:00", sun: "12:00-18:00" });
        expect(changed.timeZone).toBe("Europe/Amsterdam");
        expect((await updateSite(s, ctx(), bar.id, { establishmentNumber: "" })).establishmentNumber).toBeNull();
        // Staff see each other's shifts at a site unless it is switched off there.
        expect(bar.staffSeeColleagues).toBe(true);
        expect((await updateSite(s, ctx(), bar.id, { staffSeeColleagues: false })).staffSeeColleagues).toBe(false);
        expect((await updateSite(s, ctx(), bar.id, { name: "Bar" })).staffSeeColleagues).toBe(false);
        expect((await updateSite(s, ctx(), bar.id, { staffSeeColleagues: true })).staffSeeColleagues).toBe(true);
        await expect(updateSite(s, ctx(), bar.id, { staffSeeColleagues: "no" })).rejects.toThrow("Choose yes or no.");
        expect((await addSite(s, ctx(), { name: "Quiet room", staffSeeColleagues: false }, NOW)).staffSeeColleagues).toBe(false);
        await updateSite(s, ctx(), (await listSites(s)).find((x) => x.name === "Quiet room")!.id, { archived: true }, NOW);

        expect((await updateSite(s, ctx(), bar.id, { archived: true }, NOW)).archived).toBe(true);
        expect((await listSites(s)).map((x) => x.name)).toEqual(["Main"]);
        expect((await listSites(s, { archived: true })).map((x) => x.name).sort()).toEqual(["Bar", "Main", "Quiet room"]);
        await expect(updateSite(s, ctx(), "main-a", { archived: true })).rejects.toThrow(
          "This is the only site. A business keeps at least one.",
        );
        expect((await updateSite(s, ctx(), bar.id, { archived: false })).archived).toBe(false);
        await expect(updateSite(s, ctx(), "main-b", { name: "Theirs" })).rejects.toThrow(/doesn't exist any more/);
      });
    });

    it("won't hide stock with a site", async () => {
      await inA(async (s) => {
        const [, bar] = await listSites(s);
        await s
          .insertInto("stock_locations", {
            id: "loc1",
            site_id: bar!.id,
            name: "Cellar",
            name_key: "cellar",
            position: 0,
            archived_at: null,
            created_at: NOW,
          })
          .execute();
        await expect(updateSite(s, ctx(), bar!.id, { archived: true })).rejects.toThrow(
          "Bar still has 1 stock place. Remove them under Stock first, so no stock is hidden with the site.",
        );
      });
    });

    it("deletes the positions chosen, and archives the ones still in use instead", async () => {
      await inA(async (s) => {
        const add = async (name: string) => (await addPosition(s, ctx(), { name }, NOW)).id;
        const [unused, alsoUnused, onAPerson, onAShift, onceTold, wasArchived] = [
          await add("Dishwasher"),
          await add("Barista"),
          await add("Sommelier"),
          await add("Porter"),
          await add("Greeter"),
          await add("Valet"),
        ];
        await updatePosition(s, ctx(), wasArchived!, { archived: true }, NOW);
        await addPerson(s, ctx(), { name: "Zed", positionIds: [onAPerson] }, { now: NOW, today: "2027-01-15" });
        const shift = {
          site_id: "main-a",
          staff_id: null,
          day: "2027-01-04",
          start_min: 540,
          end_min: 720,
          break_min: 0,
          note: null,
          series_id: null,
          removed: 0,
          created_at: NOW,
        };
        await s.insertInto("shifts", { ...shift, id: "sh1", position_id: onAShift!, told: null }).execute();
        // Staff were told this shift was for a Greeter; the planners have since taken the position off it.
        await s
          .insertInto("shifts", {
            ...shift,
            id: "sh2",
            position_id: null,
            told: JSON.stringify({ positionId: onceTold, day: "2027-01-04" }),
          })
          .execute();

        await expect(removePositions(s, ctx(), {})).rejects.toThrow("Choose the positions to delete.");
        await expect(removePositions(s, ctx(), { ids: [] })).rejects.toThrow("Choose the positions to delete.");
        await expect(removePositions(s, ctx(), { ids: [7] })).rejects.toThrow("Choose the positions to delete.");
        await expect(removePositions(s, ctx(), { ids: ["nope"] })).rejects.toThrow("aren't in the list any more");
        await expect(removePositions(s, ctx(), { ids: Array.from({ length: 201 }, (_, i) => `p${i}`) })).rejects.toThrow("at most 200");

        const how = ctx();
        const done = await removePositions(
          s,
          how,
          { ids: [unused, alsoUnused, onAPerson, onAShift, onceTold, wasArchived, unused, "nope"] },
          NOW + 1,
        );
        // Valet was archived and nothing names it, so it goes too. Names come back in order.
        expect(done).toEqual({ deleted: ["Barista", "Dishwasher", "Valet"], archived: ["Greeter", "Porter", "Sommelier"] });
        const left = await listPositions(s, { archived: true });
        const state = (name: string) => left.find((p) => p.name === name)?.archived;
        expect(["Barista", "Dishwasher", "Valet"].map(state)).toEqual([undefined, undefined, undefined]);
        expect(["Greeter", "Porter", "Sommelier"].map(state)).toEqual([true, true, true]);
        // Zed keeps the position, and the shift keeps it.
        expect(left.find((p) => p.name === "Sommelier")!.people).toBe(1);
        expect((await s.selectFrom("shifts").select("position_id").where("id", "=", "sh1").executeTakeFirstOrThrow()).position_id).toBe(
          onAShift,
        );

        // One save, one undo: everything is as it was.
        await undoBatch(s, ctx(), how.batchId);
        const back = await listPositions(s, { archived: true });
        expect(["Barista", "Dishwasher", "Greeter", "Porter", "Sommelier"].map((n) => back.find((p) => p.name === n)?.archived)).toEqual([
          false,
          false,
          false,
          false,
          false,
        ]);
        expect(back.find((p) => p.name === "Valet")?.archived).toBe(true);
        await s.deleteFrom("shifts").where("id", "in", ["sh1", "sh2"]).execute();
      });
      // Another business's positions can't be named.
      await expect(withCompany(db, "b", (s) => removePositions(s, ctx(), { ids: ["nope"] }))).rejects.toThrow(
        "aren't in the list any more",
      );
    });

    it("links a login to the one person with its email, and only when that is clear", async () => {
      const a = await inA((s) => addPerson(s, ctx(), { name: "Lena", email: "Lena@Example.com" }, opts));
      await inA((s) => addPerson(s, ctx(), { name: "Twin 1", email: "twin@example.com" }, opts));
      await inA((s) => addPerson(s, ctx(), { name: "Twin 2", email: "twin@example.com" }, opts));
      // two people share the address: nothing is guessed
      expect(await inA((s) => linkLoginByEmail(s, ctx(), { userId: "u-twin", email: "twin@example.com" }))).toBeNull();
      expect(await inA((s) => linkLoginByEmail(s, ctx(), { userId: "u-none", email: "nobody@example.com" }))).toBeNull();
      expect(await inA((s) => linkLoginByEmail(s, ctx(), { userId: "u-lena", email: "lena@example.COM" }))).toBe(a);
      expect((await inA((s) => getPerson(s, a, { withContracts: false, today: TODAY }))).userId).toBe("u-lena");
      // already linked: a second look changes nothing
      expect(await inA((s) => linkLoginByEmail(s, ctx(), { userId: "u-lena", email: "lena@example.com" }))).toBeNull();
    });
  });
}
