import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appsOfPath, isStockList } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/*
 * Stock alone (ADR 0046): an install made for it (`START_APP=stock`) keeps its own ingredient and supplier list, so stock stands on
 * nothing there, and everything about recipes and costing stays closed. Every other install reads as before.
 */
let stock: Install;
let food: Install;
beforeAll(async () => {
  stock = await install("stock");
  food = await install();
}, 60_000);
afterAll(async () => {
  await stock.db.close();
  await food.db.close();
  cleanUp();
});

const get = (i: Install, path: string) => i.call(path, i.owner);

describe("stock alone", () => {
  it("opens as Stock with only stock and the stock app on", async () => {
    const r = await get(stock, "/apps");
    expect(await r.json()).toMatchObject({ kitchen: false, stock: true, inventory: true, shifts: false, till: false, quotes: false });
  });

  it("opens the ingredient and supplier list and the stock routes", async () => {
    for (const p of ["/ingredients", "/vendors", "/groups", "/barcodes", "/stock", "/stocktakes", "/stock/orders"])
      expect((await get(stock, p)).status, p).toBe(200);
  });

  it("keeps recipes, costing and what reads recipes closed", async () => {
    for (const p of [
      "/recipes",
      "/menu",
      "/reports/cost",
      "/ingredients/x/used-in",
      "/stock/production",
      "/stock/production-asks",
      "/stock/orders/plan-notes",
    ]) {
      const r = await get(stock, p);
      expect(r.status, p).toBe(403);
      expect(await r.json(), p).toMatchObject({ appOff: expect.any(String) });
    }
  });

  it("refuses an item made from a recipe, and 'made' or a dish sold, without food costing", async () => {
    for (const [path, body] of [
      ["/stock/items", { recipeId: "r1", unit: "portion" }],
      ["/stock/used", { kind: "made", recipeId: "r1", qty: 1 }],
      ["/stock/used", { kind: "sold", menuItemId: "m1", qty: 1 }],
    ] as const) {
      const r = await stock.call(path, stock.owner, "POST", body);
      expect(r.status, path).toBe(403);
      expect(await r.json(), path).toMatchObject({ appOff: "kitchen" });
    }
  });

  it("is not changed for the other installs", async () => {
    const r = await get(food, "/apps");
    expect(await r.json()).toMatchObject({ kitchen: true, stock: true });
    for (const p of ["/recipes", "/ingredients", "/stock/production"]) expect((await get(food, p)).status, p).toBe(200);
  });

  it("refuses to switch stock off when nothing else is left", async () => {
    const r = await stock.call("/apps", stock.owner, "PUT", { stock: false });
    expect(r.status).toBe(400);
  });
});

describe("the list stock shares with food costing", () => {
  it("is named by path, and recipes' readers stay with food costing", () => {
    expect(isStockList("/ingredients")).toBe(true);
    expect(isStockList("/api/kitchen/vendors/abc")).toBe(true);
    expect(isStockList("/ingredients/abc/used-in")).toBe(false);
    expect(isStockList("/recipes")).toBe(false);
    expect(appsOfPath("/stock/production")).toEqual(["kitchen", "stock"]);
    expect(appsOfPath("/stock/counts")).toEqual(["stock"]);
  });
});
