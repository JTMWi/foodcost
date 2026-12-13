import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addShift,
  answerSwap,
  declineSwap,
  mySwaps,
  momentOf,
  offerShift,
  publish,
  swapsToAnswer,
  takeSwap,
  withdrawSwap,
} from "../src/index.ts";
import { contract, ctx, NOW, world } from "./setup.ts";

/*
 * Swaps, worked by hand (Brussels, UTC+1). Today is Saturday 2 January 2027. Ann and Bob cook, Cy serves.
 *   Ann: Tue 5 Jan 10:00-14:00 (cook).  Bob: Wed 6 Jan 10:00-14:00 (cook), and Tue 5 Jan 12:00-16:00 (cook, added later).
 *   Cy: Tue 5 Jan 11:00-15:00 (server).
 */
const TODAY = "2027-01-02";
const TUE = "2027-01-05";
const WED = "2027-01-06";
const BY = { userId: "u1", country: "BE", today: TODAY };

for (const target of TARGETS) {
  describe(`shift swaps on ${target.name}`, () => {
    let db: Db;
    let admin: Awaited<ReturnType<typeof world>>["admin"];
    let close: () => Promise<void>;
    const ids = {} as Record<"ann" | "bob" | "cy" | "bobTue", string>;
    const a = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const owner = (shiftId: string) =>
      a(async (s) => (await s.selectFrom("shifts").select("staff_id").where("id", "=", shiftId).executeTakeFirstOrThrow()).staff_id);
    const told = (shiftId: string) =>
      a(
        async (s) =>
          JSON.parse((await s.selectFrom("shifts").select("told").where("id", "=", shiftId).executeTakeFirstOrThrow()).told!).staffId as
            string | null,
      );
    const publishes = () =>
      a(async (s) => (await s.selectFrom("events").select("id").where("type", "=", "roster.published").execute()).length);
    beforeAll(async () => {
      ({ db, admin, close } = await world(target));
      for (const [id, staff, type] of [
        ["c-ann", "ann-a", "OTH"],
        ["c-bob", "bob-a", "OTH"],
        ["c-cy", "cy-a", "OTH"],
      ] as const)
        await contract(admin, { id, staff, type, from: "2026-01-01" });
      for (const [id, staff, position] of [
        ["sp1", "ann-a", "cook-a"],
        ["sp2", "bob-a", "cook-a"],
        ["sp3", "cy-a", "server-a"],
      ] as const)
        await admin.kysely.insertInto("staff_positions").values({ id, company_id: "a", staff_id: staff, position_id: position }).execute();
      await a(async (s) => {
        const add = async (staffId: string, positionId: string, day: string, start: string, end: string) =>
          (await addShift(s, ctx(), { siteId: "main-a", staffId, positionId, day, start, end }, NOW)).shift.id;
        ids.ann = await add("ann-a", "cook-a", TUE, "10:00", "14:00");
        ids.bob = await add("bob-a", "cook-a", WED, "10:00", "14:00");
        ids.cy = await add("cy-a", "server-a", TUE, "11:00", "15:00");
        await publish(s, { siteId: "main-a", from: TUE, to: WED }, { userId: "u1" }, NOW);
      });
    }, 60_000);
    afterAll(async () => close());

    it("offers only a shift the person was told is theirs, and one that has not started", async () => {
      await a(async (s) => {
        await expect(offerShift(s, "ann-a", { shiftId: ids.bob }, NOW)).rejects.toThrow("isn't one of your shifts");
        // Tuesday 10:00 in Brussels is 09:00 UTC.
        const late = momentOf(TUE, 10 * 60, "Europe/Brussels") + 1;
        await expect(offerShift(s, "ann-a", { shiftId: ids.ann }, late)).rejects.toThrow("has started");
        await expect(offerShift(s, "ann-a", { shiftId: ids.ann, toStaffId: "ann-a" }, NOW)).rejects.toThrow("not yourself");
        await expect(offerShift(s, "ann-a", { shiftId: ids.ann, toStaffId: "cy-a" }, NOW)).rejects.toThrow("can't do the position");
        await expect(offerShift(s, "ann-a", { shiftId: ids.ann, swapShiftId: ids.cy }, NOW)).rejects.toThrow("can't do the position");
      });
    });

    it("shows a give-away to those who can do it, takes one yes, and moves nothing before a planner says yes", async () => {
      const offer = await a((s) => offerShift(s, "ann-a", { shiftId: ids.ann, note: "Dentist" }, NOW));
      await a(async (s) => {
        await expect(offerShift(s, "ann-a", { shiftId: ids.ann }, NOW)).rejects.toThrow("already offered");
        expect((await mySwaps(s, "bob-a", NOW)).forMe.map((v) => [v.id, v.fromName, v.note, v.positionName])).toEqual([
          [offer.id, "Ann", "Dentist", "cook"],
        ]);
        expect((await mySwaps(s, "cy-a", NOW)).forMe).toEqual([]);
        await expect(takeSwap(s, offer.id, "cy-a", NOW)).rejects.toThrow("isn't one of yours");
        await expect(takeSwap(s, offer.id, "ann-a", NOW)).rejects.toThrow("your own offer");
        await takeSwap(s, offer.id, "bob-a", NOW);
        await expect(takeSwap(s, offer.id, "bob-a", NOW)).rejects.toThrow("already said yes");
        expect((await swapsToAnswer(s, NOW)).taken.map((v) => [v.id, v.takerName])).toEqual([[offer.id, "Bob"]]);
      });
      expect(await owner(ids.ann)).toBe("ann-a");
      const before = await publishes();
      await a(async (s) => {
        await expect(answerSwap(s, ctx(), offer.id, { approve: "yes" }, BY, NOW)).rejects.toThrow("approve or refuse");
        expect(await answerSwap(s, ctx(), offer.id, { approve: true, answer: "Fine" }, BY, NOW + 1)).toEqual({ approved: true });
      });
      expect(await owner(ids.ann)).toBe("bob-a");
      expect(await told(ids.ann)).toBe("bob-a");
      expect(await publishes()).toBe(before + 1);
      expect((await a((s) => mySwaps(s, "ann-a", NOW + 2))).mine).toMatchObject([{ status: "approved", answer: "Fine" }]);
      // Back to Ann for the next cases.
      await a(async (s) => {
        const back = await offerShift(s, "bob-a", { shiftId: ids.ann, toStaffId: "ann-a" }, NOW + 3);
        await takeSwap(s, back.id, "ann-a", NOW + 3);
        await answerSwap(s, ctx(), back.id, { approve: true }, BY, NOW + 3);
      });
      expect(await owner(ids.ann)).toBe("ann-a");
    });

    it("swaps two shifts and tells both people", async () => {
      const offer = await a((s) => offerShift(s, "ann-a", { shiftId: ids.ann, swapShiftId: ids.bob }, NOW + 10));
      await a(async (s) => {
        expect((await mySwaps(s, "bob-a", NOW + 10)).forMe.map((v) => [v.toName, v.swapShift?.day])).toEqual([["Bob", WED]]);
        await expect(takeSwap(s, offer.id, "cy-a", NOW + 10)).rejects.toThrow("for someone else");
        await takeSwap(s, offer.id, "bob-a", NOW + 10);
        await answerSwap(s, ctx(), offer.id, { approve: true }, BY, NOW + 11);
      });
      expect([await owner(ids.ann), await owner(ids.bob)]).toEqual(["bob-a", "ann-a"]);
      expect([await told(ids.ann), await told(ids.bob)]).toEqual(["bob-a", "ann-a"]);
    });

    it("lets the offerer take an offer back, and a named colleague say no", async () => {
      // After the swap Ann has Wednesday 10:00-14:00 and Bob has Tuesday 10:00-14:00. Ann also gets Tuesday 15:00-18:00.
      ids.bobTue = await a(
        async (s) =>
          (
            await addShift(
              s,
              ctx(),
              { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: TUE, start: "15:00", end: "18:00" },
              NOW,
            )
          ).shift.id,
      );
      await a((s) => publish(s, { siteId: "main-a", from: TUE, to: TUE }, { userId: "u1" }, NOW));
      await a(async (s) => {
        const free = await offerShift(s, "ann-a", { shiftId: ids.bobTue }, NOW + 20);
        await takeSwap(s, free.id, "bob-a", NOW + 20);
        await withdrawSwap(s, free.id, "ann-a", NOW + 21);
        await expect(withdrawSwap(s, free.id, "ann-a", NOW + 22)).rejects.toThrow("over already");
        const named = await offerShift(s, "ann-a", { shiftId: ids.bob, toStaffId: "bob-a" }, NOW + 23);
        await expect(declineSwap(s, named.id, "cy-a", NOW + 23)).rejects.toThrow("nothing to say no to");
        await declineSwap(s, named.id, "bob-a", NOW + 24);
        expect((await mySwaps(s, "ann-a", NOW + 25)).mine.map((v) => v.status)).toContain("refused");
      });
    });

    it("refuses a yes from someone who already works at that time", async () => {
      await a(async (s) => {
        // Ann adds Tuesday 08:00-11:00, which overlaps Bob's Tuesday 10:00-14:00.
        const early = (
          await addShift(
            s,
            ctx(),
            { siteId: "main-a", staffId: "ann-a", positionId: "cook-a", day: TUE, start: "08:00", end: "11:00" },
            NOW,
          )
        ).shift.id;
        await publish(s, { siteId: "main-a", from: TUE, to: TUE }, { userId: "u1" }, NOW);
        const offer = await offerShift(s, "ann-a", { shiftId: early }, NOW + 30);
        await expect(takeSwap(s, offer.id, "bob-a", NOW + 30)).rejects.toThrow("already works");
        await withdrawSwap(s, offer.id, "ann-a", NOW + 31);
      });
    });

    it("ends offers when the shift starts", async () => {
      await a(async (s) => {
        const open = await offerShift(s, "bob-a", { shiftId: ids.ann }, NOW + 35);
        const started = momentOf(TUE, 10 * 60, "Europe/Brussels") + 1;
        expect((await mySwaps(s, "ann-a", started)).forMe).toEqual([]);
        expect((await mySwaps(s, "bob-a", started)).mine.find((v) => v.id === open.id)?.status).toBe("expired");
        await expect(takeSwap(s, open.id, "ann-a", started)).rejects.toThrow("ended");
      });
    });

    it("tells both people when a planner says no, and changes nothing", async () => {
      const before = [await owner(ids.ann), await owner(ids.bob)];
      await a(async (s) => {
        const offer = await offerShift(s, "ann-a", { shiftId: ids.bob, toStaffId: "bob-a" }, NOW + 40);
        await takeSwap(s, offer.id, "bob-a", NOW + 40);
        expect(await answerSwap(s, ctx(), offer.id, { approve: false, answer: "Short on cooks" }, BY, NOW + 41)).toEqual({
          approved: false,
        });
        await expect(answerSwap(s, ctx(), offer.id, { approve: true }, BY, NOW + 42)).rejects.toThrow("has to say yes");
        expect((await mySwaps(s, "ann-a", NOW + 43)).mine.find((v) => v.id === offer.id)).toMatchObject({
          status: "refused",
          answer: "Short on cooks",
        });
      });
      expect([await owner(ids.ann), await owner(ids.bob)]).toEqual(before);
    });
  });
}
