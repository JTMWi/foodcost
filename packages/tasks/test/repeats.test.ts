import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  createRepeat,
  createTask,
  dueOn,
  listRepeats,
  makeRepeatedTasks,
  removeRepeat,
  removeTask,
  updateRepeat,
  weekdayOf,
} from "../src/index.ts";
import { ctx, NOW, world } from "../../shifts/test/setup.ts";

/* NOW is Saturday 2 January 2027, 13:00 in Brussels. */
const rule = (over: Partial<Parameters<typeof dueOn>[0]> = {}) => ({
  repeat: "daily" as const,
  weekdays: [],
  monthDay: null,
  startsOn: "2027-01-01",
  until: null,
  ...over,
});

describe("when a rule is due", () => {
  it("finds the weekday of a date", () => {
    expect(weekdayOf("2027-01-04")).toBe("mon");
    expect(weekdayOf("2027-01-10")).toBe("sun");
  });
  it("makes a daily task every day from its first day to its last", () => {
    const r = rule({ until: "2027-01-05" });
    expect(dueOn(r, "2026-12-31")).toBe(false);
    expect(dueOn(r, "2027-01-01")).toBe(true);
    expect(dueOn(r, "2027-01-05")).toBe(true);
    expect(dueOn(r, "2027-01-06")).toBe(false);
  });
  it("makes a weekly task on its weekdays only", () => {
    const r = rule({ repeat: "weekly", weekdays: ["mon", "thu"] });
    expect(["2027-01-04", "2027-01-05", "2027-01-07", "2027-01-08"].map((d) => dueOn(r, d))).toEqual([true, false, true, false]);
  });
  it("makes a monthly task on its day of the month", () => {
    const r = rule({ repeat: "monthly", monthDay: 28 });
    expect(dueOn(r, "2027-02-28")).toBe(true);
    expect(dueOn(r, "2027-02-27")).toBe(false);
    expect(dueOn(r, "2027-03-28")).toBe(true);
  });
});

