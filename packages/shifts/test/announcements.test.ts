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
  });
}
