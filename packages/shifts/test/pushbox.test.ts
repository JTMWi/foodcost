import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addSubscription, setNotifyChoices, setPushOn } from "@foodcost/push";
import {
  addShift,
  answerSwap,
  askTimeOff,
  decideTimeOff,
  declineSwap,
  firstName,
  offerShift,
  publish,
  removeShift,
  setMailSettings,
  takeSwap,
  updateShift,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/*
 * Notifications about the roster (ADR 0033, phase 1), worked by hand. Ann and Bob are cooks with a login and a phone;
 * Cy has a login and no phone. Week of Monday 4 January 2027 at Main.
 *   Ann: Mon 09:00-17:00 and Tue 10:00-14:00.  Bob: Mon 10:00-14:00.
 * What a phone shows on a locked screen has counts and days only: no time, no site, no note.
 */
const MON = "2027-01-04";
const TUE = "2027-01-05";
const WED = "2027-01-06";
const BY = { userId: "u1", country: "BE", today: "2027-01-02" };
const KEY = { p256dh: "BJ" + "A".repeat(85), auth: "A".repeat(22) };

for (const target of TARGETS) {
  describe(`notifications about the roster on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    /** What is in the queue, by person and then words: several rows of one moment have no order of their own. */
    const rows = async () =>
      (await a((s) => s.selectFrom("push_outbox").select(["id", "user_id", "kind", "title", "body", "url", "tag"]).execute())).sort(
        (x, y) => x.user_id.localeCompare(y.user_id) || x.body.localeCompare(y.body),
      );
    const seen = new Set<string>();
    /** The rows queued since the last look, without their ids. */
    const fresh = async () => {
      const out = (await rows()).filter((r) => !seen.has(r.id));
      for (const r of out) seen.add(r.id);
      return out.map(({ id: _id, ...rest }) => rest);
    };
    const shiftOf = (staffId: string, day: string) =>
      a(
        async (s) =>
          (await s.selectFrom("shifts").select("id").where("staff_id", "=", staffId).where("day", "=", day).executeTakeFirstOrThrow()).id,
      );
    const phone = (userId: string) =>
      a((s) =>
        addSubscription(
          s,
          userId,
          { endpoint: `https://fcm.googleapis.com/fcm/send/${userId}`, keys: KEY, app: "shifts", label: "Chrome on Android" },
          NOW,
        ),
      );

    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      for (const [staff, user] of [
        ["ann-a", "u-ann"],
        ["bob-a", "u-bob"],
        ["cy-a", "u-cy"],
      ] as const)
        await admin.kysely
          .updateTable("staff")
          .set({ user_id: user, email: `${user}@example.com` })
          .where("id", "=", staff)
          .execute();
      for (const [id, staff] of [
        ["c-ann", "ann-a"],
        ["c-bob", "bob-a"],
        ["c-cy", "cy-a"],
      ] as const)
        await contract(admin, { id, staff, type: "OTH", from: "2026-01-01" });
      for (const [id, staff] of [
        ["sp1", "ann-a"],
        ["sp2", "bob-a"],
        ["sp3", "cy-a"],
      ] as const)
        await admin.kysely.insertInto("staff_positions").values({ id, company_id: "a", staff_id: staff, position_id: "cook-a" }).execute();
    }, 60_000);
    afterAll(async () => close());

    it("queues nothing while the business has notifications off or the person has no phone", async () => {
      await phone("u-ann");
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: MON, start: "09:00", end: "17:00" }, NOW);
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW);
      });
      expect(await fresh()).toEqual([]);
      await a((s) => setPushOn(s, true));
      await phone("u-bob");
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "cy-a", positionId: "cook-a", day: WED, start: "09:00", end: "13:00" }, NOW);
        await publish(s, { siteId: "main-a", from: WED, to: WED }, { userId: "u1" }, NOW + 1);
      });
      // Cy has a login and no phone.
      expect(await fresh()).toEqual([]);
    });

    it("tells each person how many shifts are new, changed and taken off and the days, and nothing else", async () => {
      const annMon = await shiftOf("ann-a", MON);
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: TUE, start: "10:00", end: "14:00" }, NOW);
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", positionId: "cook-a", day: MON, start: "10:00", end: "14:00" }, NOW);
        await updateShift(s, ctx(), annMon, { start: "12:00", end: "20:00" }, "one");
        await publish(s, { siteId: "main-a", from: MON, to: TUE }, { userId: "u1" }, NOW + 2);
      });
      expect(await fresh()).toEqual([
        // Ann: Tuesday is new, Monday changed. Bob: one new shift on Monday.
        {
          user_id: "u-ann",
          kind: "published",
          title: "Your roster changed",
          body: "1 new shift, 1 changed shift. Mon 4 Jan to Tue 5 Jan.",
          url: "/shifts/#my",
          tag: "roster",
        },
        {
          user_id: "u-bob",
          kind: "published",
          title: "Your roster changed",
          body: "1 new shift. Mon 4 Jan.",
          url: "/shifts/#my",
          tag: "roster",
        },
      ]);
      // A shift taken off, for someone who switched this kind off on the phone: nothing; switched on again: told.
      await a((s) => setNotifyChoices(s, "u-bob", { push: { published: false } }));
      const bobMon = await shiftOf("bob-a", MON);
      await a(async (s) => {
        await removeShift(s, ctx(), bobMon);
        await publish(s, { siteId: "main-a", from: MON, to: MON }, { userId: "u1" }, NOW + 3);
      });
      expect(await fresh()).toEqual([]);
      await a((s) => setNotifyChoices(s, "u-bob", { push: { published: true } }));
      await a(async (s) => {
        await addShift(s, ctx(), { siteId: "main-a", staffId: "bob-a", positionId: "cook-a", day: WED, start: "10:00", end: "14:00" }, NOW);
        await publish(s, { siteId: "main-a", from: WED, to: WED }, { userId: "u1" }, NOW + 4);
      });
      expect((await fresh()).map((r) => [r.user_id, r.body])).toEqual([["u-bob", "1 new shift. Wed 6 Jan."]]);
    });

    it("tells the answer to days off with the days, and never what the manager wrote", async () => {
      await a(async (s) => {
        const one = await askTimeOff(s, ctx(), "ann-a", { from: "2027-01-11", to: "2027-01-13", note: "wedding" }, { now: NOW });
        await decideTimeOff(s, ctx(), one.id, { approve: false, answer: "We are short that week" }, NOW);
        const two = await askTimeOff(s, ctx(), "ann-a", { from: "2027-01-20" }, { now: NOW });
        await decideTimeOff(s, ctx(), two.id, { approve: true }, NOW + 1);
      });
      const got = await fresh();
      expect(got.map((r) => [r.user_id, r.kind, r.title, r.body])).toEqual([
        ["u-ann", "timeoff", "Days off not approved", "Mon 11 Jan to Wed 13 Jan."],
        ["u-ann", "timeoff", "Days off approved", "Wed 20 Jan."],
      ]);
      expect(JSON.stringify(got)).not.toMatch(/short|wedding/);
    });

    it("writes the notice in the language the person chose", async () => {
      await a((s) => s.insertInto("person_settings", { user_id: "u-ann", key: "app.language", value: "nl", updated_at: NOW }).execute());
      await a(async (s) => {
        const one = await askTimeOff(s, ctx(), "ann-a", { from: "2027-01-11", to: "2027-01-13" }, { now: NOW });
        await decideTimeOff(s, ctx(), one.id, { approve: true }, NOW);
      });
      const got = (await fresh()).filter((r) => r.user_id === "u-ann");
      expect(got.map((r) => [r.title, r.body])).toEqual([
        ["Verlof goedgekeurd", expect.stringMatching(/^\S+ 11 jan\.? tot \S+ 13 jan\.?\.$/)],
      ]);
      await a((s) => s.deleteFrom("person_settings").where("user_id", "=", "u-ann").execute());
    });

    it("tells the people in a swap, with a colleague's first name only", async () => {
      expect(firstName(" Ann  De Smet ")).toBe("Ann");
      expect(firstName("")).toBe("A colleague");
      await admin.kysely.updateTable("staff").set({ display_name: "Ann De Smet" }).where("id", "=", "ann-a").execute();
      const tue = await shiftOf("ann-a", TUE);
      // Ann offers Tuesday to Bob by name; Bob says no.
      await a(async (s) => {
        const offer = await offerShift(s, "ann-a", { shiftId: tue, toStaffId: "bob-a", note: "Dentist" }, NOW);
        await declineSwap(s, offer.id, "bob-a", NOW);
      });
      // Ann offers it to anyone (nobody is told); Bob says yes; the planner says no.
      await a(async (s) => {
        const offer = await offerShift(s, "ann-a", { shiftId: tue }, NOW + 1);
        await takeSwap(s, offer.id, "bob-a", NOW + 1);
        expect(await answerSwap(s, ctx(), offer.id, { approve: false, answer: "Bob has too many hours" }, BY, NOW + 2)).toEqual({
          approved: false,
        });
      });
      const got = await fresh();
      expect(got.map((r) => [r.user_id, r.body])).toEqual([
        ["u-ann", "Bob said no to your shift of Tue 5 Jan."],
        ["u-ann", "Bob said yes to your shift of Tue 5 Jan. Your manager still has to answer."],
        ["u-ann", "Your manager did not approve the swap of Tue 5 Jan. Nothing changed on the roster."],
        ["u-bob", "Ann offers you a shift on Tue 5 Jan."],
        ["u-bob", "Your manager did not approve the swap of Tue 5 Jan. Nothing changed on the roster."],
      ]);
      expect(got.every((r) => r.kind === "swap" && r.title === "Shift swap" && r.url === "/shifts/#my")).toBe(true);
      expect(JSON.stringify(got)).not.toMatch(/Dentist|hours|Smet|10:00/);
    });

    it("lets a person switch a kind of mail off for themselves, and leaves the phone as it was", async () => {
      await a((s) => setMailSettings(s, { enabled: true }, NOW));
      const mails = () => a((s) => s.selectFrom("mail_outbox").select(["to_email", "kind"]).orderBy("created_at").execute());
      await a((s) => setNotifyChoices(s, "u-ann", { mail: { timeoff: false } }));
      await a(async (s) => {
        const ask = await askTimeOff(s, ctx(), "ann-a", { from: "2027-02-01" }, { now: NOW });
        await decideTimeOff(s, ctx(), ask.id, { approve: true }, NOW + 5);
      });
      expect(await mails()).toEqual([]);
      expect((await fresh()).map((r) => r.body)).toEqual(["Mon 1 Feb."]);
      await a((s) => setNotifyChoices(s, "u-ann", { mail: { timeoff: true }, push: { timeoff: false } }));
      await a(async (s) => {
        const ask = await askTimeOff(s, ctx(), "ann-a", { from: "2027-02-02" }, { now: NOW });
        await decideTimeOff(s, ctx(), ask.id, { approve: true }, NOW + 6);
      });
      expect(await mails()).toEqual([{ to_email: "u-ann@example.com", kind: "timeoff" }]);
      expect(await fresh()).toEqual([]);
    });
  });
}
