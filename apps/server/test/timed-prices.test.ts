import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withCompany } from "@foodcost/db";
import { menuVersionFaults, menuVersionSchema, problems, type MenuVersion } from "@foodcost/till-contract";
import { install, type Install } from "./shift-install.ts";

/* Timed prices (a happy hour, till contract 0.9.0) through the routes: set on a dish, nothing changes for a till until a menu version is published. */
let both: Install;
const ids: Record<string, string> = {};
const json = async <T = Record<string, any>>(r: Response) => (await r.json()) as T; // eslint-disable-line @typescript-eslint/no-explicit-any

beforeAll(async () => {
  both = await install();
  const { call, owner } = both;
  ids.site = (await json<{ id: string }[]>(await call("/sites", owner)))[0]!.id;
  const made = await call("/menu", owner, "POST", {
    name: "Water",
    prices: [{ channel: "dine_in", priceCents: 450, vatPercent: 21 }],
    components: [],
  });
  expect(made.status).toBe(201);
  ids.water = (await json<{ id: string }>(made)).id;
  const company = (await both.db.kysely.selectFrom("companies").select("id").executeTakeFirstOrThrow()).id;
  await withCompany(both.db, company, async (s) => {
    await s
      .insertInto("menu_groups", { id: "grp-drinks", code: "2", name: "Drinks", position: 1, archived_at: null, created_at: 1 })
      .execute();
    await s.updateTable("menu_items").set({ product_code: "20001", menu_group_id: "grp-drinks" }).where("id", "=", ids.water!).execute();
  });
}, 60_000);
afterAll(async () => both.db.close());

describe("timed prices", () => {
  const happy = { label: "Happy hour", channel: "dine_in", days: [1, 2, 3, 4, 5], from: "17:00", until: "19:00", priceCents: 300 };
  const put = (who: string, prices: unknown) => both.call(`/tills/products/${ids.water}/timed-prices`, who, "PUT", { prices });

  it("are for those who may change the menu, and are refused with a reason a person can act on", async () => {
    expect((await put(both.cook, [happy])).status).toBe(403);
    expect((await both.call("/tills/timed-prices", both.cook)).status).toBe(403);
    const bad = await put(both.owner, [{ ...happy, until: "16:00" }]);
    expect(bad.status).toBe(400);
    expect((await json<{ error: string }>(bad)).error).toMatch(/end after/);
    expect((await put(both.owner, "nope")).status).toBe(400);
  });

  it("change nothing for a till until a version is published, then the version carries them and the old one does not", async () => {
    const first = await both.call("/menu-versions", both.owner, "POST", { siteId: ids.site });
    expect(first.status).toBe(201);
    const saved = await put(both.owner, [happy]);
    expect(saved.status).toBe(200);
    expect((await json<{ prices: { dishName: string }[] }>(await both.call("/tills/timed-prices", both.owner))).prices).toMatchObject([
      { dishName: "Water", label: "Happy hour", from: "17:00", until: "19:00", priceCents: 300 },
    ]);
    const one = JSON.stringify(await json(await both.call("/menu-versions/1?siteId=" + ids.site, both.owner)));
    expect(one).toContain("Water");
    expect(one).not.toContain("Happy hour");
    const second = await both.call("/menu-versions", both.owner, "POST", { siteId: ids.site });
    expect(second.status).toBe(201);
    const version = (await json<{ menu: MenuVersion }>(await both.call(`/menu-versions/latest?siteId=${ids.site}`, both.owner))).menu;
    expect(version.number).toBe(2);
    expect(problems(menuVersionSchema, version)).toEqual([]);
    expect(menuVersionFaults(version)).toEqual([]);
    expect(version.products[0]!.timedPrices).toMatchObject([
      { label: "Happy hour", fromMinute: 1020, untilMinute: 1140, priceCents: 300, vatCode: "A" },
    ]);
    // The same menu again is not a new number.
    expect((await both.call("/menu-versions", both.owner, "POST", { siteId: ids.site })).status).toBe(200);
  });
});
