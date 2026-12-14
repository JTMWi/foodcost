import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany, type ChangeContext, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import { addBarcode, createIngredient, updateIngredient } from "@foodcost/kitchen";
import { allergenSuggestions, FRESH_MS, suggestionFrom } from "../src/index.ts";

/* ADR 0028, phase 3: Open Food Facts allergens by barcode are suggestions, kept, and a changed record asks for a re-check. */
const NOW = 1_765_000_000_000;
const ctx = (n: number): ChangeContext => ({ userId: "u1", source: "app", batchId: `as-${n}`, now: NOW });

let server: Server;
const hits: string[] = [];
/** What the stand-in service says per code; a number is an HTTP status for the whole answer. */
const records: Record<string, Record<string, unknown> | number> = {};
beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url!, "http://x");
    const code = u.pathname.split("/").at(-1)!.replace(".json", "");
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

describe("what a product record says", () => {
  it("reads the 14 from Open Food Facts' tags, keeps traces apart and lists tags it does not know", () => {
    const s = suggestionFrom(
      "123",
      {
        product_name: "Cake",
        allergens_tags: ["en:gluten", "en:eggs", "en:soybeans", "en:barley"],
        traces_tags: ["en:milk", "en:eggs", "en:sesame-seeds"],
        ingredients_analysis_tags: ["en:non-vegan", "en:vegetarian"],
      },
      NOW,
    );
    expect(s).toMatchObject({
      found: true,
      name: "Cake",
      contains: ["gluten", "eggs", "soy"],
      // Eggs are contained, so they are not also traces.
      mayContain: ["milk", "sesame"],
      diet: ["vegetarian"],
      listed: true,
      unmapped: ["en:barley"],
      label: "Open Food Facts 123",
    });
  });

  it("never turns a record without allergens into 'none': it says nothing was listed there", () => {
    const empty = suggestionFrom("1", { product_name: "Mystery", allergens_tags: [], traces_tags: [] }, NOW);
    expect(empty).toMatchObject({ found: true, contains: [], mayContain: [], listed: false });
    expect(suggestionFrom("2", null, NOW)).toMatchObject({ found: false, contains: [], listed: false });
    expect(suggestionFrom("3", { ingredients_analysis_tags: ["en:vegan"] }, NOW).diet).toEqual(["vegetarian", "vegan"]);
  });
});

