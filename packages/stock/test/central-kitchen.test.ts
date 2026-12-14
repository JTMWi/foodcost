import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type CompanyScope, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveRecipe } from "@foodcost/kitchen";
import {
  createLocation,
  createPlan,
  finishPlan,
  getStock,
  itemHistory,
  acceptRequest,
  askForBatch,
  closeRequest,
  getRequest,
  listPlans,
  listRequests,
  recordCount,
  sendShares,
  takeBackShare,
  trackItem,
  transferEventId,
  transferRecipe,
  updatePlan,
} from "../src/index.ts";

/* A central kitchen: a batch made at one site is sent on, from that site's own stock of the recipe into another's. Dough is 5 kg from 10 servings. */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `central-${++n}`, now: Date.now() });
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

for (const target of TARGETS) {
  describe(`central kitchen on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const a = <T>(fn: (s: CompanyScope) => Promise<T>) => withCompany(db, "a", fn);
    const level = async (siteId: string, ingredientId: string) =>
      (await a((s) => getStock(s, { siteId }))).items.find((i) => i.ingredientId === ingredientId)?.total;

    beforeAll(async () => {
      ({ db, admin, close } = await target.open());
      await admin.kysely
        .insertInto("companies")
        .values({
          id: "a",
          name: "a",
          slug: "a",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
        })
        .execute();
      for (const [id, name, created] of [
        ["site-a", "Main", 1],
        ["site-b", "Branch", 2],
      ] as const)
        await admin.kysely
          .insertInto("sites")
          .values({
            id,
            company_id: "a",
            name,
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            archived_at: null,
            created_at: created,
          })
          .execute();
      await a(async (s) => {
        ids.flour = await createIngredient(s, ctx(), { name: "Flour", pack: { priceCents: 200, qty: 1, unit: "kg" } });
        ids.coolerA = await createLocation(s, ctx(), { name: "Cooler", siteId: "site-a" });
        ids.coolerB = await createLocation(s, ctx(), { name: "Cooler", siteId: "site-b" });
        ids.flourItem = await trackItem(s, ctx(), { ingredientId: ids.flour!, unit: "kg", locationIds: [ids.coolerA!], siteId: "site-a" });
        await recordCount(s, { itemId: ids.flourItem!, locationId: ids.coolerA!, qty: 20, userId: "u1" });
        // 4 kg of flour makes 5 kg of dough (10 servings).
        ids.dough = await saveRecipe(s, ctx(), {
          name: "Dough",
          servings: 10,
          yield: { qty: 5, unit: "kg" },
          lines: [{ ingredientId: ids.flour!, qty: 4, unit: "kg" }],
        });
        ids.doughA = await trackItem(s, ctx(), { recipeId: ids.dough!, unit: "kg", locationIds: [ids.coolerA!], siteId: "site-a" });
        ids.prep = (await getStock(s, { siteId: "site-a" })).items.find((i) => i.id === ids.doughA)!.ingredientId;
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("refuses a share to a site that does not keep the recipe, a share to the making site, and shares above the batch", async () => {
      const plan = (shares: unknown) =>
        a((s) => createPlan(s, ctx(), { recipeId: ids.dough, siteId: "site-a", day: day(1), servings: 8, shares }));
      await expect(plan([{ siteId: "site-b", servings: 4 }])).rejects.toThrow(/Dough is not kept in stock at Branch/);
      await a((s) => trackItem(s, ctx(), { recipeId: ids.dough!, unit: "kg", locationIds: [ids.coolerB!], siteId: "site-b" }));
      await expect(plan([{ siteId: "site-a", servings: 4 }])).rejects.toThrow(/another site than the one that makes it/);
      await expect(plan([{ siteId: "site-b", servings: 9 }])).rejects.toThrow(/more than the 8 servings made/);
      await expect(
        plan([
          { siteId: "site-b", servings: 2 },
          { siteId: "site-b", servings: 2 },
        ]),
      ).rejects.toThrow(/only one share/);
      // Nothing was left behind by the refused ones.
      expect(await a((s) => listPlans(s))).toEqual([]);
    });

    it("sends a share out of one site's stock of the recipe and into the other's, once", async () => {
      const made = await a((s) =>
        createPlan(s, ctx(), {
          recipeId: ids.dough,
          siteId: "site-a",
          day: day(1),
          servings: 8,
          shares: [{ siteId: "site-b", servings: 4 }],
        }),
      );
      expect(made.shares).toMatchObject([{ siteId: "site-b", siteName: "Branch", servings: 4, sentAt: null }]);
      // Nothing has been made yet: 4 kg of dough is to go and there is none.
      await expect(a((s) => sendShares(s, made.id, { userId: "u1" }))).rejects.toThrow(/Only 0 kg of Dough is kept at Main; 2 kg is to go/);
      // An open plan is owing; a finished one with a share still to send stays on that list, and is no demand.
      expect((await a((s) => listPlans(s, { open: true, owing: true }))).map((p) => p.id)).toContain(made.id);
      // Record it as made: 8 servings are 4 kg of dough, and 3.2 kg of flour comes off.
      await a((s) => finishPlan(s, ctx(), made.id, { record: true, userId: "u1" }));
      expect(await level("site-a", ids.prep!)).toBe(4);
      expect(await level("site-a", ids.flour!)).toBe(16.8);
      expect((await a((s) => listPlans(s, { open: true }))).map((p) => p.id)).not.toContain(made.id);
      expect((await a((s) => listPlans(s, { open: true, owing: true }))).map((p) => p.id)).toContain(made.id);
      // 4 of the 8 servings go: 2 kg.
      const out = await a((s) => sendShares(s, made.id, { userId: "u1" }));
      expect(out.sent.map((x) => [x.siteName, x.result.out, x.result.in, x.result.duplicate])).toEqual([
        ["Branch", { qty: 2, unit: "kg" }, { qty: 2, unit: "kg" }, false],
      ]);
      expect(await level("site-a", ids.prep!)).toBe(2);
      expect(await level("site-b", ids.prep!)).toBe(2);
      // Nothing is left to send. The finished plan stays listed for two days, so the send can be taken back, and then goes.
      expect((await a((s) => listPlans(s, { open: true, owing: true }))).find((p) => p.id === made.id)).toBeDefined();
      const later = Date.now() + 3 * 86_400_000;
      expect((await a((s) => listPlans(s, { open: true, owing: true, now: later }))).find((p) => p.id === made.id)).toBeUndefined();
      // Once: nothing waits any more, and the same share sent again by hand is recognised.
      await expect(a((s) => sendShares(s, made.id, { userId: "u1" }))).rejects.toThrow(/Nothing is waiting/);
      const shareId = (await a((s) => listPlans(s))).find((p) => p.id === made.id)!.shares[0]!.id;
      expect((await a((s) => listPlans(s))).find((p) => p.id === made.id)!.shares[0]!.sentAt).not.toBeNull();
      const again = await a((s) =>
        transferRecipe(s, { recipeId: ids.dough!, fromSiteId: "site-a", toSiteId: "site-b", servings: 4, shareId, userId: "u1" }),
      );
      expect(again.duplicate).toBe(true);
      expect(await level("site-b", ids.prep!)).toBe(2);
      // One event at each site, with the same share behind both, and each item's history shows it as moved.
      const events = await admin.kysely
        .selectFrom("events")
        .select(["id", "site_id", "type"])
        .where("type", "=", "stock.transferred")
        .execute();
      expect(events.map((e) => [e.site_id, e.id]).sort()).toEqual(
        [
          ["site-a", transferEventId(shareId, "out")],
          ["site-b", transferEventId(shareId, "in")],
        ].sort(),
      );
      const history = async (id: string) => (await a((s) => itemHistory(s, id))).filter((h) => h.kind === "moved");
      expect((await history(ids.doughA!)).map((h) => h.changes.map((c) => c.qty))).toEqual([[-2]]);
      const doughB = (await a((s) => getStock(s, { siteId: "site-b" }))).items.find((i) => i.ingredientId === ids.prep)!.id;
      expect((await history(doughB)).map((h) => h.changes.map((c) => c.qty))).toEqual([[2]]);
    });

    it("keeps a share that was sent: it can't be changed or taken away", async () => {
      await a((s) => recordCount(s, { itemId: ids.doughA!, locationId: ids.coolerA!, qty: 5, userId: "u1" }));
      const plan = await a((s) =>
        createPlan(s, ctx(), {
          recipeId: ids.dough,
          siteId: "site-a",
          day: day(2),
          servings: 6,
          shares: [{ siteId: "site-b", servings: 2 }],
        }),
      );
      await a((s) => sendShares(s, plan.id, { userId: "u1" }));
      await expect(a((s) => updatePlan(s, ctx(), plan.id, { shares: [] }))).rejects.toThrow(/already sent/);
      await expect(a((s) => updatePlan(s, ctx(), plan.id, { shares: [{ siteId: "site-b", servings: 3 }] }))).rejects.toThrow(
        /already sent/,
      );
      expect(await level("site-b", ids.prep!)).toBe(3);
    });

    it("takes a sent share back: the amount returns, the share waits again and can be sent once more", async () => {
      await a((s) => recordCount(s, { itemId: ids.doughA!, locationId: ids.coolerA!, qty: 5, userId: "u1" }));
      const plan = await a((s) =>
        createPlan(s, ctx(), {
          recipeId: ids.dough,
          siteId: "site-a",
          day: day(4),
          servings: 6,
          shares: [{ siteId: "site-b", servings: 2 }],
        }),
      );
      const shareOf = async () => (await a((s) => listPlans(s))).find((p) => p.id === plan.id)!.shares[0]!;
      const first = await shareOf();
      // Not sent yet: nothing to take back.
      await expect(a((s) => takeBackShare(s, plan.id, first.id, { userId: "u1" }))).rejects.toThrow(/was not sent/);
      const before = (await level("site-b", ids.prep!))!;
      await a((s) => sendShares(s, plan.id, { userId: "u1" }));
      // 2 of 10 servings are 1 kg.
      expect(await level("site-a", ids.prep!)).toBe(4);
      expect(await level("site-b", ids.prep!)).toBe(before + 1);
      const back = await a((s) => takeBackShare(s, plan.id, first.id, { userId: "u1" }));
      expect([back.siteName, back.result.out, back.result.in]).toEqual(["Branch", { qty: 1, unit: "kg" }, { qty: 1, unit: "kg" }]);
      expect(await level("site-a", ids.prep!)).toBe(5);
      expect(await level("site-b", ids.prep!)).toBe(before);
      const second = await shareOf();
      expect([second.sentAt, second.servings, second.id === first.id]).toEqual([null, 2, false]);
      // The old share is gone, so it can't be taken back twice.
      await expect(a((s) => takeBackShare(s, plan.id, first.id, { userId: "u1" }))).rejects.toThrow(/doesn't exist any more/);
      // Sent again, it is a new transfer; and it can't come back once the other site has used it.
      await a((s) => sendShares(s, plan.id, { userId: "u1" }));
      expect(await level("site-a", ids.prep!)).toBe(4);
      const doughB = (await a((s) => getStock(s, { siteId: "site-b" }))).items.find((i) => i.ingredientId === ids.prep)!.id;
      await a((s) => recordCount(s, { itemId: doughB, locationId: ids.coolerB!, qty: 0.5, userId: "u1" }));
      await expect(a((s) => takeBackShare(s, plan.id, second.id, { userId: "u1" }))).rejects.toThrow(
        /Only 0.5 kg of Dough is kept at Branch; 1 kg is to go/,
      );
      expect(await level("site-a", ids.prep!)).toBe(4);
    });

    it("lets an unsent share change with the batch, and refuses a batch smaller than its shares", async () => {
      const plan = await a((s) =>
        createPlan(s, ctx(), {
          recipeId: ids.dough,
          siteId: "site-a",
          day: day(3),
          servings: 6,
          shares: [{ siteId: "site-b", servings: 4 }],
        }),
      );
      await expect(a((s) => updatePlan(s, ctx(), plan.id, { servings: 3 }))).rejects.toThrow(/more than the 3 servings made/);
      await a((s) => updatePlan(s, ctx(), plan.id, { shares: [{ siteId: "site-b", servings: 5 }] }));
      expect((await a((s) => listPlans(s))).find((p) => p.id === plan.id)!.shares.map((x) => x.servings)).toEqual([5]);
      await a((s) => updatePlan(s, ctx(), plan.id, { shares: [] }));
      expect((await a((s) => listPlans(s))).find((p) => p.id === plan.id)!.shares).toEqual([]);
    });

    it("lets a site ask for a batch: yes makes a plan with a share, a second yes makes that plan bigger, no changes nothing", async () => {
      const ask = (over: Record<string, unknown> = {}) =>
        a((s) => askForBatch(s, ctx(), { recipeId: ids.dough, siteId: "site-b", fromSiteId: "site-a", day: day(9), servings: 3, ...over }));
      await expect(ask({ fromSiteId: "site-b" })).rejects.toThrow(/another site than the one that needs it/);
      await expect(ask({ servings: 0 })).rejects.toThrow(/more than 0/);
      await expect(ask({ recipeId: "nope" })).rejects.toThrow(/Choose a recipe/);
      const first = await ask({ note: "for the weekend" });
      expect(first).toMatchObject({ status: "asked", siteName: "Branch", fromSiteName: "Main", servings: 3, planId: null });
      // An ask is no plan: nothing is planned for that day yet.
      const plansOn = async () => (await a((s) => listPlans(s, { open: true }))).filter((p) => p.day === day(9));
      expect(await plansOn()).toEqual([]);
      const yes = await a((s) => acceptRequest(s, ctx(), first.id));
      expect(yes.before).toBeNull();
      expect(yes.plan).toMatchObject({ siteId: "site-a", day: day(9), servings: 3, note: "for the weekend" });
      expect(yes.plan.shares.map((x) => [x.siteId, x.servings])).toEqual([["site-b", 3]]);
      await expect(a((s) => acceptRequest(s, ctx(), first.id))).rejects.toThrow(/already answered/);
      // A second ask for the same day goes into the same plan: 3 + 2 servings, all of it for the branch.
      const second = await ask({ servings: 2 });
      const more = await a((s) => acceptRequest(s, ctx(), second.id, { note: "fine" }));
      expect(more.before?.servings).toBe(3);
      expect([more.plan.id === yes.plan.id, more.plan.servings]).toEqual([true, 5]);
      expect(more.plan.shares.map((x) => [x.siteId, x.servings])).toEqual([["site-b", 5]]);
      expect((await plansOn()).length).toBe(1);
      // No, and taken back: neither changes a plan.
      const third = await ask({ servings: 4 });
      await a((s) => closeRequest(s, ctx(), third.id, "refused", "no room in the oven"));
      const fourth = await ask({ servings: 1 });
      await a((s) => closeRequest(s, ctx(), fourth.id, "withdrawn"));
      await expect(a((s) => closeRequest(s, ctx(), fourth.id, "refused"))).rejects.toThrow(/already answered/);
      expect((await plansOn()).map((p) => p.servings)).toEqual([5]);
      const list = await a((s) => listRequests(s, { siteId: "site-b" }));
      expect(list.filter((r) => r.day === day(9)).map((r) => [r.servings, r.status, r.planDay, r.answerNote])).toEqual([
        [3, "accepted", day(9), null],
        [2, "accepted", day(9), "fine"],
        [4, "refused", null, "no room in the oven"],
        [1, "withdrawn", null, null],
      ]);
      expect(await a((s) => listRequests(s, { waiting: true }))).toEqual([]);
      // Yes for another day than asked makes the plan on that day.
      const fifth = await ask({ servings: 2 });
      const moved = await a((s) => acceptRequest(s, ctx(), fifth.id, { day: day(10) }));
      expect([moved.plan.day, moved.plan.servings]).toEqual([day(10), 2]);
      expect((await a((s) => getRequest(s, fifth.id))).planDay).toBe(day(10));
    });
  });
}