for (const target of TARGETS) {
  describe(`repeating tasks on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    beforeAll(async () => {
      ({ db, close } = await world(target));
    }, 60_000);
    afterAll(async () => close());
    const inA = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const ids: Record<string, string> = {};
    const day = (d: string) => async () =>
      await inA((s) =>
        s
          .selectFrom("task_assignments")
          .select(["task_id", "day", "start_min", "department", "staff_id", "shift_id"])
          .where("day", "=", d)
          .execute(),
      );

    it("refuses what makes no sense, with the field", async () => {
      await inA(async (s) => {
        ids.close = (await createTask(s, ctx(), "manager", { title: "Closing list", steps: ["Lock up"] })).id;
        const base = { taskId: ids.close, siteId: "main-a", repeat: "daily" };
        await expect(createRepeat(s, ctx(), { ...base, taskId: "nope" })).rejects.toMatchObject({ field: "taskId" });
        await expect(createRepeat(s, ctx(), { ...base, siteId: "nope" })).rejects.toMatchObject({ field: "siteId" });
        await expect(createRepeat(s, ctx(), { ...base, repeat: "yearly" })).rejects.toMatchObject({ field: "repeat" });
        await expect(createRepeat(s, ctx(), { ...base, repeat: "weekly", weekdays: [] })).rejects.toMatchObject({ field: "weekdays" });
        await expect(createRepeat(s, ctx(), { ...base, repeat: "weekly", weekdays: ["funday"] })).rejects.toMatchObject({
          field: "weekdays",
        });
        await expect(createRepeat(s, ctx(), { ...base, repeat: "monthly", monthDay: 31 })).rejects.toMatchObject({ field: "monthDay" });
        await expect(createRepeat(s, ctx(), { ...base, startsOn: "2027-01-05", until: "2027-01-01" })).rejects.toMatchObject({
          field: "until",
        });
        await expect(createRepeat(s, ctx(), { ...base, start: "25:00" })).rejects.toMatchObject({ field: "start" });
        expect(await listRepeats(s)).toEqual([]);
      });
    });

    it("makes today's and tomorrow's task once, at the rule's time, for the rule's department", async () => {
      await inA(async (s) => {
        ids.daily = await createRepeat(s, ctx(), {
          taskId: ids.close,
          siteId: "main-a",
          repeat: "daily",
          start: "23:00",
          department: "boh",
        });
        const [r] = await listRepeats(s);
        expect(r).toMatchObject({
          taskTitle: "Closing list",
          repeat: "daily",
          startMin: 1380,
          department: "boh",
          startsOn: "2027-01-02",
          lastMadeDay: null,
        });
        expect(await makeRepeatedTasks(s, ctx(), NOW)).toBe(2);
        // The same minute again, and a minute later, make nothing new.
        expect(await makeRepeatedTasks(s, ctx(), NOW)).toBe(0);
        expect(await makeRepeatedTasks(s, ctx(), NOW + 60_000)).toBe(0);
      });
      for (const d of ["2027-01-02", "2027-01-03"]) {
        expect(await day(d)()).toEqual([
          { task_id: ids.close, day: d, start_min: 1380, department: "boh", staff_id: null, shift_id: null },
        ]);
      }
      expect(await day("2027-01-04")()).toEqual([]);
    });

    it("moves on with the days, and never makes a day that has gone", async () => {
      await inA(async (s) => {
        // Four days later: only that day and the next are made, not the days between.
        expect(await makeRepeatedTasks(s, ctx(), NOW + 4 * 86_400_000)).toBe(2);
      });
      expect((await day("2027-01-04")()).length).toBe(0);
      expect((await day("2027-01-06")()).length).toBe(1);
      expect((await day("2027-01-07")()).length).toBe(1);
    });

    it("follows the weekdays and the day of the month, and stops after its last day", async () => {
      await inA(async (s) => {
        await removeRepeat(s, ctx(), ids.daily!);
        const mondays = await createRepeat(s, ctx(), {
          taskId: ids.close,
          siteId: "main-a",
          repeat: "weekly",
          weekdays: ["mon"],
          startsOn: "2027-01-01",
        });
        const monthly = await createRepeat(s, ctx(), {
          taskId: ids.close,
          siteId: "main-a",
          repeat: "monthly",
          monthDay: 10,
          startsOn: "2027-01-01",
          until: "2027-01-31",
        });
        // Saturday the 9th: tomorrow (Sunday the 10th) is the monthly day, Monday the 11th is not yet in view.
        expect(await makeRepeatedTasks(s, ctx(), Date.UTC(2027, 0, 9, 12))).toBe(1);
        expect(await makeRepeatedTasks(s, ctx(), Date.UTC(2027, 0, 10, 12))).toBe(1);
        expect((await listRepeats(s)).find((r) => r.id === mondays)!.lastMadeDay).toBe("2027-01-11");
        // The monthly rule ended on the 31st: February's 10th is not made.
        expect(await makeRepeatedTasks(s, ctx(), Date.UTC(2027, 1, 9, 12))).toBe(0);
        expect((await listRepeats(s)).find((r) => r.id === monthly)!.until).toBe("2027-01-31");
        await removeRepeat(s, ctx(), mondays);
        await removeRepeat(s, ctx(), monthly);
      });
    });

    it("edits a rule, makes nothing for an archived task, and a removed rule leaves the tasks it made", async () => {
      await inA(async (s) => {
        const id = await createRepeat(s, ctx(), { taskId: ids.close, siteId: "main-a", repeat: "daily", startsOn: "2027-03-01" });
        await updateRepeat(s, ctx(), id, {
          taskId: ids.close,
          siteId: "main-a",
          repeat: "weekly",
          weekdays: ["fri", "mon"],
          start: "08:30",
        });
        expect(await listRepeats(s)).toMatchObject([
          { id, repeat: "weekly", weekdays: ["mon", "fri"], startMin: 510, startsOn: "2027-01-02" },
        ]);
        await expect(updateRepeat(s, ctx(), "nope", { taskId: ids.close, siteId: "main-a", repeat: "daily" })).rejects.toThrow(/gone/);
        const before = (await s.selectFrom("task_assignments").select("id").execute()).length;
        await removeTask(s, ctx(), "manager", ids.close!);
        expect(await listRepeats(s)).toMatchObject([{ taskArchived: true }]);
        expect(await makeRepeatedTasks(s, ctx(), Date.UTC(2027, 0, 14, 12))).toBe(0);
        await removeRepeat(s, ctx(), id);
        expect((await s.selectFrom("task_assignments").select("id").execute()).length).toBe(before);
        expect(await listRepeats(s)).toEqual([]);
      });
    });
  });
}
