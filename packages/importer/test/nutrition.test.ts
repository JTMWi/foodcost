import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  foodLists,
  getNutritionSettings,
  guessNutrition,
  nutritionConfig,
  offSearch,
  offValues,
  searchNutrition,
  setNutritionSettings,
  usdaDetail,
  usdaSearch,
  usdaValues,
} from "../src/index.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 9).toString("base64"));
const ALL_LISTS = foodLists().map((l) => l.key);
const listsAs = (enabled: (key: string) => boolean) =>
  foodLists().map((l) => ({
    key: l.key,
    name: l.name,
    credit: l.credit,
    licence: l.licence,
    url: l.url,
    published: l.published,
    foods: l.foods,
    follows: l.follows,
    enabled: enabled(l.key),
  }));

const FLOUR = {
  fdcId: 790018,
  description: "Wheat flour, white, all-purpose",
  dataType: "SR Legacy",
  foodNutrients: [
    { nutrientNumber: "208", unitName: "KCAL", value: 364 },
    { nutrientNumber: "203", unitName: "G", value: 10.3 },
    { nutrientNumber: "204", unitName: "G", value: 0.98 },
    { nutrientNumber: "205", unitName: "G", value: 76.3 },
    { nutrientNumber: "291", unitName: "G", value: 2.7 },
    { nutrientNumber: "269", unitName: "G", value: 0.27 },
    { nutrientNumber: "606", unitName: "G", value: 0.155 },
    { nutrientNumber: "307", unitName: "MG", value: 2 },
  ],
};
const FOODS = [
  FLOUR,
  {
    fdcId: 1,
    description: "Kilojoule only",
    dataType: "Foundation",
    foodNutrients: [
      { nutrientNumber: "268", unitName: "KJ", value: 418.4 },
      { nutrientNumber: "203", unitName: "G", value: 1 },
    ],
  },
  { fdcId: 2, description: "Nothing useful", dataType: "Foundation", foodNutrients: [] },
  {
    fdcId: 3,
    description: "Branded cookie",
    dataType: "Branded",
    brandOwner: "ACME",
    foodNutrients: [{ nutrient: { number: "208" }, amount: 480 }],
  },
];
const HITS = [
  {
    code: "3017620422003",
    product_name: "Hazelnut spread",
    brands: ["xx:Ferrero", "Other"],
    nutriments: {
      "energy-kcal_100g": 539,
      fat_100g: 30.9,
      "saturated-fat_100g": 10.6,
      carbohydrates_100g: 57.5,
      sugars_100g: 56.3,
      fiber_100g: 0,
      proteins_100g: 6.3,
      salt_100g: 0.107,
    },
  },
  {
    code: "2",
    product_name: "Cola",
    brands: "Fizz",
    quantity: "330 ml",
    nutriments: { energy_100g: 180, sugars_100g: 10.6, carbohydrates_100g: 10.6, sodium_100g: 0.004 },
  },
  { code: "3", product_name: "No data", nutriments: {} },
];

