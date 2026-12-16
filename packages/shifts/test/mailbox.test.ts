import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  claimDue,
  mailSettings,
  markFailed,
  markSent,
  outboxFigures,
  publish,
  pruneOutbox,
  removeShift,
  queueMail,
  setMailOptOut,
  setMailSettings,
  updateShift,
} from "../src/index.ts";
import { ctx, NOW, world } from "./setup.ts";

/*
 * Mail about the roster (ADR 0025), worked by hand. Monday 4 January 2027: Ann has 09:00-17:00 at Main, Bob 10:00-14:00.
 * Both are told. Then Ann's shift moves to 12:00-20:00 and Bob's is taken off, and Cy (no address) gets a shift.
 */
const MON = "2027-01-04";
const MIN = 60_000;

for (const target of TARGETS) {
  describe(`mail about the roster on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const rows = () =>
      a((s) => s.selectFrom("mail_outbox").select(["to_email", "subject", "body", "status", "attempts"]).orderBy("to_email").execute());
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      for (const [id, email] of [
        ["ann-a", "Ann@Example.com "],
        ["bob-a", "bob@example.com"],
        ["gone-a", "gone@example.com"],
      ] as const)
        await admin.kysely.updateTable("staff").set({ email }).where("id", "=", id).execute();
    });
    afterAll(async () => close());

    it("queues nothing while mail is off, and defaults to on for each kind once it is switched on", async () => {
      expect(await a((s) => mailSettings(s))).toEqual({ enabled: false, published: true, timeoff: true, optOut: [] });
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", day: MON, start: "09:00", end: "17:00" }, NOW);
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", day: MON, start: "10:00", end: "14:00" }, NOW);
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW);
      });
      expect(await rows()).toEqual([]);
      expect(await a((s) => setMailSettings(s, { enabled: true }, NOW))).toMatchObject({ enabled: true, published: true, timeoff: true });
    });

    it("tells each person what is new, changed or taken off, in words, and skips people without an address or who opted out", async () => {
      await a(async (s) => {
        const ann = (await s.selectFrom("shifts").select("id").where("staff_id", "=", "ann-a").executeTakeFirstOrThrow()).id;
        const bob = (await s.selectFrom("shifts").select("id").where("staff_id", "=", "bob-a").executeTakeFirstOrThrow()).id;
        await updateShift(s, ctx(), ann, { start: "12:00", end: "20:00" }, "one");
        await removeShift(s, ctx(), bob);
      });
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "cy-a", day: MON, start: "09:00", end: "13:00" }, NOW);
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW + 1);
      });
      const got = await rows();
      expect(got.map((r) => r.to_email)).toEqual(["Ann@Example.com", "bob@example.com"]);
      expect(got[1]!.body).toContain("Taken off your roster:\n- Mon 4 Jan, 10:00–14:00 at main");
      expect(got[0]).toMatchObject({ subject: "Shifty: your roster changed", status: "queued", attempts: 0 });
      expect(got[0]!.body).toBe(
        [
          "Hello Ann,",
          "",
          "Changed shifts:",
          "- Mon 4 Jan, 12:00–20:00 at main (was Mon 4 Jan, 09:00–17:00 at main)",
          "",
          "You get this mail because your manager planned you in Shifty. Open the app to see your shifts and to stop these mails.",
        ].join("\n"),
      );
    });

    it("writes the mail in the language the person chose", async () => {
      await admin.kysely.updateTable("staff").set({ user_id: "u-ann" }).where("id", "=", "ann-a").execute();
      await a((s) => s.insertInto("person_settings", { user_id: "u-ann", key: "app.language", value: "nl", updated_at: NOW }).execute());
      await a(async (s) => {
        const id = (await s.selectFrom("shifts").select("id").where("staff_id", "=", "ann-a").executeTakeFirstOrThrow()).id;
        await updateShift(s, ctx(), id, { start: "11:00", end: "19:00" }, "one");
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW + 1_000);
      });
      const all = await a((s) =>
        s.selectFrom("mail_outbox").select(["to_email", "subject", "body"]).orderBy("created_at", "desc").execute(),
      );
      const mine = all.find((r) => r.to_email === "Ann@Example.com")!;
      expect(mine.subject).toContain("rooster");
      expect(mine.body.startsWith("Hallo Ann,")).toBe(true);
      expect(mine.body).toContain("Gewijzigde shifts:");
      await a((s) => s.deleteFrom("person_settings").where("user_id", "=", "u-ann").execute());
      await admin.kysely.updateTable("staff").set({ user_id: null }).where("id", "=", "ann-a").execute();
    });

    it("keeps one mail per key, and opting out and back in is remembered", async () => {
      const mail = { staffId: "ann-a", to: "ann@example.com", subject: "x", body: "y", kind: "test" as const, key: "same" };
      expect(await a((s) => queueMail(s, mail, NOW))).toBe(true);
      expect(await a((s) => queueMail(s, mail, NOW))).toBe(false);
      await a((s) => setMailOptOut(s, "ann-a", true, NOW));
      await a((s) => setMailOptOut(s, "ann-a", true, NOW));
      await a((s) => setMailOptOut(s, "bob-a", true, NOW));
      expect((await a((s) => mailSettings(s))).optOut).toEqual(["ann-a", "bob-a"]);
      await a((s) => setMailOptOut(s, "bob-a", false, NOW));
      expect((await a((s) => mailSettings(s))).optOut).toEqual(["ann-a"]);
      await a(async (s) => {
        await updateShift(
          s,
          ctx(),
          (await s.selectFrom("shifts").select("id").where("staff_id", "=", "ann-a").executeTakeFirstOrThrow()).id,
          { start: "13:00" },
          "one",
        );
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW + 2);
      });
      // Still the two from before (Ann, Bob): Ann opted out, so her new change queued nothing.
      expect((await rows()).filter((r) => r.subject.includes("roster"))).toHaveLength(2);
      await a((s) => setMailOptOut(s, "ann-a", false, NOW));
    });

    it("claims due mail once, tries again after 5 and then 30 minutes, gives up after the third try, and clears old rows", async () => {
      await a((s) => queueMail(s, { staffId: null, to: "z@example.com", subject: "z", body: "z", kind: "test", key: "z" }, NOW));
      const first = await a((s) => claimDue(s, NOW + 1));
      expect(first.map((m) => [m.to, m.attempts])).toContainEqual(["z@example.com", 1]);
      // Held while being sent: a second claim finds nothing of it.
      expect((await a((s) => claimDue(s, NOW + 2))).map((m) => m.to)).not.toContain("z@example.com");
      const z = first.find((m) => m.to === "z@example.com")!;
      expect(await a((s) => markFailed(s, z, "no\r\nroute", NOW + 3))).toBe("retry");
      expect((await a((s) => claimDue(s, NOW + 4 * MIN))).map((m) => m.to)).not.toContain("z@example.com");
      const second = (await a((s) => claimDue(s, NOW + 3 + 5 * MIN))).find((m) => m.to === "z@example.com")!;
      expect(second.attempts).toBe(2);
      expect(await a((s) => markFailed(s, second, "no", NOW + 3 + 5 * MIN))).toBe("retry");
      const third = (await a((s) => claimDue(s, NOW + 3 + 36 * MIN))).find((m) => m.to === "z@example.com")!;
      expect(third.attempts).toBe(3);
      expect(await a((s) => markFailed(s, third, "still no", NOW + 40 * MIN))).toBe("failed");
      const figures = await a((s) => outboxFigures(s, NOW + 41 * MIN));
      expect(figures.failed).toMatchObject([{ to: "z@example.com", error: "still no" }]);
      const sent = (await a((s) => claimDue(s, NOW + 60 * MIN)))[0];
      if (sent) await a((s) => markSent(s, sent.id, NOW + 61 * MIN));
      expect(await a((s) => pruneOutbox(s, NOW + 31 * 86_400_000))).toBeGreaterThan(0);
      expect(await rows()).toEqual([]);
    });
  });
}
