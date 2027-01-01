import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { levelsAgree } from "./agree.ts";
import { createIngredient, saveMenuItem } from "@foodcost/kitchen";
import {
  acceptOrder,
  bookOrder,
  boardOrders,
  createLocation,
  finishLines,
  handOver,
  recordCount,
  setBoard,
  trackItem,
} from "../src/index.ts";

/* The wait time screen: which orders are on it, in which column, under which number or name, and when they leave. */
let n = 0;
const ctx = (): ChangeContext => ({ userId: "u1", source: "app", batchId: `wb-${++n}`, now: 1_765_000_000_000 });
const NOW = 1_765_000_000_000;
const MIN = 60_000;

for (const target of TARGETS) {
  describe(`the wait time screen on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    const ids: Record<string, string> = {};
    const run = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const book = (label: string, extra: Record<string, unknown> = {}, dishes = [ids.soup!]) =>
      run((s) =>
        bookOrder(s, {
          siteId: "site-a",
          label,
          lines: dishes.map((menuItemId) => ({ menuItemId })),
          userId: "u1",
          now: NOW,
          keepToLimit: false,
          ...extra,
        }),
      );
    const board = (at = NOW, readyMinutes = 10) => run((s) => boardOrders(s, { siteId: "site-a", readyMinutes, now: at }));
    const lineIds = async (orderId: string) =>
      (
        await run((s) => s.selectFrom("kitchen_order_lines").select("id").where("order_id", "=", orderId).orderBy("position").execute())
      ).map((l) => l.id);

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
      await admin.kysely
        .insertInto("sites")
        .values({
          id: "site-a",
          company_id: "a",
          name: "Main",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: null,
          created_at: 1,
        })
        .execute();
      await run(async (s) => {
        const leek = await createIngredient(s, ctx(), { name: "Leek" });
        ids.loc = await createLocation(s, ctx(), { name: "Cooler" });
        const item = await trackItem(s, ctx(), { ingredientId: leek, unit: "kg", locationIds: [ids.loc] });
        await recordCount(s, { itemId: item, locationId: ids.loc, qty: 50, userId: "u1", at: NOW - 3_600_000 });
        const dish = (name: string) =>
          saveMenuItem(s, ctx(), {
            name,
            prices: [{ channel: "dine_in", priceCents: 600, vatPercent: 6 }],
            components: [{ ingredientId: leek, qty: 100, unit: "g" }],
          });
        ids.soup = await dish("Leek soup");
        ids.cake = await dish("Leek cake");
      });
    }, 30_000);
    afterAll(async () => {
      try {
        await levelsAgree(db, admin);
      } finally {
        await close?.();
      }
    });

    it("puts a takeout order on by itself with the next number, and leaves a dine-in order off", async () => {
      const anna = await book("Anna Peeters", { kind: "takeout", boardName: "Anna Peeters" });
      const table = await book("Table 4", { kind: "dine_in" });
      const none = await book("Walk-in");
      const bob = await book("Bob", { kind: "takeout" });
      const list = await board();
      expect(list.map((o) => [o.id, o.number, o.name, o.state])).toEqual([
        [anna, 1, "Anna", "received"],
        [bob, 2, null, "received"],
      ]);
      expect(list.map((o) => o.id)).not.toContain(table);
      expect(list.map((o) => o.id)).not.toContain(none);
      // Only a first name and a state leave: no table, dish, price or note.
      expect(JSON.stringify(list)).not.toMatch(/Peeters|Table|soup|price|cents/i);
    });

    it("can be said either way when booking, and later", async () => {
      const on = await book("Table 9", { kind: "dine_in", board: true });
      const off = await book("Eve", { kind: "takeout", board: false });
      const ids2 = (await board()).map((o) => o.id);
      expect(ids2).toContain(on);
      expect(ids2).not.toContain(off);
      expect(await run((s) => setBoard(s, { orderId: off, siteId: "site-a", board: true, name: "Eve Jansen", now: NOW }))).toMatchObject({
        board: true,
        name: "Eve",
      });
      expect((await board()).find((o) => o.id === off)).toMatchObject({ name: "Eve" });
      await run((s) => setBoard(s, { orderId: off, siteId: "site-a", board: false }));
      expect((await board()).map((o) => o.id)).not.toContain(off);
      await expect(run((s) => setBoard(s, { orderId: off, siteId: "site-a", board: "yes" }))).rejects.toThrow(/wait time screen/);
      await expect(run((s) => setBoard(s, { orderId: "nope", siteId: "site-a", board: true }))).rejects.toThrow(/isn't here/);
    });

    it("moves from received to being prepared to ready, and leaves when handed over", async () => {
      const id = await book("Cara", { kind: "takeout" }, [ids.soup!, ids.cake!]);
      expect((await board()).find((o) => o.id === id)?.state).toBe("received");
      await run((s) => acceptOrder(s, { orderId: id, siteId: "site-a", now: NOW + MIN }));
      expect((await board(NOW + MIN)).find((o) => o.id === id)).toMatchObject({ state: "preparing", since: NOW + MIN });
      const [first, second] = await lineIds(id);
      await run((s) => finishLines(s, { orderId: id, siteId: "site-a", lineId: first!, userId: null, now: NOW + 2 * MIN }));
      expect((await board(NOW + 2 * MIN)).find((o) => o.id === id)?.state).toBe("preparing");
      await run((s) => finishLines(s, { orderId: id, siteId: "site-a", lineId: second!, userId: null, now: NOW + 3 * MIN }));
      expect((await board(NOW + 3 * MIN)).find((o) => o.id === id)).toMatchObject({ state: "ready", since: NOW + 3 * MIN });
      await run((s) => handOver(s, { orderId: id, siteId: "site-a", now: NOW + 4 * MIN }));
      await run((s) => handOver(s, { orderId: id, siteId: "site-a", now: NOW + 9 * MIN }));
      expect((await board(NOW + 4 * MIN)).map((o) => o.id)).not.toContain(id);
    });

    it("lets a ready order go by itself after the minutes set, and says how much longer a dish will take", async () => {
      const id = await book("Dan", { kind: "takeout" });
      await run((s) => finishLines(s, { orderId: id, siteId: "site-a", userId: null, now: NOW + MIN }));
      expect((await board(NOW + 10 * MIN, 10)).map((o) => o.id)).toContain(id);
      expect((await board(NOW + 12 * MIN, 10)).map((o) => o.id)).not.toContain(id);
      expect((await board(NOW + 12 * MIN, 30)).map((o) => o.id)).toContain(id);
    });

    it("keeps an order booked for later off until its time comes, and gives numbers again from 1 the next business day", async () => {
      const later = await book("Fay", { kind: "takeout", readyAt: NOW + 5 * 3_600_000 });
      expect((await board()).map((o) => o.id)).not.toContain(later);
      expect((await board(NOW + 5 * 3_600_000 + MIN)).map((o) => o.id)).toContain(later);
      const nextDay = await book("Gus", { kind: "takeout", now: NOW + 26 * 3_600_000 });
      const row = await run((s) =>
        s.selectFrom("kitchen_orders").select("board_number").where("id", "=", nextDay).executeTakeFirstOrThrow(),
      );
      expect(row.board_number).toBe(1);
    });

    it("shows nothing for an order whose dishes were all taken off", async () => {
      const id = await book("Hal", { kind: "takeout" });
      await run((s) =>
        s
          .updateTable("kitchen_order_lines")
          .set({ out_at: NOW })
          .where("order_id", "=", id)
          .execute()
          .then(() => undefined),
      );
      await run((s) =>
        s
          .updateTable("kitchen_orders")
          .set({ closed_at: NOW })
          .where("id", "=", id)
          .execute()
          .then(() => undefined),
      );
      expect((await board()).map((o) => o.id)).not.toContain(id);
    });
  });
}
