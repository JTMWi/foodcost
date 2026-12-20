import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addSubscription, setNotifyChoices, setPushOn } from "@foodcost/push";
import { listAnnouncements, postAnnouncement, removeAnnouncement } from "../src/index.ts";
import { NOW, world } from "./setup.ts";

/*
 * Announcements, worked by hand. NOW is Saturday 2 January 2027, noon UTC. Ann and Bob have a login and a phone, Cy a
 * login and no phone; the planner (u1) writes. With no last day an announcement is shown 7 days: until 9 January.
 */
const KEY = { p256dh: "BJ" + "A".repeat(85), auth: "A".repeat(22) };
const DAY = 86_400_000;
const BY = { userId: "u1", name: "Ines Planner" };

for (const target of TARGETS) {
  describe(`announcements on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const pushes = async () =>
      (await a((s) => s.selectFrom("push_outbox").select(["user_id", "kind", "title", "body", "url"]).execute())).sort((x, y) =>
        x.user_id.localeCompare(y.user_id),
      );

    beforeAll(async () => {
      let admin: Awaited<ReturnType<typeof world>>["admin"];
      ({ db, admin, close } = await world(target));
      for (const [staff, user] of [
        ["ann-a", "u-ann"],
        ["bob-a", "u-bob"],
        ["cy-a", "u-cy"],
      ] as const)
        await admin.kysely.updateTable("staff").set({ user_id: user }).where("id", "=", staff).execute();
      await a(async (s) => {
        await setPushOn(s, true);
        for (const userId of ["u-ann", "u-bob", "u1"])
          await addSubscription(
            s,
            userId,
            { endpoint: `https://fcm.googleapis.com/fcm/send/${userId}`, keys: KEY, app: "shifts", label: "Chrome on Android" },
            NOW,
          );
      });
    }, 60_000);
    afterAll(async () => close());

    it("refuses no words, too many words and a last day in the past", async () => {
      await expect(a((s) => postAnnouncement(s, { text: "   " }, BY, NOW))).rejects.toThrow("Write what you want to tell everyone.");
      await expect(a((s) => postAnnouncement(s, { text: "x".repeat(501) }, BY, NOW))).rejects.toThrow("Keep it under 500 characters.");
      await expect(a((s) => postAnnouncement(s, { text: "Hello", until: "2027-01-01" }, BY, NOW))).rejects.toThrow(
        "Choose today or a later day.",
      );
      await expect(a((s) => postAnnouncement(s, { text: "Hello", until: "soon" }, BY, NOW))).rejects.toThrow(
        "Choose the last day it is shown.",
      );
      expect(await a((s) => listAnnouncements(s, NOW))).toEqual([]);
    });

    it("shows it for seven days, and tells every phone but the writer's that there is one, never the words", async () => {
      const out = await a((s) => postAnnouncement(s, { text: "  The terrace opens on Friday.  " }, BY, NOW));
      // Ann and Bob have a phone; Cy has none; the planner wrote it.
      expect(out.told).toBe(2);
      expect(out.announcement).toEqual({
        id: out.announcement.id,
        text: "The terrace opens on Friday.",
        until: "2027-01-09",
        byName: "Ines Planner",
        at: NOW,
        team: false,
      });
      expect(await pushes()).toEqual(
        ["u-ann", "u-bob"].map((user_id) => ({
          user_id,
          kind: "news",
          title: "New announcement",
          body: "Open My shifts to read it.",
          url: "/shifts/#my",
        })),
      );
      // Still shown on its last day, gone the day after.
      expect((await a((s) => listAnnouncements(s, NOW + 7 * DAY))).map((x) => x.text)).toEqual(["The terrace opens on Friday."]);
      expect(await a((s) => listAnnouncements(s, NOW + 8 * DAY))).toEqual([]);
    });

    it("leaves out someone who switched announcements off, lists the newest first, and takes one away", async () => {
      await a((s) => setNotifyChoices(s, "u-bob", { push: { news: false } }));
      const second = await a((s) => postAnnouncement(s, { text: "Staff meal at 16:00 from Monday.", until: null }, BY, NOW + 1000));
      expect(second.told).toBe(1);
      expect(second.announcement.until).toBeNull();
      expect((await a((s) => listAnnouncements(s, NOW + 2000))).map((x) => x.text)).toEqual([
        "Staff meal at 16:00 from Monday.",
        "The terrace opens on Friday.",
      ]);
      // With no last day it stays until someone takes it away.
      expect((await a((s) => listAnnouncements(s, NOW + 60 * DAY))).map((x) => x.text)).toEqual(["Staff meal at 16:00 from Monday."]);
      expect(await a((s) => removeAnnouncement(s, second.announcement.id, NOW + 3000))).toBe(true);
      expect(await a((s) => removeAnnouncement(s, second.announcement.id, NOW + 4000))).toBe(false);
      expect((await a((s) => listAnnouncements(s, NOW + 5000))).map((x) => x.text)).toEqual(["The terrace opens on Friday."]);
    });

    it("tells a team only: its people read it and are notified, nobody else, and only its writer takes it away", async () => {
      // Ann leads Bob; Cy is outside. Ann has a login (u-ann) and Bob (u-bob) has a phone.
      await a((s) =>
        s
          .insertInto("staff_managers", {
            id: "m1",
            staff_id: "bob-a",
            manager_id: "ann-a",
            main: 1,
            authorities: '["plan","timeoff","swaps","timesheets"]',
            created_at: NOW,
          })
          .execute(),
      );
      await a((s) => s.deleteFrom("push_outbox").execute());
      await a((s) => setNotifyChoices(s, "u-bob", { push: { news: true } }));
      const ann = { userId: "u-ann", name: "Ann" };
      const none = a((s) => postAnnouncement(s, { text: "Hi", audience: "team" }, { userId: "u-cy", name: "Cy" }, NOW + 10_000));
      await expect(none).rejects.toThrow("Nobody reports to you yet");
      await expect(a((s) => postAnnouncement(s, { text: "Hi", audience: "mars" }, ann, NOW + 10_000))).rejects.toThrow(
        "Choose who to tell.",
      );
      const out = await a((s) => postAnnouncement(s, { text: "Prep list changed.", audience: "team", until: null }, ann, NOW + 10_000));
      expect(out.told).toBe(1);
      expect(out.announcement.team).toBe(true);
      expect((await pushes()).map((p) => p.user_id)).toEqual(["u-bob"]);
      const texts = async (userId: string) => (await a((s) => listAnnouncements(s, NOW + 20_000, { userId }))).map((x) => x.text);
      expect(await texts("u-bob")).toEqual(["Prep list changed.", "The terrace opens on Friday."]);
      expect(await texts("u-ann")).toEqual(["Prep list changed.", "The terrace opens on Friday."]);
      expect(await texts("u-cy")).toEqual(["The terrace opens on Friday."]);
      // The planners' list has everything.
      expect((await a((s) => listAnnouncements(s, NOW + 20_000))).length).toBe(2);
      // Only the one who wrote it takes a team announcement away that way.
      expect(await a((s) => removeAnnouncement(s, out.announcement.id, NOW + 30_000, { userId: "u-cy" }))).toBe(false);
      expect(await a((s) => removeAnnouncement(s, out.announcement.id, NOW + 30_000, { userId: "u-ann" }))).toBe(true);
    });
  });
}
