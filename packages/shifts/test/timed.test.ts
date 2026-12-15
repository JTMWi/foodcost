import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addSubscription, setPushOn, setReminder } from "@foodcost/push";
import {
  addShift,
  answerRequest,
  askForShift,
  clockAction,
  publish,
  queueNotClockedIn,
  queueShiftReminders,
  type ClockWatcher,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/*
 * Notifications that follow the clock (ADR 0033, phase 3), worked by hand. Main is in Brussels, one hour ahead of
 * UTC in January. Monday 4 January 2027:
 *   Ann 09:00-17:00 (starts 08:00 UTC), Bob 10:00-14:00 (starts 09:00 UTC), Cy 12:00-16:00 (starts 11:00 UTC).
 * Ann wants a reminder an hour before, Bob half an hour before; Cy wants one too but has no phone.
 * The late limit is the standard 5 minutes: Ann is late from 08:05 UTC, Bob from 09:05, Cy from 11:05.
 */
const MON = "2027-01-04";
const at = (hhmm: string) => Date.parse(`${MON}T${hhmm}:00Z`);
const KEY = { p256dh: "BJ" + "A".repeat(85), auth: "A".repeat(22) };
const everyone = { all: true, positions: [], sites: [] };
const WATCHERS: ClockWatcher[] = [
  { userId: "u-boss", reach: everyone },
  // Looks after the bar only: nothing about Main.
  { userId: "u-bar", reach: { all: false, positions: ["cook-a"], sites: ["bar-a"] } },
  // Corrects the clock without planning anyone: every site.
  { userId: "u-clerk", reach: { all: false, positions: [], sites: [] } },
  // Ann corrects the clock herself: she is never told that she is late.
  { userId: "u-ann", reach: everyone },
];

for (const target of TARGETS) {
  describe(`notifications that follow the clock on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const seen = new Set<string>();
    const fresh = async () => {
      const rows = await a((s) => s.selectFrom("push_outbox").select(["id", "user_id", "kind", "title", "body", "url"]).execute());
      const out = rows.filter((r) => !seen.has(r.id)).sort((x, y) => x.user_id.localeCompare(y.user_id) || x.body.localeCompare(y.body));
      for (const r of out) seen.add(r.id);
      return out.map(({ id: _id, ...rest }) => rest);
    };

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      for (const [staff, user] of [
        ["ann-a", "u-ann"],
        ["bob-a", "u-bob"],
        ["cy-a", "u-cy"],
      ] as const) {
        await admin.kysely.updateTable("staff").set({ user_id: user }).where("id", "=", staff).execute();
        await contract(admin, { id: `c-${staff}`, staff, type: "OTH", from: "2026-01-01" });
        await admin.kysely
          .insertInto("staff_positions")
          .values({ id: `sp-${staff}`, company_id: "a", staff_id: staff, position_id: "cook-a" })
          .execute();
      }
      await a(async (s) => {
        await setPushOn(s, true);
        for (const user of ["u-ann", "u-bob", "u-boss", "u-bar", "u-clerk"])
          await addSubscription(
            s,
            user,
            { endpoint: `https://fcm.googleapis.com/fcm/send/${user}`, keys: KEY, app: "shifts", label: "Chrome on Android" },
            NOW,
          );
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: MON, start: "09:00", end: "17:00" }, NOW);
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", positionId: "cook-a", day: MON, start: "10:00", end: "14:00" }, NOW);
        await addShift(s, ctx(), { siteId: "main-a", staffId: "cy-a", positionId: "cook-a", day: MON, start: "12:00", end: "16:00" }, NOW);
        // A fourth shift stays a draft: nobody was told, so nobody is reminded.
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW);
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", positionId: "cook-a", day: MON, start: "18:00", end: "20:00" }, NOW);
      });
      await fresh(); // what the publish told Ann and Bob
    }, 60_000);
    afterAll(async () => close());

    it("reminds nobody until they picked a reminder", async () => {
      expect(await a((s) => queueShiftReminders(s, at("07:30")))).toBe(0);
      await a(async (s) => {
        expect(await setReminder(s, "u-ann", 60, NOW)).toBe(60);
        expect(await setReminder(s, "u-bob", 30, NOW)).toBe(30);
        expect(await setReminder(s, "u-cy", 120, NOW)).toBe(120);
        await expect(setReminder(s, "u-bob", 45, NOW)).rejects.toThrow("Choose no reminder, or 30 minutes, 1 hour or 2 hours before.");
      });
    });

    it("reminds each person once, from as long before the start as they picked, and says how long, not the hour", async () => {
      // 06:59 UTC: 61 minutes before Ann's start. Nothing yet.
      expect(await a((s) => queueShiftReminders(s, at("06:59")))).toBe(0);
      // 07:00 UTC: an hour before Ann's. Bob's half hour starts at 08:30; Cy has no phone.
      expect(await a((s) => queueShiftReminders(s, at("07:00")))).toBe(1);
      expect(await fresh()).toEqual([
        { user_id: "u-ann", kind: "reminder", title: "Shift reminder", body: "Your shift starts in 1 hour.", url: "/shifts/#my" },
      ]);
      // A minute later: not a second time.
      expect(await a((s) => queueShiftReminders(s, at("07:01")))).toBe(0);
      // 08:40 UTC: the server looked late; Bob's shift starts in 20 minutes, and that is what it says.
      expect(await a((s) => queueShiftReminders(s, at("08:40")))).toBe(1);
      expect(await fresh()).toEqual([
        { user_id: "u-bob", kind: "reminder", title: "Shift reminder", body: "Your shift starts in 20 minutes.", url: "/shifts/#my" },
      ]);
      // Once a shift has started there is nothing to remind of; Bob's evening shift is a draft and stays silent.
      expect(await a((s) => queueShiftReminders(s, at("16:45")))).toBe(0);
      // Switched off again: no row is left.
      await a((s) => setReminder(s, "u-cy", 0, NOW));
      expect(await a((s) => s.selectFrom("person_settings").select("user_id").where("user_id", "=", "u-cy").execute())).toEqual([]);
    });

    it("says nothing about a missing clock-in in a business where nobody clocks in", async () => {
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("08:10")))).toBe(0);
    });

    it("tells who corrects the clock at that site that someone has not clocked in, after the late limit, once", async () => {
      // Bob clocks in at 08:58 UTC for his 10:00 shift: the business uses the clock, and Bob is in.
      await a((s) => clockAction(s, { staffId: "bob-a", userId: "u-bob", siteId: "main-a", source: "phone", action: "in" }, at("08:58")));
      // 08:04 UTC: Ann is 4 minutes late, under the limit of 5.
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("08:04")))).toBe(0);
      // 08:05 UTC: the boss and the clerk. Not the bar's watcher, not Ann herself.
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("08:05")))).toBe(2);
      const told = await fresh();
      expect(told.map((r) => r.user_id)).toEqual(["u-boss", "u-clerk"]);
      expect(told[0]).toEqual({
        user_id: "u-boss",
        kind: "notclocked",
        title: "Not clocked in",
        body: "Ann has not clocked in. Mon 4 Jan.",
        url: "/shifts/#clock",
      });
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("08:06")))).toBe(0);
      // 09:10 UTC: Bob is late by the roster but clocked in. Nothing. Nobody to tell: nothing either.
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("09:10")))).toBe(0);
      expect(await a((s) => queueNotClockedIn(s, [], at("11:10")))).toBe(0);
      // 11:40 UTC: Cy is 40 minutes late; a server that only looks now is past the half hour and says nothing.
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("11:40")))).toBe(0);
      // 11:10 UTC, within the half hour: Cy. Marked sick first, there is nothing to say.
      await admin.kysely
        .insertInto("shift_absences")
        .values({
          id: "abs-1",
          company_id: "a",
          staff_id: "cy-a",
          site_id: "main-a",
          shift_id: null,
          day: MON,
          start_min: 720,
          kind: "sick",
          note: null,
          marked_by: null,
          created_at: NOW,
        })
        .execute();
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("11:10")))).toBe(0);
      await admin.kysely.deleteFrom("shift_absences").where("id", "=", "abs-1").execute();
      // Ann corrects the clock too, and this time it is not about her: the boss, the clerk and Ann.
      expect(await a((s) => queueNotClockedIn(s, WATCHERS, at("11:10")))).toBe(3);
      const aboutCy = await fresh();
      expect(aboutCy.map((r) => r.user_id)).toEqual(["u-ann", "u-boss", "u-clerk"]);
      expect(new Set(aboutCy.map((r) => r.body))).toEqual(new Set(["Cy has not clocked in. Mon 4 Jan."]));
    });

    it("tells a person that they did not get an open shift, and leaves a yes to the publish", async () => {
      const TUE = "2027-01-05";
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", positionId: "cook-a", day: TUE, start: "09:00", end: "13:00", available: true }, NOW);
        await publish(s, { siteId: "main-a", from: TUE, to: TUE }, { userId: "u1" }, NOW);
      });
      const open = await a(
        async (s) =>
          (await s.selectFrom("shifts").select("id").where("day", "=", TUE).where("staff_id", "is", null).executeTakeFirstOrThrow()).id,
      );
      const ann = await a((s) => askForShift(s, ctx(), "ann-a", open, { today: "2027-01-02", now: NOW }));
      const bob = await a((s) => askForShift(s, ctx(), "bob-a", open, { today: "2027-01-02", now: NOW }));
      // Yes to Bob answers no to Ann: she is told; Bob hears it when the roster is published.
      await a((s) => answerRequest(s, ctx(), bob.id, { accept: true }, NOW));
      expect(await fresh()).toEqual([
        {
          user_id: "u-ann",
          kind: "published",
          title: "Open shift",
          body: "You did not get the open shift of Tue 5 Jan.",
          url: "/shifts/#my",
        },
      ]);
      expect(ann.id).not.toBe(bob.id);
    });
  });
}
