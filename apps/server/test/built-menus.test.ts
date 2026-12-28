import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { APP_ONLY } from "../src/api-v1.ts";

/* Built menus (ADR 0029, phase 6): the look, the schedule, the logo, and that a screen is given customer fields only. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let owner = "";
let siteId = "";
let flourId = "";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown, headers: Record<string, string> = {}) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const png = (n = 1) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, n, ...new Array(40).fill(n)]);
const putLogo = (bytes: Uint8Array, sendLength = true) =>
  app.request(`${BASE}/api/kitchen/menu-logo`, {
    method: "PUT",
    headers: {
      cookie: owner,
      origin: BASE,
      "content-type": "application/octet-stream",
      ...(sendLength ? { "content-length": String(bytes.length) } : {}),
    },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
async function pair(mode: string, config: object) {
  const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
  const made = await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: `TV ${mode}`, mode, config });
  expect(made.status).toBe(201);
  const res = await call("/screen/pair/poll", "", "POST", { secret: p.secret });
  return { id: ((await made.json()) as Json).id as string, cookie: cookies(res.headers) };
}

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "s".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  siteId = ((await (await call("/kitchen/sites", owner)).json()) as { id: string }[])[0]!.id;
  const flour = (await (await call("/kitchen/ingredients", owner, "POST", { name: "Flour" })).json()) as { id: string };
  flourId = flour.id;
  for (const [name, category, cents] of [
    ["Soup", "Starters", 700],
    ["Steak", "Mains", 2400],
  ] as const) {
    const res = await call("/kitchen/menu", owner, "POST", {
      name,
      category,
      prices: [{ channel: "dine_in", priceCents: cents, vatPercent: 12 }],
      components: [{ ingredientId: flour.id, qty: 100, unit: "g" }],
    });
    expect(res.status).toBe(201);
  }
}, 30_000);
afterAll(async () => {
  await db.close();
});

let lunchId = "";
let dinnerId = "";
let scheduleId = "";
let allSchedule = "";

describe("making menus", () => {
  it("stays in the app, off the API, and offers the fonts and the categories to choose from", async () => {
    expect(APP_ONLY.test("/menus")).toBe(true);
    expect(APP_ONLY.test("/menu-schedules/x")).toBe(true);
    expect(APP_ONLY.test("/menu-logo")).toBe(true);
    const r = (await (await call("/kitchen/menus", owner)).json()) as Json;
    expect(r.menus).toEqual([]);
    expect(r.categories).toEqual(["Mains", "Starters"]);
    expect(r.fonts).toHaveLength(38);
    expect(r.fonts[0]).toEqual({ id: "playfair-display", name: "Playfair Display", mood: "serif" });
  });

  it("refuses a colour that can't be read, with the field and what to do, and saves nothing", async () => {
    const res = await call("/kitchen/menus", owner, "POST", { name: "Lunch", look: { brand: "#f4f0b0" } });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ field: "brand", error: expect.stringContaining("darker") });
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).menus).toEqual([]);
    const unknown = await call("/kitchen/menus", owner, "POST", { name: "Lunch", look: { headingFont: "papyrus" } });
    expect(await unknown.json()).toMatchObject({ field: "headingFont", error: expect.stringContaining("from the list") });
    const wrong = await call("/kitchen/menus", owner, "POST", { name: ["x"] });
    expect(wrong.status).toBe(400);
  });

  it("previews an unsaved look as a screen would get it, with the font stacks and without saving", async () => {
    const res = await call("/kitchen/menus/preview", owner, "POST", {
      name: "Lunch",
      categories: ["Mains"],
      look: { style: "board", headingFont: "playfair-display", bodyFont: "lato" },
    });
    expect(res.status).toBe(200);
    const answer = (await res.json()) as Json;
    expect(answer).toMatchObject({ kind: "built", menuName: "Lunch", currency: "EUR", logo: null });
    expect(answer.categories.map((c: Json) => c.name)).toEqual(["Mains"]);
    expect(answer.fontStacks.heading).toMatch(/^"Playfair Display", Georgia/);
    expect(answer.fontStacks.body).toMatch(/^"Lato", system-ui/);
    const bad = await call("/kitchen/menus/preview", owner, "POST", { look: { theme: "dark", brand: "#101030" } });
    expect(bad.status).toBe(400);
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).menus).toEqual([]);
  });

  it("keeps a quarter turn of the page for a standing screen, and takes anything else as no turn", async () => {
    const turned = await pair("menu", { quarterTurn: "left" });
    const got = (await (await call("/screen/config", turned.cookie)).json()) as { config: Json };
    expect(got.config.quarterTurn).toBe("left");
    const odd = await pair("menu", { quarterTurn: "upside down" });
    expect(((await (await call("/screen/config", odd.cookie)).json()) as { config: Json }).config.quarterTurn).toBe("none");
    await call(`/kitchen/screens/${turned.id}`, owner, "DELETE");
    await call(`/kitchen/screens/${odd.id}`, owner, "DELETE");
  });

  it("saves, changes, and refuses to remove a menu while a screen or schedule uses it", async () => {
    const lunch = await call("/kitchen/menus", owner, "POST", {
      name: "Lunch",
      categories: ["Starters"],
      look: { style: "cards", theme: "dark", brand: "#f5d38a", headingFont: "lora" },
    });
    expect(lunch.status).toBe(201);
    lunchId = ((await lunch.json()) as Json).menu.id;
    const dinner = await call("/kitchen/menus", owner, "POST", { name: "Dinner", categories: ["Mains"], look: { style: "board" } });
    dinnerId = ((await dinner.json()) as Json).menu.id;
    const put = await call(`/kitchen/menus/${dinnerId}`, owner, "PUT", { look: { textSize: 3 } });
    expect(((await put.json()) as Json).menu).toMatchObject({
      name: "Dinner",
      categories: ["Mains"],
      look: { style: "board", textSize: 3 },
    });
    const tv = await pair("menu", { menuId: lunchId });
    const gone = await call(`/kitchen/menus/${lunchId}`, owner, "DELETE");
    expect(gone.status).toBe(400);
    expect(((await gone.json()) as Json).error).toContain('still used by the screen "TV menu"');
    await call(`/kitchen/screens/${tv.id}`, owner, "DELETE");
  });
});

describe("what a screen is given", () => {
  it("is the live menu in the look of the menu it names, customer fields only", async () => {
    const tv = await pair("menu", { menuId: lunchId });
    const res = await call("/screen/menu", tv.cookie);
    const answer = (await res.clone().json()) as Json;
    expect(answer).toMatchObject({
      kind: "built",
      menuName: "Lunch",
      look: { style: "cards", theme: "dark", brand: "#f5d38a", headingFont: "lora" },
    });
    expect(answer.categories.map((c: Json) => `${c.name}: ${c.items.map((i: Json) => `${i.name} ${i.priceCents}`)}`)).toEqual([
      "Starters: Soup 700",
    ]);
    const keys = new Set([...(await res.text()).matchAll(/"([A-Za-z_]+)":/g)].map((m) => m[1]));
    expect([...keys].sort()).toEqual(
      [
        "allergens",
        "body",
        "brand",
        "bodyFont",
        "categories",
        "contains",
        "currency",
        "description",
        "fontStacks",
        "heading",
        "headingFont",
        "id",
        "items",
        "kind",
        "known",
        "look",
        "logo",
        "mayContain",
        "menuName",
        "name",
        "ownFonts",
        "priceCents",
        "priceColumns",
        "priceHeaders",
        "showAllergens",
        "showLogo",
        "showPrices",
        "soldOut",
        "style",
        "textSize",
        "theme",
        "title",
        "version",
      ].sort(),
    );
  });

  it("follows a price change by itself, and says 'unchanged' while nothing moved", async () => {
    const tv = await pair("menu", { menuId: lunchId });
    const first = await call("/screen/menu", tv.cookie);
    const etag = first.headers.get("etag")!;
    expect((await call("/screen/menu", tv.cookie, "GET", undefined, { "if-none-match": etag })).status).toBe(304);
    const items = (await (await call("/kitchen/menu", owner)).json()) as Json[];
    const soup = items.find((i) => i.name === "Soup")!;
    const put = await call(`/kitchen/menu/${soup.id}`, owner, "PUT", {
      name: "Soup",
      category: "Starters",
      prices: [{ channel: "dine_in", priceCents: 850, vatPercent: 12 }],
      components: [{ ingredientId: flourId, qty: 100, unit: "g" }],
    });
    expect(put.status).toBe(200);
    const after = await call("/screen/menu", tv.cookie, "GET", undefined, { "if-none-match": etag });
    expect(after.status).toBe(200);
    expect(((await after.json()) as Json).categories[0].items[0].priceCents).toBe(850);
  });

  it("keeps a screen with no built menu on the plain list", async () => {
    const tv = await pair("menu", { channel: "dine_in", categories: [] });
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(answer.kind).toBeUndefined();
    expect(answer.categories.map((c: Json) => c.name)).toEqual(["Mains", "Starters"]);
  });
});

describe("schedules", () => {
  it("pick a menu by day and time on the site's clock, and show a notice outside every window", async () => {
    const made = await call("/kitchen/menu-schedules", owner, "POST", {
      name: "Week",
      entries: [
        { menuId: lunchId, days: ["mon", "tue", "wed", "thu", "fri"], windows: "11:30-14:30" },
        { menuId: dinnerId, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], windows: "18:00-23:00" },
      ],
      outside: { kind: "notice", notice: "Closed. Back at 18:00." },
    });
    expect(made.status).toBe(201);
    scheduleId = ((await made.json()) as Json).schedule.id;
    const at = (iso: string) => call(`/kitchen/menu-schedules/${scheduleId}/preview?at=${Date.parse(iso)}&site=${siteId}`, owner);
    // Wednesday 2027-01-13, Brussels is UTC+1.
    expect(((await (await at("2027-01-13T11:00:00Z")).json()) as Json).menuName).toBe("Lunch");
    expect(((await (await at("2027-01-13T18:30:00Z")).json()) as Json).menuName).toBe("Dinner");
    expect(await (await at("2027-01-13T14:00:00Z")).json()).toMatchObject({ kind: "outside", notice: "Closed. Back at 18:00." });
    expect(((await (await at("2027-01-16T11:00:00Z")).json()) as Json).kind).toBe("outside"); // Saturday: no lunch
  });

  it("refuse another business's menu, a line with no day, and a time that isn't one", async () => {
    const bad = (entries: unknown) => call("/kitchen/menu-schedules", owner, "POST", { name: "X", entries });
    expect((await (await bad([{ menuId: "nope", days: ["mon"], windows: "" }])).json()) as Json).toMatchObject({ field: "entries" });
    expect((await bad([{ menuId: lunchId, days: [], windows: "" }])).status).toBe(400);
    expect((await bad([{ menuId: lunchId, days: ["mon"], windows: "after lunch" }])).status).toBe(400);
    expect((await bad("nope")).status).toBe(400);
  });

  it("are what a screen follows: it gets the menu that holds the moment, or a blank answer", async () => {
    const all = await call("/kitchen/menu-schedules", owner, "POST", {
      name: "Always dinner",
      entries: [{ menuId: dinnerId, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], windows: "" }],
    });
    const allId = ((await all.json()) as Json).schedule.id;
    const tv = await pair("menu", { scheduleId: allId, menuId: lunchId });
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(answer).toMatchObject({ kind: "built", menuName: "Dinner" }); // a schedule wins over a menu named beside it
    const none = await call("/kitchen/menu-schedules", owner, "POST", {
      name: "Never",
      entries: [{ menuId: dinnerId, days: ["mon"], windows: "03:00-03:01" }],
    });
    const neverId = ((await none.json()) as Json).schedule.id;
    expect((await call(`/kitchen/menu-schedules/${neverId}`, owner, "DELETE")).status).toBe(200);
    const used = await call(`/kitchen/menu-schedules/${allId}`, owner, "DELETE");
    expect(used.status).toBe(400);
    expect(((await used.json()) as Json).error).toContain("still used by the screen");
    allSchedule = allId;
  });

  it("show a fallback menu when nothing is scheduled: the schedule's own, else the one the business set, else the notice", async () => {
    // Wednesday 15:00 in Brussels: between lunch and dinner on "Week", which has a notice and no fallback of its own.
    const quiet = async () =>
      (await (
        await call(`/kitchen/menu-schedules/${scheduleId}/preview?at=${Date.parse("2027-01-13T14:00:00Z")}&site=${siteId}`, owner)
      ).json()) as Json;
    const put = (id: string, outside: unknown) => call(`/kitchen/menu-schedules/${id}`, owner, "PUT", { outside });
    expect(await quiet()).toMatchObject({ kind: "outside", notice: "Closed. Back at 18:00." });
    // One fallback in the business, on another schedule: this one borrows it.
    expect((await put(allSchedule, { kind: "nothing", menuId: lunchId })).status).toBe(200);
    expect(await quiet()).toMatchObject({ kind: "built", menuName: "Lunch" });
    // A second, different fallback: no single answer, so the notice as before.
    const third = await call("/kitchen/menu-schedules", owner, "POST", {
      name: "Third",
      entries: [{ menuId: lunchId, days: ["mon"], windows: "03:00-03:01" }],
      outside: { kind: "nothing", menuId: dinnerId },
    });
    expect(third.status).toBe(201);
    expect(await quiet()).toMatchObject({ kind: "outside", notice: "Closed. Back at 18:00." });
    // Its own fallback wins over the others, and its notice is kept beside it.
    expect((await put(scheduleId, { kind: "notice", notice: "Closed. Back at 18:00.", menuId: dinnerId })).status).toBe(200);
    expect(await quiet()).toMatchObject({ kind: "built", menuName: "Dinner" });
    const bad = await put(scheduleId, { kind: "nothing", menuId: "nope" });
    expect(bad.status).toBe(400);
    expect((await bad.json()) as Json).toMatchObject({ field: "outside" });
    // As it was, for what follows.
    const thirdId = ((await third.json()) as Json).schedule.id;
    expect((await call(`/kitchen/menu-schedules/${thirdId}`, owner, "DELETE")).status).toBe(200);
    expect((await put(allSchedule, { kind: "nothing" })).status).toBe(200);
    expect((await put(scheduleId, { kind: "notice", notice: "Closed. Back at 18:00." })).status).toBe(200);
    expect(await quiet()).toMatchObject({ kind: "outside", notice: "Closed. Back at 18:00." });
  });
});

describe("a picture for when nothing is scheduled", () => {
  const putPicture = (id: string, bytes: Uint8Array, sendLength = true) =>
    app.request(`${BASE}/api/kitchen/menu-schedules/${id}/picture`, {
      method: "PUT",
      headers: {
        cookie: owner,
        origin: BASE,
        "content-type": "application/octet-stream",
        ...(sendLength ? { "content-length": String(bytes.length) } : {}),
      },
      body: bytes as Uint8Array<ArrayBuffer>,
    });
  // A PNG header that says how large the picture is (never drawn here).
  const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
  const sized = new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    0,
    0,
    0,
    13,
    0x49,
    0x48,
    0x44,
    0x52,
    ...u32(1920),
    ...u32(1080),
    8,
    2,
    0,
    0,
    0,
  ]);

  it("is uploaded to the schedule, shown on its screens between the times, and gives way to the schedule's own menu", async () => {
    // Wednesday 15:00 in Brussels: between lunch and dinner on "Week".
    const quiet = async () =>
      (await (
        await call(`/kitchen/menu-schedules/${scheduleId}/preview?at=${Date.parse("2027-01-13T14:00:00Z")}&site=${siteId}`, owner)
      ).json()) as Json;
    const put = (outside: unknown) => call(`/kitchen/menu-schedules/${scheduleId}`, owner, "PUT", { outside });
    expect((await call(`/kitchen/menu-schedules/${scheduleId}/picture`, owner)).status).toBe(404);
    expect((await putPicture(scheduleId, sized, false)).status).toBe(411);
    expect((await putPicture(scheduleId, new TextEncoder().encode("not a picture"))).status).toBe(400);
    expect((await putPicture("nope", sized)).status).toBe(400);
    // Chosen but not uploaded yet: a blank screen.
    expect((await put({ kind: "picture" })).status).toBe(200);
    expect(await quiet()).toMatchObject({ kind: "outside", notice: null, picture: null });
    const set = await putPicture(scheduleId, sized);
    expect(set.status).toBe(200);
    const pictureId = ((await set.json()) as Json).schedule.outside.picture.imageId as string;
    expect(await quiet()).toMatchObject({ kind: "outside", notice: null, picture: { id: pictureId, width: 1920, height: 1080 } });
    expect((await call(`/kitchen/menu-schedules/${scheduleId}/picture`, owner)).headers.get("content-type")).toBe("image/png");
    // The schedule's own picture comes before a menu borrowed from another schedule, and after its own menu.
    expect(
      (await call(`/kitchen/menu-schedules/${allSchedule}`, owner, "PUT", { outside: { kind: "nothing", menuId: lunchId } })).status,
    ).toBe(200);
    expect(await quiet()).toMatchObject({ kind: "outside", picture: { id: pictureId } });
    expect((await put({ kind: "picture", menuId: dinnerId })).status).toBe(200);
    expect(await quiet()).toMatchObject({ kind: "built", menuName: "Dinner" });
    expect((await put({ kind: "picture" })).status).toBe(200);
    expect((await call(`/kitchen/menu-schedules/${allSchedule}`, owner, "PUT", { outside: { kind: "nothing" } })).status).toBe(200);
    // A menu screen gets the picture by the id its answer names; another kind of screen and a stranger get nothing.
    const tv = await pair("menu", { scheduleId });
    const served = await call(`/screen/menu-picture/${pictureId}`, tv.cookie);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    const display = await pair("display", {});
    expect((await call(`/screen/menu-picture/${pictureId}`, display.cookie)).status).toBe(403);
    expect((await call(`/screen/menu-picture/${pictureId}`, "")).status).toBe(401);
    // Back to the notice: the picture is deleted with the choice.
    expect((await put({ kind: "notice", notice: "Closed. Back at 18:00." })).status).toBe(200);
    expect((await call(`/screen/menu-picture/${pictureId}`, tv.cookie)).status).toBe(404);
    expect(await quiet()).toMatchObject({ kind: "outside", notice: "Closed. Back at 18:00.", picture: null });
    expect((await call(`/kitchen/screens/${tv.id}`, owner, "DELETE")).status).toBeLessThan(500);
    expect((await call(`/kitchen/screens/${display.id}`, owner, "DELETE")).status).toBeLessThan(500);
  });
});

describe("the logo", () => {
  it("is one PNG or JPG up to 2 MB, sent with its size, and shown on a screen from this server only", async () => {
    expect((await putLogo(png(), false)).status).toBe(411);
    expect((await putLogo(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).status).toBe(400);
    const big = new Uint8Array(2 * 1024 * 1024 + 10);
    big.set(png());
    expect((await putLogo(big)).status).toBe(413);
    const set = await putLogo(png(7));
    expect(set.status).toBe(200);
    const logo = ((await set.json()) as Json).logo as string;
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).logo).toBe(logo);
    const tv = await pair("menu", { menuId: lunchId });
    expect(((await (await call("/screen/menu", tv.cookie)).json()) as Json).logo).toBe(logo);
    const pic = await call("/screen/menu-logo", tv.cookie);
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/png");
    expect(pic.headers.get("x-content-type-options")).toBe("nosniff");
    // A screen that is not a menu screen gets no logo.
    const display = await pair("display", {});
    expect((await call("/screen/menu-logo", display.cookie)).status).toBe(403);
    expect((await call("/screen/menu-logo", "")).status).toBe(401);
    expect((await call("/kitchen/menu-logo", owner, "DELETE")).status).toBe(200);
    expect((await call("/screen/menu-logo", tv.cookie)).status).toBe(404);
    expect(((await (await call("/screen/menu", tv.cookie)).json()) as Json).logo).toBeNull();
  });

  it("is hidden by the menu's own switch", async () => {
    await putLogo(png(9));
    await call(`/kitchen/menus/${dinnerId}`, owner, "PUT", { look: { showLogo: false } });
    const preview = (await (await call("/kitchen/menus/preview", owner, "POST", { look: { showLogo: false } })).json()) as Json;
    expect(preview.logo).toBeNull();
    const shown = (await (await call("/kitchen/menus/preview", owner, "POST", { look: { showLogo: true } })).json()) as Json;
    expect(shown.logo).toEqual(expect.any(String));
  });
});

describe("price columns", () => {
  it("give each dish its price per kind of sale chosen, and nothing for a kind it is not sold in", async () => {
    // A pie sold at the table for 9.00 and to take away for 8.00; never delivered.
    const pie = await call("/kitchen/menu", owner, "POST", {
      name: "Pie",
      category: "Starters",
      prices: [
        { channel: "dine_in", priceCents: 900, vatPercent: 12 },
        { channel: "takeaway", priceCents: 800, vatPercent: 6 },
      ],
      components: [{ ingredientId: flourId, qty: 100, unit: "g" }],
    });
    expect(pie.status).toBe(201);
    const bad = await call("/kitchen/menus", owner, "POST", { name: "Columns", look: { priceColumns: ["drive-through"] } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "priceColumns" });
    const made = await call("/kitchen/menus", owner, "POST", {
      name: "Columns",
      channel: "takeaway",
      categories: ["Starters"],
      look: { priceColumns: ["delivery", "dine_in", "takeaway"], priceHeaders: "icons" },
    });
    expect(made.status).toBe(201);
    const menu = ((await made.json()) as Json).menu;
    expect(menu.look).toMatchObject({ priceColumns: ["dine_in", "takeaway", "delivery"], priceHeaders: "icons" });
    const tv = await pair("menu", { menuId: menu.id });
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    const items = Object.fromEntries(answer.categories.flatMap((c: Json) => c.items.map((i: Json) => [i.name, i])));
    // The menu's own kind is takeaway, so `priceCents` is the takeaway price; the columns carry all three.
    expect(items.Pie).toMatchObject({ priceCents: 800, prices: { dine_in: 900, takeaway: 800, delivery: null } });
    // The soup has a table price only (8.50 since the price change above).
    expect(items.Soup.prices).toEqual({ dine_in: 850, takeaway: null, delivery: null });
    expect(JSON.stringify(answer)).not.toMatch(/cost|margin|target|vat|ingredient/i);
    // Without columns the answer is as it always was: no `prices` at all.
    expect((await call(`/kitchen/menus/${menu.id}`, owner, "PUT", { look: { priceColumns: [] } })).status).toBe(200);
    const plain = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(plain.categories.flatMap((c: Json) => c.items).every((i: Json) => !("prices" in i))).toBe(true);
    expect((await call(`/kitchen/screens/${tv.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/kitchen/menus/${menu.id}`, owner, "DELETE")).status).toBe(200);
  });
});

describe("a menu with its own dishes", () => {
  it("shows only those dishes, in its order, under category headings, and skips a hidden one", async () => {
    const dishes = (await (await call("/kitchen/menu", owner)).json()) as { id: string; name: string }[];
    const soup = dishes.find((d) => d.name === "Soup")!.id;
    const steak = dishes.find((d) => d.name === "Steak")!.id;
    const made = await call("/kitchen/menus", owner, "POST", { name: "Picked", dishIds: [steak, soup] });
    expect(made.status).toBe(201);
    const menu = ((await made.json()) as Json).menu as Json;
    expect(menu.dishIds).toEqual([steak, soup]);
    const tv = await pair("menu", { menuId: menu.id });
    const names = async () =>
      (((await (await call("/screen/menu", tv.cookie)).json()) as Json).categories as Json[]).map(
        (c) => `${c.name}: ${c.items.map((i: Json) => i.name)}`,
      );
    // Mains come first because the steak is the first dish; the category choice plays no part.
    expect(await names()).toEqual(["Mains: Steak", "Starters: Soup"]);
    // Changing the order, and leaving dishIds out on a later save keeps it.
    await call(`/kitchen/menus/${menu.id}`, owner, "PUT", { dishIds: [soup, steak] });
    await call(`/kitchen/menus/${menu.id}`, owner, "PUT", { name: "Picked again" });
    expect(await names()).toEqual(["Starters: Soup", "Mains: Steak"]);
    // A dish that is not the business's own is refused; null goes back to the categories.
    const bad = await call(`/kitchen/menus/${menu.id}`, owner, "PUT", { dishIds: ["nope"] });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as Json).field).toBe("dishIds");
    await call(`/kitchen/menus/${menu.id}`, owner, "PUT", { dishIds: null });
    expect(await names()).toEqual(["Mains: Steak", "Starters: Pie,Soup"]);
  });
});
