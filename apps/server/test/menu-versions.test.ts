import { beforeAll, describe, expect, it } from "vitest";
import { menuVersionSchema, problems } from "@foodcost/till-contract";
import { withCompany } from "@foodcost/db";
import { install, type Install } from "./shift-install.ts";

/*
 * Numbered menu versions over HTTP (ADR 0011): whoever may change the menu publishes the menu of a site for a till; the answer says
 * what was left out and why, and a version read back fits the till contract.
 */
let both: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const dish = async (name: string) => {
    const r = await call("/menu", owner, "POST", {
      name,
      prices: [{ channel: "dine_in", priceCents: 900, vatPercent: 12 }],
      components: [],
    });
    expect(r.status, await r.clone().text()).toBe(201);
    return (await json<{ id: string }>(r)).id;
  };
  ids.soup = await dish("Soup");
  ids.bread = await dish("Bread");
  // The till fields of a dish have no screen or route yet.
  const companyId = (await both.db.kysely.selectFrom("companies").select("id").executeTakeFirstOrThrow()).id;
  await withCompany(both.db, companyId, async (s) => {
    await s.insertInto("departments", { id: "dep-food", code: "1", name: "Food", position: 1, archived_at: null, created_at: 1 }).execute();
    await s.updateTable("menu_items").set({ product_code: "10001", department_id: "dep-food" }).where("id", "=", ids.soup!).execute();
  });
});

describe("menu versions", () => {
  it("says what would go to a till before anything is published", async () => {
    const r = await both.call(`/menu-versions?siteId=${ids.site}`, both.owner);
    expect(r.status).toBe(200);
    expect(await json(r)).toEqual({ versions: [], ready: 1, leftOut: [{ id: ids.bread, name: "Bread", reasons: ["code", "department"] }] });
  });

  it("publishes, answers the same version for the same menu, and gives it back in the contract's shape", async () => {
    const first = await both.call("/menu-versions", both.owner, "POST", { siteId: ids.site });
    expect(first.status).toBe(201);
    const made = await json(first);
    expect(made).toMatchObject({ isNew: true, version: { number: 1, products: 1 }, leftOut: [{ name: "Bread" }] });
    const again = await both.call("/menu-versions", both.owner, "POST", { siteId: ids.site });
    expect(again.status).toBe(200);
    expect(await json(again)).toMatchObject({ isNew: false, version: { number: 1, id: made.version.id } });

    for (const which of ["1", "latest"]) {
      const got = await json(await both.call(`/menu-versions/${which}?siteId=${ids.site}`, both.owner));
      expect(got).toMatchObject({ number: 1, sha256: made.version.sha256 });
      expect(problems(menuVersionSchema, got.menu)).toEqual([]);
      expect(got.menu.products).toMatchObject([
        { id: ids.soup, code: "10001", prices: [{ channel: "dine_in", priceCents: 900, vatCode: "B" }] },
      ]);
    }
    expect((await json(await both.call(`/menu-versions?siteId=${ids.site}`, both.owner))).versions).toHaveLength(1);
  });

  it("answers plainly for a version or a site that is not there", async () => {
    for (const path of [
      `/menu-versions/2?siteId=${ids.site}`,
      `/menu-versions/abc?siteId=${ids.site}`,
      "/menu-versions/1?siteId=nowhere",
      "/menu-versions/1",
    ])
      expect((await both.call(path, both.owner)).status, path).toBe(404);
    const noSite = await both.call("/menu-versions", both.owner, "POST", {});
    expect(noSite.status).toBe(400);
    expect(await json(noSite)).toMatchObject({ error: "Choose the site.", field: "siteId" });
    expect((await both.call("/menu-versions?siteId=nowhere", both.owner)).status).toBe(400);
  });

  it("is closed to a cook, who may not change the menu", async () => {
    expect((await both.call(`/menu-versions?siteId=${ids.site}`, both.cook)).status).toBe(403);
    expect((await both.call("/menu-versions", both.cook, "POST", { siteId: ids.site })).status).toBe(403);
    expect((await both.call(`/menu-versions/1?siteId=${ids.site}`, both.cook)).status).toBe(403);
  });
});
