import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InputError, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  archivePoint,
  closeIssue,
  correctReading,
  dayIn,
  dueNow,
  getSettings,
  listIssues,
  listPoints,
  listReadings,
  outsideLimits,
  pruneReadings,
  readingsTable,
  recordReading,
  savePoint,
  saveSettings,
} from "../src/index.ts";
import { world } from "./setup.ts";

const NOON = Date.UTC(2027, 0, 5, 11, 0); // 12:00 in Brussels
const HOUR = 3600_000;

describe("limits and days", () => {
  it("counts a reading outside the limits, and leaves an empty limit alone", () => {
    expect(outsideLimits(7, { minC: null, maxC: 7 })).toBe(false);
    expect(outsideLimits(7.1, { minC: null, maxC: 7 })).toBe(true);
    expect(outsideLimits(59, { minC: 60, maxC: null })).toBe(true);
    expect(outsideLimits(-100, { minC: null, maxC: null })).toBe(false);
  });
  it("finds the day on the site's own clock", () => {
    expect(dayIn(Date.UTC(2027, 0, 5, 23, 30), "Europe/Brussels")).toBe("2027-01-06");
    expect(dayIn(Date.UTC(2027, 0, 5, 23, 30), "UTC")).toBe("2027-01-05");
  });
});

for (const target of TARGETS) {
  describe(`temperature checks on ${target.name}`, () => {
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
    let fridge = "";
    let freezer = "";
    beforeAll(async () => {
      ({ db, close } = await world(target));
      fridge = await a((s) => savePoint(s, { siteId: "a-site", name: "Walk-in fridge", kind: "fridge", checksPerDay: 2 }, NOON));
      freezer = await a((s) => savePoint(s, { siteId: "a-site", name: "Freezer", kind: "freezer" }, NOON));
    });
    afterAll(async () => close());

    it("starts a kind with its limits and keeps names apart per site", async () => {
      const points = await a((s) => listPoints(s));
      expect(points.map((p) => [p.name, p.minC, p.maxC, p.checksPerDay])).toEqual([
        ["Walk-in fridge", null, 7, 2],
        ["Freezer", null, -18, 1],
      ]);
      await refused(a((s) => savePoint(s, { siteId: "a-site", name: "freezer", kind: "freezer" })));
      await refused(a((s) => savePoint(s, { siteId: "a-site", name: "X", kind: "oven" })));
      await refused(a((s) => savePoint(s, { siteId: "a-site", name: "Y", kind: "fridge", minC: 9, maxC: 3 })));
      await refused(a((s) => savePoint(s, { siteId: "b-site", name: "Z", kind: "fridge" })));
      expect(await b((s) => listPoints(s))).toEqual([]);
    });

    it("records a reading in the limits without an issue, and a resend is a no-op", async () => {
      const first = await a((s) => recordReading(s, { id: "r1", pointId: fridge, celsius: 4.24 }, { userId: "u1", source: "typed" }, NOON));
      expect(first).toMatchObject({ id: "r1", outOfRange: false, issueId: null, again: false });
      const again = await a((s) => recordReading(s, { id: "r1", pointId: fridge, celsius: 99 }, { userId: "u1", source: "typed" }, NOON));
      expect(again).toMatchObject({ id: "r1", again: true });
      const rows = await a((s) => listReadings(s, { pointId: fridge }));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ celsius: 4.2, day: "2027-01-05", source: "typed", outOfRange: false, previousCelsius: null });
    });

    it("opens an issue for a reading out of limit, and closes it only with words", async () => {
      const r = await a((s) =>
        recordReading(s, { pointId: freezer, celsius: -12 }, { userId: "u1", source: "sensor", deviceId: "d1" }, NOON),
      );
      expect(r.outOfRange).toBe(true);
      expect(r.issueId).toBeTruthy();
      expect(await a((s) => listIssues(s, { open: true }))).toHaveLength(1);
      await refused(a((s) => closeIssue(s, r.issueId!, "  ", "u1")));
      await a((s) => closeIssue(s, r.issueId!, "Door was open; moved the goods and called the engineer.", "u1", NOON + HOUR));
      expect(await a((s) => listIssues(s, { open: true }))).toHaveLength(0);
      const [issue] = await a((s) => listIssues(s));
      expect(issue).toMatchObject({ pointName: "Freezer", celsius: -12, closedBy: "u1" });
      const [reading] = await a((s) => listReadings(s, { pointId: freezer }));
      expect(reading).toMatchObject({ source: "sensor", deviceId: "d1" });
    });

    it("refuses nonsense and moments from the future or too long ago", async () => {
      const by = { userId: "u1", source: "typed" as const };
      await refused(a((s) => recordReading(s, { pointId: fridge, celsius: "warm" }, by, NOON)));
      await refused(a((s) => recordReading(s, { pointId: fridge, celsius: 500 }, by, NOON)));
      await refused(a((s) => recordReading(s, { pointId: "nope", celsius: 3 }, by, NOON)));
      await refused(a((s) => recordReading(s, { pointId: fridge, celsius: 3, at: NOON + 10 * 60_000 }, by, NOON)));
      await refused(a((s) => recordReading(s, { pointId: fridge, celsius: 3, at: NOON - 8 * 24 * HOUR }, by, NOON)));
      await refused(b((s) => recordReading(s, { pointId: fridge, celsius: 3 }, by, NOON)));
    });

    it("corrects a reading, keeps the first figure and opens an issue when it turns bad", async () => {
      await a((s) => correctReading(s, "r1", { celsius: 9 }, "u2", NOON + HOUR));
      await a((s) => correctReading(s, "r1", { celsius: 10 }, "u2", NOON + 2 * HOUR));
      const [r] = await a((s) => listReadings(s, { pointId: fridge }));
      expect(r).toMatchObject({ celsius: 10, previousCelsius: 4.2, outOfRange: true, editedBy: "u2" });
      const issues = await a((s) => listIssues(s, { open: true }));
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ pointName: "Walk-in fridge", celsius: 10 });
      await refused(a((s) => correctReading(s, "missing", { celsius: 3 }, "u2")));
    });

    it("says what is due today on the site's clock", async () => {
      const due = await a((s) => dueNow(s, "a-site", NOON + 3 * HOUR));
      const f = due.find((d) => d.point.id === fridge)!;
      expect(f).toMatchObject({ perDay: 2, doneToday: 1, due: true });
      await a((s) => recordReading(s, { pointId: fridge, celsius: 5 }, { userId: "u1", source: "typed" }, NOON + 3 * HOUR));
      const later = await a((s) => dueNow(s, "a-site", NOON + 3 * HOUR));
      expect(later.find((d) => d.point.id === fridge)).toMatchObject({ doneToday: 2, due: false });
      const tomorrow = await a((s) => dueNow(s, "a-site", NOON + 24 * HOUR));
      expect(tomorrow.find((d) => d.point.id === fridge)).toMatchObject({ doneToday: 0, due: true });
    });

    it("keeps the settings, and removes old readings but not their issues", async () => {
      expect(await a((s) => getSettings(s))).toEqual({ mode: "simple", keepMonths: null, keepMonthsNow: 6 });
      expect(await a((s) => saveSettings(s, { mode: "full" }))).toMatchObject({ mode: "full", keepMonthsNow: 24 });
      expect(await a((s) => saveSettings(s, { keepMonths: 3 }))).toMatchObject({ keepMonths: 3, keepMonthsNow: 3 });
      await refused(a((s) => saveSettings(s, { mode: "loud" })));
      await refused(a((s) => saveSettings(s, { keepMonths: 0 })));
      const before = (await a((s) => listIssues(s))).length;
      const removed = await a((s) => pruneReadings(s, NOON + 200 * 24 * HOUR));
      expect(removed).toBeGreaterThan(0);
      expect(await a((s) => listReadings(s))).toEqual([]);
      expect(await a((s) => listIssues(s))).toHaveLength(before);
      expect(await a((s) => saveSettings(s, { keepMonths: null }))).toMatchObject({ keepMonthsNow: 24 });
    });

    it("archives a place so nothing new is recorded on it, and lists it for the file", async () => {
      await a((s) => archivePoint(s, freezer, true, NOON));
      expect((await a((s) => listPoints(s))).map((p) => p.name)).toEqual(["Walk-in fridge"]);
      await refused(a((s) => recordReading(s, { pointId: freezer, celsius: -20 }, { userId: "u1", source: "typed" }, NOON)));
      const table = await a((s) => readingsTable(s));
      expect(table.columns.map(([, t]) => t)).toContain("Temperature (°C)");
    });
  });
}
