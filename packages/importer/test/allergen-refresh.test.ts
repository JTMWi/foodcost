import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addBarcode, createIngredient, setOptions } from "@foodcost/kitchen";
import { FRESH_MS, refreshAllAllergens, refreshAllergenRecords } from "../src/index.ts";

/* ADR 0028: the scheduled look at the records behind checked ingredients does what "Look again" does, in small steps, and only while the display is on. */
const NOW = 1_765_000_000_000;
const ctx = (n: number): ChangeContext => ({ userId: "u1", source: "app", batchId: `ar-${n}`, now: NOW });

let server: Server;
const hits: string[] = [];
const records: Record<string, Record<string, unknown> | number> = {};
beforeAll(async () => {
  server = createServer((req, res) => {
    const code = new URL(req.url!, "http://x").pathname.split("/").at(-1)!.replace(".json", "");
    hits.push(code);
    const rec = records[code];
    if (typeof rec === "number") {
      res.writeHead(rec, { "content-type": "application/json" });
      return res.end("{}");
    }
    res.writeHead(rec ? 200 : 404, { "content-type": "application/json" });
    res.end(JSON.stringify(rec ? { status: 1, product: rec } : { status: 0 }));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  Object.assign(process.env, {
    OFF_BASE: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    FOODCOST_IMPORT_ALLOW_PRIVATE: "true",
  });
});
afterAll(() => {
  delete process.env.OFF_BASE;
  delete process.env.FOODCOST_IMPORT_ALLOW_PRIVATE;
  return new Promise<void>((r) => server.close(() => r()));
});

for (const target of TARGETS) {
  describe(`the scheduled allergen record check on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let n = 0;
    const ids: Record<string, string> = {};
    const co = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const mark = async (id: string) =>
      (await co((s) => s.selectFrom("ingredients").select("allergens_recheck_at").where("id", "=", id).executeTakeFirstOrThrow()))
        .allergens_recheck_at;

    beforeAll(async () => {
      let admin: Db;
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
      await co(async (s) => {
        const list = { contains: ["gluten" as const], mayContain: [], diet: [] };
        ids.flour = await createIngredient(s, ctx(++n), { name: "Flour", allergens: list });
        ids.rye = await createIngredient(s, ctx(++n), { name: "Rye", allergens: list });
        ids.plain = await createIngredient(s, ctx(++n), { name: "Unchecked" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.flour!, code: "5412345000013" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.rye!, code: "5412345000020" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.plain!, code: "5412345000037" });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("is not run for a business with the display off", async () => {
      hits.length = 0;
      expect(await refreshAllAllergens(db, { now: NOW })).toEqual({});
      expect(hits).toEqual([]);
    });

    it("first keeps a record for each checked ingredient's barcode, never for an unchecked one, and marks nothing", async () => {
      await co((s) => setOptions(s, ctx(++n), { allergenDisplay: true }, { historyKeepMonths: 12 }));
      records["5412345000013"] = { allergens_tags: ["en:gluten"] };
      records["5412345000020"] = { allergens_tags: ["en:gluten"] };
      records["5412345000037"] = { allergens_tags: ["en:milk"] };
      hits.length = 0;
      const out = await refreshAllAllergens(db, { now: NOW, pauseMs: 0 });
      expect(out).toEqual({ a: { asked: 2, marked: 0, failed: 0 } });
      expect(hits.sort()).toEqual(["5412345000013", "5412345000020"]);
    });

    it("leaves a fresh record alone, and asks again when it is 30 days old", async () => {
      hits.length = 0;
      expect((await refreshAllAllergens(db, { now: NOW + 1000 }))["a"]!.asked).toBe(0);
      expect(hits).toEqual([]);
      records["5412345000013"] = { allergens_tags: ["en:gluten", "en:milk"] };
      const later = NOW + FRESH_MS + 1000;
      const out = await refreshAllergenRecords(db, "a", { now: later });
      expect(out).toEqual({ asked: 2, marked: 1, failed: 0 });
      // Only the ingredient whose record now lists something its list lacks is marked, and its list is as it was.
      expect(await mark(ids.flour!)).toBe(later);
      expect(await mark(ids.rye!)).toBeNull();
      const saved = await co((s) => s.selectFrom("ingredients").select("allergens").where("id", "=", ids.flour!).executeTakeFirstOrThrow());
      expect(saved.allergens).toBe('["gluten"]');
    });

    it("takes at most the limit, oldest first, and stops when the service asks to slow down", async () => {
      const later = NOW + 3 * FRESH_MS;
      hits.length = 0;
      expect(await refreshAllergenRecords(db, "a", { now: later, limit: 1 })).toMatchObject({ asked: 1 });
      expect(hits).toHaveLength(1);
      records["5412345000013"] = 429;
      records["5412345000020"] = 429;
      hits.length = 0;
      const slow = await refreshAllergenRecords(db, "a", { now: later + 1000 });
      expect(slow.failed).toBe(1);
      expect(hits).toHaveLength(1);
    });

    it("keeps the kept record when the service is down, and does not mark anything", async () => {
      records["5412345000013"] = 503;
      records["5412345000020"] = 503;
      const before = await mark(ids.rye!);
      const out = await refreshAllergenRecords(db, "a", { now: NOW + 6 * FRESH_MS });
      expect(out).toMatchObject({ asked: 2, failed: 2 });
      expect(await mark(ids.rye!)).toBe(before);
    });
  });
}
