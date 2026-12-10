import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sealerFromKey, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  barcodeServices,
  clearBarcodeCache,
  getBarcodeServices,
  lookupBarcode,
  parseSize,
  setBarcodeServices,
  testBarcodeService,
  type Service,
} from "../src/index.ts";

const sealer = sealerFromKey(Buffer.alloc(32, 5).toString("base64"));
const hits: string[] = [];
let server: Server;
let base = "";
beforeAll(async () => {
  server = createServer((req, res) => {
    hits.push(`${req.url}${req.headers["x-api"] ? ` [x-api ${req.headers["x-api"]}]` : ""}`);
    const j = (s: number, o: unknown) => {
      res.writeHead(s, { "content-type": "application/json" });
      res.end(JSON.stringify(o));
    };
    const u = new URL(req.url!, "http://x");
    if (u.pathname.startsWith("/api/v2/product/")) {
      if (u.pathname.endsWith("/3017620422003.json"))
        return j(200, {
          status: 1,
          product: {
            product_name: "Nutella",
            brands: "Ferrero,Other",
            quantity: "400 g",
            categories: "Spreads,Sweet",
            image_front_small_url: "https://img.example/n.jpg",
          },
        });
      return j(404, { status: 0 });
    }
    if (u.pathname === "/prod/trial/lookup" || u.pathname === "/prod/v1/lookup") {
      const c = u.searchParams.get("upc");
      if (c === "429") return j(429, {});
      if (c === "012345678905")
        return j(200, {
          items: [
            {
              title: "Sparkling water",
              brand: "Fizz",
              size: "6 x 330 ml",
              category: "Food > Drinks",
              images: ["https://img.example/w.jpg"],
            },
          ],
        });
      return j(200, { items: [] });
    }
    if (u.pathname.startsWith("/api/v1/code/")) {
      if (req.headers.authorization !== "Bearer GKEY") return j(401, {});
      return j(200, {
        product: {
          name: "Olive oil",
          brand: "Oro",
          category: "Food > Oils",
          specs: [["Net weight", "1 l"]],
          imageUrl: "https://img.example/o.jpg",
        },
      });
    }
    if (u.pathname === "/v3/products") {
      if (u.searchParams.get("key") !== "BKEY") return j(403, {});
      return j(200, {
        products: [{ title: "Basmati rice", brand: "Tilda", size: "5 kg", category: "Food > Rice", images: ["https://img.example/r.jpg"] }],
      });
    }
    if (u.pathname.startsWith("/custom/")) {
      if (req.headers["x-api"] !== "k1") return j(401, {});
      return j(200, { data: { item: { title: "Mystery box", maker: "ACME", pack: "2,5 kg" } } });
    }
    j(404, {});
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  Object.assign(process.env, {
    OFF_BASE: base,
    UPCITEMDB_BASE: base,
    GOUPC_BASE: base,
    BARCODELOOKUP_BASE: base,
    FOODCOST_IMPORT_ALLOW_PRIVATE: "true",
    BARCODE_ALLOW_PRIVATE: "true",
  });
});
afterAll(() => {
  for (const k of [
    "OFF_BASE",
    "UPCITEMDB_BASE",
    "GOUPC_BASE",
    "BARCODELOOKUP_BASE",
    "FOODCOST_IMPORT_ALLOW_PRIVATE",
    "BARCODE_ALLOW_PRIVATE",
  ])
    delete process.env[k];
  return new Promise<void>((r) => server.close(() => r()));
});

const off = (enabled: boolean): Service => ({ id: "off", enabled });
const upc = (enabled: boolean, key = ""): Service => ({ id: "upcitemdb", enabled, key });

describe("pack sizes", () => {
  it("reads sizes as written on a pack", () => {
    const sizes = [
      "500 g",
      "1,5 L",
      "6 x 330ml",
      "33cl",
      "12 fl oz",
      "12 pcs",
      "a big one",
      "2 x 1.5 kg",
      "250mg",
      "1 gallon",
      "",
      "x 3",
      "constructor 5",
    ];
    expect(sizes.map((s) => [s, parseSize(s)])).toMatchSnapshot();
    expect(parseSize("6 x 330ml")).toEqual({ value: 1980, unit: "ml" });
  });
});

describe("barcode services against stand-in servers", () => {
  const custom: Service = {
    id: "custom",
    enabled: true,
    url: "",
    headerName: "X-Api",
    headerValue: "k1",
    map: { name: "data.item.title", brand: "data.item.maker", size: "data.item.pack", category: "", image: "" },
  };
  const cases: [string, Service[]][] = [
    ["3017620422003", [off(true), upc(true), { id: "goupc", enabled: true, key: "GKEY" }]],
    ["012345678905", [off(true), upc(true)]],
    ["429", [off(false), upc(true)]],
    ["1111111111111", [{ id: "goupc", enabled: true, key: "GKEY" }]],
    ["2222222222222", [{ id: "goupc", enabled: true, key: "wrong" }]],
    ["3333333333333", [{ id: "barcodelookup", enabled: true, key: "BKEY" }]],
    ["4444444444444", [{ id: "barcodelookup", enabled: true, key: "" }]],
    ["5555555555555", [custom]],
  ];
  it("finds the product, service by service, and says what each service answered", async () => {
    const seenAll: unknown[] = [];
    for (const [code, list] of cases) {
      const services = list.map((s) => (s.id === "custom" ? { ...s, url: `${base}/custom/{code}` } : s));
      clearBarcodeCache();
      const now = await lookupBarcode(services, code, { companyId: "a" });
      seenAll.push({
        code,
        found: now.found,
        source: now.source,
        product: now.product,
        tried: now.tried.map((t) => [t.service, t.result, t.error ?? null]),
      });
    }
    expect(seenAll).toMatchSnapshot();
    expect(hits.some((h) => h.includes("/custom/5555555555555 [x-api k1]"))).toBe(true);
  });

  it("caches per company and stops at the first service that knows the code", async () => {
    clearBarcodeCache();
    const before = hits.length;
    await lookupBarcode([off(true), upc(true)], "3017620422003", { companyId: "a" });
    expect(hits.slice(before).some((h) => h.startsWith("/prod/"))).toBe(false);
    expect((await lookupBarcode([off(true)], "3017620422003", { companyId: "a" })).cached).toBe(true);
    expect((await lookupBarcode([off(true)], "3017620422003", { companyId: "b" })).cached).toBeUndefined();
  });

  it("refuses private addresses unless allowed", async () => {
    process.env.FOODCOST_IMPORT_ALLOW_PRIVATE = "false";
    try {
      clearBarcodeCache();
      const r = await lookupBarcode([{ ...custom, url: `${base}/custom/{code}` }], "6666666666666", { companyId: "a" });
      expect([r.found, r.tried[0]!.error]).toEqual([false, "That address is on a private network, which isn't allowed."]);
    } finally {
      process.env.FOODCOST_IMPORT_ALLOW_PRIVATE = "true";
    }
  });

  it("tests one service", async () => {
    expect(await testBarcodeService({ id: "goupc", enabled: false, key: "" })).toEqual({
      ok: false,
      ms: 0,
      error: "This service needs an API key.",
    });
    expect(await testBarcodeService(off(false))).toMatchObject({ ok: true, found: true, product: "Nutella" });
  });
});

for (const target of TARGETS) {
  describe(`barcode service settings on ${target.name}`, () => {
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

    it("keeps the order, seals keys, never returns them, and checks the custom service", async () => {
      expect((await withCompany(db, "a", getBarcodeServices)).map((x) => [x.id, x.enabled])).toEqual([
        ["off", true],
        ["upcitemdb", false],
        ["goupc", false],
        ["barcodelookup", false],
        ["custom", false],
      ]);
      await expect(
        withCompany(db, "a", (s) => setBarcodeServices(s, null, [{ id: "goupc", enabled: true, key: "GKEY" }])),
      ).rejects.toMatchObject({ field: "services.0.key" });
      await expect(
        withCompany(db, "a", (s) => setBarcodeServices(s, sealer, [{ id: "custom", url: "http://x/none" }])),
      ).rejects.toMatchObject({ field: "services.0.url" });
      await expect(
        withCompany(db, "a", (s) => setBarcodeServices(s, sealer, [{ id: "custom", headerName: "bad header" }])),
      ).rejects.toMatchObject({ field: "services.0.headerName" });
      await expect(withCompany(db, "a", (s) => setBarcodeServices(s, sealer, [{ id: "nope" }]))).rejects.toMatchObject({
        field: "services.0",
      });
      const out = await withCompany(db, "a", (s) =>
        setBarcodeServices(s, sealer, [
          { id: "goupc", enabled: true, key: "GKEY" },
          { id: "off", enabled: true },
        ]),
      );
      expect(out.map((x) => [x.id, x.enabled, x.keySet ?? null])).toEqual([
        ["goupc", true, true],
        ["off", true, null],
        ["upcitemdb", false, false],
        ["barcodelookup", false, false],
        ["custom", false, null],
      ]);
      expect(JSON.stringify(out)).not.toContain("GKEY");
      const raw = await withCompany(db, "a", (s) =>
        s.selectFrom("company_settings").select("value").where("key", "=", "barcode.services").executeTakeFirstOrThrow(),
      );
      expect(raw.value).not.toContain("GKEY");
      expect((await withCompany(db, "a", (s) => barcodeServices(s, sealer)))[0]).toEqual({ id: "goupc", enabled: true, key: "GKEY" });
      // Saving again without the key keeps it; an unsaved key can be tried without a seal key.
      await withCompany(db, "a", (s) => setBarcodeServices(s, sealer, [{ id: "goupc", enabled: true }]));
      expect((await withCompany(db, "a", (s) => barcodeServices(s, sealer)))[0]!.key).toBe("GKEY");
      expect(
        (await withCompany(db, "a", (s) => barcodeServices(s, null, { id: "barcodelookup", key: "TRY" }))).find(
          (x) => x.id === "barcodelookup",
        ),
      ).toMatchObject({ enabled: true, key: "TRY" });
    });
  });
}