let server: Server;
const seen: { url: string; key: string }[] = [];
beforeAll(async () => {
  server = createServer((req, res) => {
    const j = (code: number, o: unknown) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(o));
    };
    const u = new URL(req.url!, "http://x");
    const key = String(req.headers["x-api-key"] ?? "");
    seen.push({ url: req.url!, key });
    if (u.pathname.startsWith("/fdc/") && key === "BAD") return j(403, {});
    if (u.pathname === "/fdc/v1/foods/search") return j(200, { foods: u.searchParams.get("query") === "plain flour" ? [] : FOODS });
    if (u.pathname === "/fdc/v1/food/790018")
      return j(200, {
        foodPortions: [
          { amount: 1, gramWeight: 125, measureUnit: { name: "cup" }, modifier: "" },
          { amount: 1, gramWeight: 30, measureUnit: { name: "undetermined" }, modifier: "slice" },
        ],
      });
    if (u.pathname === "/search") return j(200, { hits: HITS });
    j(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  Object.assign(process.env, { USDA_BASE: base, OFF_SEARCH_BASE: base, FOODCOST_IMPORT_ALLOW_PRIVATE: "true" });
});
afterAll(() => {
  for (const k of ["USDA_BASE", "OFF_SEARCH_BASE", "FOODCOST_IMPORT_ALLOW_PRIVATE"]) delete process.env[k];
  return new Promise<void>((r) => server.close(() => r()));
});

describe("reading nutrition values", () => {
  it("gives values per 100 g for USDA and Open Food Facts records", () => {
    expect(FOODS.map((f) => [f.description, usdaValues(f.foodNutrients)])).toMatchSnapshot();
    expect(HITS.map((h) => [h.product_name, offValues(h.nutriments)])).toMatchSnapshot();
    expect(usdaValues(FLOUR.foodNutrients)).toEqual({
      energyKcal: 364,
      fat: 0.98,
      saturates: 0.16,
      carbohydrate: 76.3,
      sugars: 0.27,
      fibre: 2.7,
      protein: 10.3,
      salt: 0.01,
    });
  });
});

describe("lookups against stand-in servers", () => {
  it("searches USDA with the key in a header, never in the address", async () => {
    const r = await usdaSearch("flour", { key: "SECRET123", limit: 12 });
    expect(r.map((x) => x.id)).toEqual(["790018", "1", "3"]);
    expect(r[1]!.nutrition.energyKcal).toBe(100);
    const call = seen.findLast((x) => x.url.startsWith("/fdc/"))!;
    expect(call.key).toBe("SECRET123");
    expect(call.url).not.toContain("SECRET123");
    await expect(usdaSearch("flour", { key: "BAD", limit: 1 })).rejects.toThrow(/refused the API key/);
    expect(await usdaDetail("790018", { key: "K" })).toEqual({
      gramsPerMl: 0.528,
      gramsPerPiece: 30,
      note: "0.528 g per ml, 30 g per piece",
    });
    await expect(usdaDetail("../etc", { key: "K" })).rejects.toThrow(/USDA food number/);
  });

  it("searches Open Food Facts and treats drinks as 1 g per ml", async () => {
    const r = await offSearch("x", { limit: 12 });
    expect(r.map((x) => [x.name, x.brand, x.nutrition.gramsPerMl ?? null])).toEqual([
      ["Hazelnut spread", "Ferrero", null],
      ["Cola", "Fizz", 1],
    ]);
  });

  it("keeps one database's failure from hiding the other's results", async () => {
    const r = await searchNutrition({ usda: { enabled: true, key: "BAD" }, off: { enabled: true } }, "flour");
    // The refused key hides nothing: Open Food Facts answers, and so does the list built into the app.
    expect(r.data.filter((x) => x.source === "off")).toHaveLength(2);
    expect(r.data.filter((x) => x.type === "Foundation (built in)").length).toBeGreaterThan(0);
    expect(r.errors).toEqual([{ source: "usda", error: "USDA refused the API key." }]);
    await expect(
      searchNutrition({ usda: { enabled: false, key: "" }, off: { enabled: false }, listsOff: ALL_LISTS }, "flour"),
    ).rejects.toThrow(/switched off/);
  });

  it("guesses only when every word of the name matches", async () => {
    const cfg = { usda: { enabled: true, key: "K" }, off: { enabled: true } };
    expect(await guessNutrition(cfg, "All-purpose flour")).toMatchObject({
      database: "USDA",
      from: "Wheat flour, white, all-purpose",
      nutrition: { energyKcal: 364, gramsPerMl: 0.528, gramsPerPiece: 30, source: { database: "usda", id: "790018" } },
    });
    expect(await guessNutrition(cfg, "Hazelnut spread")).toMatchObject({ database: "Open Food Facts", nutrition: { energyKcal: 539 } });
    expect(await guessNutrition(cfg, "Unicorn tears")).toBeNull();
  });
});

for (const target of TARGETS) {
  describe(`nutrition settings on ${target.name}`, () => {
    let db: Db;
    let close: () => Promise<void>;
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
    }, 30_000);
    afterAll(async () => close?.());

    it("seals the USDA key, never returns it, and falls back to the demo key", async () => {
      expect(await withCompany(db, "a", getNutritionSettings)).toEqual({
        usda: { enabled: true, keySet: false, usingDemoKey: true },
        off: { enabled: true },
        lists: listsAs(() => true),
      });
      expect((await withCompany(db, "a", (s) => nutritionConfig(s, sealer))).usda.key).toBe("DEMO_KEY");
      await expect(withCompany(db, "a", (s) => setNutritionSettings(s, null, { usda: { key: "abc" } }))).rejects.toMatchObject({
        field: "usda.key",
      });
      await expect(withCompany(db, "a", (s) => setNutritionSettings(s, sealer, { usda: { key: "a b" } }))).rejects.toMatchObject({
        field: "usda.key",
      });
      const out = await withCompany(db, "a", (s) =>
        setNutritionSettings(s, sealer, { usda: { key: "my-key_1" }, off: { enabled: false } }),
      );
      expect(out).toEqual({
        usda: { enabled: true, keySet: true, usingDemoKey: false },
        off: { enabled: false },
        lists: listsAs(() => true),
      });
      const raw = await withCompany(db, "a", (s) =>
        s.selectFrom("company_settings").select("value").where("key", "=", "nutrition.lookups").executeTakeFirstOrThrow(),
      );
      expect(raw.value).not.toContain("my-key_1");
      expect(await withCompany(db, "a", (s) => nutritionConfig(s, sealer))).toEqual({
        usda: { enabled: true, key: "my-key_1" },
        off: { enabled: false },
        listsOff: [],
      });
    });

    it("switches a built-in list off and on per business; a USDA list follows the USDA switch", async () => {
      const own = foodLists().find((l) => !l.follows);
      if (!own) return; // every list that is not USDA's was taken out of the app
      const off = await withCompany(db, "a", (s) =>
        setNutritionSettings(s, sealer, { lists: { [own.key]: false, "usda-foundation": false, "no-such-list": false } }),
      );
      // Only the list's own switch moved: a USDA list has none, and a name that is no list is not kept.
      expect(off.lists).toEqual(listsAs((k) => k !== own.key));
      expect((await withCompany(db, "a", (s) => nutritionConfig(s, sealer))).listsOff).toEqual([own.key]);
      expect((await withCompany(db, "b", getNutritionSettings)).lists).toEqual(listsAs(() => true));
      const usdaOff = await withCompany(db, "a", (s) =>
        setNutritionSettings(s, sealer, { usda: { enabled: false }, lists: { [own.key]: true } }),
      );
      expect(usdaOff.lists).toEqual(listsAs((k) => !foodLists().find((l) => l.key === k)!.follows));
      await withCompany(db, "a", (s) => setNutritionSettings(s, sealer, { usda: { enabled: true } }));
    });
  });
}