for (const target of TARGETS) {
  describe(`allergen suggestions on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
    let n = 0;
    const ids: Record<string, string> = {};
    const co = <T>(fn: Parameters<typeof withCompany<T>>[2]) => withCompany(db, "a", fn);
    const ask = (id: string, opts: { refresh?: boolean; now?: number } = {}) =>
      allergenSuggestions(db, "a", id, { now: NOW, timeoutMs: 3000, ...opts });
    const recheck = async (id: string) =>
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
        ids.flour = await createIngredient(s, ctx(++n), { name: "Flour", allergens: { contains: ["gluten"], mayContain: [], diet: [] } });
        ids.plain = await createIngredient(s, ctx(++n), { name: "Plain" });
        ids.house = await createIngredient(s, ctx(++n), { name: "House stock" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.flour!, code: "5412345000013" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.house!, code: null, label: "own" });
      });
    }, 30_000);
    afterAll(async () => close?.());

    it("says so when an ingredient has no barcode a database could know", async () => {
      expect(await ask(ids.plain!)).toEqual({ hasBarcode: false, suggestions: [], errors: [] });
      // An in-store code is made here; no outside database knows it, so none is asked.
      const before = hits.length;
      expect((await ask(ids.house!)).hasBarcode).toBe(false);
      expect(hits.length).toBe(before);
    });

    it("asks once, keeps the answer, and asks again only when it is old or a person asks", async () => {
      records["5412345000013"] = { product_name: "Flour 1 kg", allergens_tags: ["en:gluten"], traces_tags: [] };
      hits.length = 0;
      const first = await ask(ids.flour!);
      expect(first.suggestions).toMatchObject([
        { code: "5412345000013", contains: ["gluten"], listed: true, label: "Open Food Facts 5412345000013" },
      ]);
      await ask(ids.flour!, { now: NOW + 1000 });
      expect(hits).toHaveLength(1);
      await ask(ids.flour!, { refresh: true, now: NOW + 2000 });
      expect(hits).toHaveLength(2);
      await ask(ids.flour!, { now: NOW + FRESH_MS + 5000 });
      expect(hits).toHaveLength(3);
      // Nothing about it touched the ingredient's own list.
      const flour = await co((s) =>
        s.selectFrom("ingredients").select(["allergens", "allergens_recheck_at"]).where("id", "=", ids.flour!).executeTakeFirstOrThrow(),
      );
      expect(flour).toEqual({ allergens: '["gluten"]', allergens_recheck_at: null });
    });

    it("falls back on the kept answer, marked old, when the service is down; and says so when there is none", async () => {
      records["5412345000013"] = 503;
      const later = await ask(ids.flour!, { refresh: true, now: NOW + 9_000_000 });
      expect(later.suggestions).toMatchObject([{ contains: ["gluten"], stale: true }]);
      expect(later.errors).toEqual([]);
      await co(async (s) => {
        ids.new = await createIngredient(s, ctx(++n), { name: "New" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.new!, code: "5412345000099" });
      });
      records["5412345000099"] = 503;
      const none = await ask(ids.new!);
      expect(none.suggestions).toEqual([]);
      expect(none.errors[0]).toMatchObject({ code: "5412345000099" });
      expect(none.errors[0]!.error).toMatch(/unexpected answer/);
    });

    it("marks the ingredient for a re-check when a changed record lists an allergen its list lacks, and leaves the list alone", async () => {
      records["5412345000013"] = { product_name: "Flour 1 kg", allergens_tags: ["en:gluten"], traces_tags: [] };
      await ask(ids.flour!, { refresh: true, now: NOW + 10_000_000 });
      expect(await recheck(ids.flour!)).toBeNull();
      // The source now also lists milk: the saved list says gluten only.
      records["5412345000013"] = { product_name: "Flour 1 kg", allergens_tags: ["en:gluten", "en:milk"], traces_tags: [] };
      await ask(ids.flour!, { refresh: true, now: NOW + 11_000_000 });
      expect(await recheck(ids.flour!)).toBe(NOW + 11_000_000);
      const saved = await co((s) => s.selectFrom("ingredients").select("allergens").where("id", "=", ids.flour!).executeTakeFirstOrThrow());
      expect(saved.allergens).toBe('["gluten"]');
    });

    it("clears the mark when a person says they looked, and does not ask again for the same record", async () => {
      await co((s) => updateIngredient(s, ctx(++n), ids.flour!, { allergenRecheckDone: true }));
      expect(await recheck(ids.flour!)).toBeNull();
      await ask(ids.flour!, { refresh: true, now: NOW + 12_000_000 });
      expect(await recheck(ids.flour!)).toBeNull();
    });

    it("clears the mark when the list is changed, and ignores a change that only takes something away", async () => {
      records["5412345000013"] = { product_name: "Flour 1 kg", allergens_tags: ["en:gluten", "en:milk", "en:eggs"], traces_tags: [] };
      await ask(ids.flour!, { refresh: true, now: NOW + 13_000_000 });
      expect(await recheck(ids.flour!)).toBe(NOW + 13_000_000);
      await co((s) =>
        updateIngredient(s, ctx(++n), ids.flour!, { allergens: { contains: ["gluten", "milk", "eggs"], mayContain: [], diet: [] } }),
      );
      expect(await recheck(ids.flour!)).toBeNull();
      records["5412345000013"] = { product_name: "Flour 1 kg", allergens_tags: ["en:gluten"], traces_tags: [] };
      await ask(ids.flour!, { refresh: true, now: NOW + 14_000_000 });
      expect(await recheck(ids.flour!)).toBeNull();
    });

    it("does not mark an ingredient nobody has checked", async () => {
      await co(async (s) => {
        ids.open = await createIngredient(s, ctx(++n), { name: "Unchecked" });
        await addBarcode(s, ctx(++n), { ingredientId: ids.open!, code: "5412345000555" });
      });
      records["5412345000555"] = { allergens_tags: ["en:milk"] };
      await ask(ids.open!, { now: NOW });
      records["5412345000555"] = { allergens_tags: ["en:milk", "en:eggs"] };
      await ask(ids.open!, { refresh: true, now: NOW + 1000 });
      expect(await recheck(ids.open!)).toBeNull();
    });
  });
}
