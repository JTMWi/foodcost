import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { APP_ONLY } from "../src/api-v1.ts";

/* Picture menus (ADR 0029, amendment): the owner's artwork with boxes on it, what a screen is given for it, and what is refused. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let owner = "";
let siteId = "";
const dish: Record<string, string> = {};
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
/** A PNG header that says how large the picture is (nothing here draws it). */
const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const sized = (w: number, h: number) =>
  new Uint8Array([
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
    ...u32(w),
    ...u32(h),
    8,
    2,
    0,
    0,
    0,
  ]);
const putPicture = (menuId: string, bytes: Uint8Array, sendLength = true, query = "") =>
  app.request(`${BASE}/api/kitchen/menus/${menuId}/picture${query}`, {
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
  for (const [name, category, cents] of [
    ["Soup", "Starters", 700],
    ["Steak", "Mains", 2400],
    ["Stew", "Mains", 1850],
  ] as const) {
    const res = await call("/kitchen/menu", owner, "POST", {
      name,
      category,
      prices: [{ channel: "dine_in", priceCents: cents, vatPercent: 12 }],
      components: [{ ingredientId: flour.id, qty: 100, unit: "g" }],
    });
    expect(res.status).toBe(201);
    dish[name] = ((await res.json()) as { id: string }).id;
  }
}, 30_000);
afterAll(async () => {
  await db.close();
});

let boardId = "";
let pictureId = "";
const box = (id: string, kind: string, itemId: string, y: number) => ({
  id,
  kind,
  itemId,
  x: 0.7,
  y,
  w: 0.2,
  h: 0.05,
  font: "lora",
  size: 0.04,
  color: "#ffffff",
  bold: true,
  align: "right",
  patch: null,
});

describe("a picture menu", () => {
  it("is made without a picture, takes one with its size read from the bytes, and stays off the API", async () => {
    expect(APP_ONLY.test("/menus/x/picture")).toBe(true);
    expect(APP_ONLY.test("/menus/x/dishes")).toBe(true);
    const made = await call("/kitchen/menus", owner, "POST", { name: "Board", kind: "picture" });
    expect(made.status).toBe(201);
    const menu = ((await made.json()) as Json).menu;
    boardId = menu.id;
    expect(menu).toMatchObject({ kind: "picture", picture: null, layout: { bars: "#000000", soldOut: "words", boxes: [] } });
    expect((await call(`/kitchen/menus/${boardId}/picture`, owner)).status).toBe(404);

    // An upload has to say its size first, and has to be a picture.
    expect((await putPicture(boardId, sized(1920, 1080), false)).status).toBe(411);
    const notOne = await putPicture(boardId, new TextEncoder().encode("<svg onload=alert(1)></svg>   "));
    expect(notOne.status).toBe(400);
    expect(await notOne.json()).toMatchObject({ field: "file", error: expect.stringContaining("PNG, JPG or PDF") });

    const put = await putPicture(boardId, sized(1920, 1080));
    expect(put.status).toBe(200);
    const sent = (await put.json()) as Json;
    expect(sent.pages).toBe(1);
    expect(sent.menu.picture).toMatchObject({ width: 1920, height: 1080 });
    pictureId = sent.menu.picture.imageId;
    expect((await putPicture(boardId, sized(1920, 1080), true, "?page=2")).status).toBe(400);
    const served = await call(`/kitchen/menus/${boardId}/picture`, owner);
    expect(served.status).toBe(200);
    expect(served.headers.get("content-type")).toBe("image/png");
    expect(served.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("offers the dishes a box can name, as a guest would see them: no cost, no margin", async () => {
    const res = await call(`/kitchen/menus/${boardId}/dishes`, owner);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as Json;
    expect(answer.currency).toBe("EUR");
    expect(answer.dishes).toMatchObject([
      { id: dish.Steak, category: "Mains", name: "Steak", priceCents: 2400, soldOut: false },
      { id: dish.Stew, category: "Mains", name: "Stew", priceCents: 1850, soldOut: false },
      { id: dish.Soup, category: "Starters", name: "Soup", priceCents: 700, soldOut: false },
    ]);
    expect((await call("/kitchen/menus/nothing/dishes", owner)).status).toBe(404);
  });

  it("saves boxes for the business's own dishes and refuses a box for a dish of nobody, with which box it is", async () => {
    const bad = await call(`/kitchen/menus/${boardId}`, owner, "PUT", {
      layout: { boxes: [box("b1", "price", dish.Soup!, 0.2), box("b2", "price", "no-such-dish", 0.3)] },
    });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "boxes", error: expect.stringContaining("Box 2 names a dish") });
    const over = await call(`/kitchen/menus/${boardId}`, owner, "PUT", {
      layout: { boxes: [{ ...box("b1", "price", dish.Soup!, 0.2), x: 0.9 }] },
    });
    expect(await over.json()).toMatchObject({ field: "boxes", error: expect.stringContaining("over the edge") });
    const wrong = await call(`/kitchen/menus/${boardId}`, owner, "PUT", { layout: "boxes" });
    expect(wrong.status).toBe(400);

    const ok = await call(`/kitchen/menus/${boardId}`, owner, "PUT", {
      name: "Board",
      layout: {
        bars: "#101010",
        boxes: [
          box("b1", "price", dish.Soup!, 0.2),
          box("b2", "name", dish.Steak!, 0.3),
          box("b3", "soldout", dish.Steak!, 0.4),
          box("b4", "price", dish.Stew!, 0.5),
        ],
      },
    });
    expect(ok.status).toBe(200);
    const listed = ((await (await call("/kitchen/menus", owner)).json()) as Json).menus.find((m: Json) => m.id === boardId);
    expect(listed.layout.boxes.map((b: Json) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);
    expect(listed.layout.bars).toBe("#101010");
    // A built menu takes no boxes.
    const built = ((await (await call("/kitchen/menus", owner, "POST", { name: "Plain" })).json()) as Json).menu;
    expect(built.kind).toBe("built");
    expect((await call(`/kitchen/menus/${built.id}`, owner, "PUT", { layout: { boxes: [] } })).status).toBe(400);
    expect((await putPicture(built.id, sized(10, 10))).status).toBe(400);
    expect((await call(`/kitchen/menus/${built.id}`, owner, "DELETE")).status).toBe(200);
  });
});

describe("a picture menu on a screen", () => {
  let tv: { id: string; cookie: string };

  it("gets the picture, the boxes and only the dishes the boxes name, with customer fields and nothing else", async () => {
    tv = await pair("menu", { menuId: boardId });
    const res = await call("/screen/menu", tv.cookie);
    expect(res.status).toBe(200);
    const answer = (await res.json()) as Json;
    expect(Object.keys(answer).sort()).toEqual(
      [
        "bars",
        "boxes",
        "channel",
        "currency",
        "dishes",
        "fontStacks",
        "kind",
        "menuName",
        "ownFonts",
        "picture",
        "priceFormat",
        "soldOut",
        "version",
      ].sort(),
    );
    expect(answer).toMatchObject({
      kind: "picture",
      menuName: "Board",
      currency: "EUR",
      bars: "#101010",
      soldOut: "words",
      priceFormat: "symbol",
      picture: { id: pictureId, width: 1920, height: 1080 },
    });
    expect(answer.dishes).toMatchObject({
      [dish.Soup!]: { name: "Soup", priceCents: 700, soldOut: false },
      [dish.Steak!]: { name: "Steak", priceCents: 2400, soldOut: false },
      [dish.Stew!]: { name: "Stew", priceCents: 1850, soldOut: false },
    });
    expect(Object.keys(answer.dishes).sort()).toEqual([dish.Soup!, dish.Steak!, dish.Stew!].sort());
    // What a dish gives a box: what a guest may read, and nothing else.
    expect(Object.keys(answer.dishes[dish.Soup!]).sort()).toEqual(["allergens", "description", "name", "priceCents", "soldOut"]);
    expect(Object.keys(answer.dishes[dish.Soup!].allergens).sort()).toEqual(["contains", "known", "mayContain"]);
    expect(Object.keys(answer.boxes[0]).sort()).toEqual(
      ["align", "bold", "channel", "color", "font", "h", "icon", "id", "itemId", "kind", "patch", "size", "text", "w", "x", "y"].sort(),
    );
    expect(answer.fontStacks).toEqual({ lora: expect.stringMatching(/^"Lora", Georgia/) });
    expect(JSON.stringify(answer)).not.toMatch(/cost|margin|target|vat|ingredient/i);
    // Unchanged until something a guest sees changes.
    const etag = res.headers.get("etag")!;
    expect((await call("/screen/menu", tv.cookie, "GET", undefined, { "if-none-match": etag })).status).toBe(304);
  });

  it("serves the artwork to a menu screen by the id the answer gave, and no other picture", async () => {
    const pic = await call(`/screen/menu-picture/${pictureId}`, tv.cookie);
    expect(pic.status).toBe(200);
    expect(pic.headers.get("content-type")).toBe("image/png");
    expect(pic.headers.get("cache-control")).toContain("immutable");
    expect((await call("/screen/menu-picture/not-a-picture", tv.cookie)).status).toBe(404);
    expect((await call(`/screen/menu-picture/${pictureId}`, "")).status).toBe(401);
    const display = await pair("display", {});
    expect((await call(`/screen/menu-picture/${pictureId}`, display.cookie)).status).toBe(403);
  });

  it("shows a dish sold out the next time it asks, and a new price", async () => {
    const before = await call("/screen/menu", tv.cookie);
    const etag = before.headers.get("etag")!;
    expect((await call(`/kitchen/menu/${dish.Steak}/sold-out`, owner, "PUT", { soldOut: true })).status).toBe(200);
    const after = await call("/screen/menu", tv.cookie, "GET", undefined, { "if-none-match": etag });
    expect(after.status).toBe(200);
    const answer = (await after.json()) as Json;
    expect(answer.dishes[dish.Steak!]).toMatchObject({ name: "Steak", priceCents: 2400, soldOut: true });
    expect(answer.dishes[dish.Soup!].soldOut).toBe(false);
  });

  it("leaves out a dish that was removed from the menu, so its box shows nothing and the other boxes stay", async () => {
    expect((await call(`/kitchen/menu/${dish.Stew}`, owner, "DELETE")).status).toBe(200);
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(Object.keys(answer.dishes).sort()).toEqual([dish.Soup!, dish.Steak!].sort());
    expect(answer.boxes.map((b: Json) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);
    // The back office list no longer offers it either.
    const offered = ((await (await call(`/kitchen/menus/${boardId}/dishes`, owner)).json()) as Json).dishes;
    expect(offered.map((d: Json) => d.name)).toEqual(["Steak", "Soup"]);
    // And the list of menus counts the one box (b4, the stew's price) that shows nothing now.
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).gone).toEqual({ [boardId]: 1 });
  });

  it("writes prices as the menu is set: the answer says how, and a way nobody knows is refused", async () => {
    const before = await call("/screen/menu", tv.cookie);
    const bad = await call(`/kitchen/menus/${boardId}`, owner, "PUT", { layout: { price: "words" } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "price" });
    expect((await call(`/kitchen/menus/${boardId}`, owner, "PUT", { layout: { price: "short" } })).status).toBe(200);
    const after = await call("/screen/menu", tv.cookie, "GET", undefined, { "if-none-match": before.headers.get("etag")! });
    // The screen draws again: the format is part of what a guest sees.
    expect(after.status).toBe(200);
    const answer = (await after.json()) as Json;
    expect(answer.priceFormat).toBe("short");
    // Only the format was sent: the boxes are as they were.
    expect(answer.boxes).toHaveLength(4);
  });

  it("takes a note, a description and allergens, and puts the layout from before that save back", async () => {
    const saved = await call(`/kitchen/menus/${boardId}`, owner, "PUT", {
      layout: {
        boxes: [
          box("b1", "price", dish.Soup!, 0.2),
          { ...box("n1", "note", "", 0.3), text: " Soup of the  day " },
          box("d1", "description", dish.Soup!, 0.4),
          box("a1", "allergens", dish.Soup!, 0.5),
        ],
      },
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as Json).menu.canPutBack).toBe(true);
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(answer.boxes.map((b: Json) => [b.id, b.kind, b.itemId, b.text])).toEqual([
      ["b1", "price", dish.Soup, ""],
      ["n1", "note", "", "Soup of the day"],
      ["d1", "description", dish.Soup, ""],
      ["a1", "allergens", dish.Soup, ""],
    ]);
    // A note names no dish, so only the soup is sent, and no box counts as gone.
    expect(Object.keys(answer.dishes)).toEqual([dish.Soup]);
    expect(answer.dishes[dish.Soup!].description).toBeNull();
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).gone).toEqual({});
    // A note without words is refused, with which box it is.
    const empty = await call(`/kitchen/menus/${boardId}`, owner, "PUT", {
      layout: { boxes: [{ ...box("n1", "note", "", 0.3), text: " " }] },
    });
    expect(await empty.json()).toMatchObject({ field: "boxes", error: expect.stringContaining("Box 1: type the words of the note") });

    const back = await call(`/kitchen/menus/${boardId}/layout-back`, owner, "POST");
    expect(back.status).toBe(200);
    expect(((await back.json()) as Json).menu.layout.boxes.map((b: Json) => b.id)).toEqual(["b1", "b2", "b3", "b4"]);
    expect(((await (await call("/screen/menu", tv.cookie)).json()) as Json).boxes).toHaveLength(4);
    expect((await call("/kitchen/menus/nobody/layout-back", owner, "POST")).status).toBe(400);
    expect(APP_ONLY.test("/menus/x/layout-back")).toBe(true);
    expect(APP_ONLY.test("/menus/x/layout-file")).toBe(true);
  });

  it("gives the layout as a file with the names of its dishes, and reads one back without saving: by id, by name, or left out", async () => {
    const got = await call(`/kitchen/menus/${boardId}/layout-file`, owner);
    expect(got.status).toBe(200);
    expect(got.headers.get("content-disposition")).toBe('attachment; filename="Board layout.json"');
    const file = (await got.json()) as Json;
    expect(file).toMatchObject({ foodcostLayout: 1, name: "Board" });
    expect(file.dishes[dish.Soup!]).toBe("Soup");
    expect(JSON.stringify(file)).not.toMatch(/priceCents|margin|"cost/i);
    // The stew was removed from the menu: its box (b4) finds no dish and is left out. The other three keep theirs by id.
    const read = await call(`/kitchen/menus/${boardId}/layout-file`, owner, "POST", { file });
    expect(read.status).toBe(200);
    const result = (await read.json()) as Json;
    expect(result).toMatchObject({ byName: 0, dropped: 1 });
    expect(result.layout.boxes.map((b: Json) => b.id)).toEqual(["b1", "b2", "b3"]);
    // A file from another business: the soup has another id there and is found by its name.
    const theirs = {
      ...file,
      dishes: { other: "soup" },
      layout: { ...file.layout, boxes: [{ ...file.layout.boxes[0], itemId: "other" }] },
    };
    const byName = (await (await call(`/kitchen/menus/${boardId}/layout-file`, owner, "POST", { file: theirs })).json()) as Json;
    expect(byName).toMatchObject({ byName: 1, dropped: 0 });
    expect(byName.layout.boxes[0].itemId).toBe(dish.Soup);
    const bad = await call(`/kitchen/menus/${boardId}/layout-file`, owner, "POST", { file: { hello: 1 } });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ field: "file" });
    // Reading saved nothing.
    const listed = ((await (await call("/kitchen/menus", owner)).json()) as Json).menus.find((m: Json) => m.id === boardId);
    expect(listed.layout.boxes).toHaveLength(4);
  });

  it("shows several menus in turn: the screen asks for each by its place and hears how many there are and how long each stays", async () => {
    const plain = ((await (await call("/kitchen/menus", owner, "POST", { name: "Plain list" })).json()) as Json).menu;
    const turning = await pair("menu", { menuIds: [boardId, plain.id, boardId], turnSeconds: 15 });
    const first = await call("/screen/menu", turning.cookie);
    expect(await first.json()).toMatchObject({ kind: "picture", menuName: "Board", turn: { count: 2, seconds: 15 } });
    const second = await call("/screen/menu?n=1", turning.cookie);
    expect(await second.json()).toMatchObject({ kind: "built", menuName: "Plain list", turn: { count: 2, seconds: 15 } });
    // Past the end it starts again.
    expect(await (await call("/screen/menu?n=2", turning.cookie)).json()).toMatchObject({ kind: "picture" });
    expect(first.headers.get("etag")).not.toBe(second.headers.get("etag"));
    expect(
      (await call("/screen/menu?n=1", turning.cookie, "GET", undefined, { "if-none-match": second.headers.get("etag")! })).status,
    ).toBe(304);
    // A menu a turn names is in use.
    const refused = await call(`/kitchen/menus/${plain.id}`, owner, "DELETE");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: expect.stringContaining("still used by the screen") });
    expect((await call(`/kitchen/screens/${turning.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/kitchen/menus/${plain.id}`, owner, "DELETE")).status).toBe(200);
  });

  it("keeps the boxes when the picture is replaced, deletes the old picture, and follows a schedule like any menu", async () => {
    const put = await putPicture(boardId, sized(1080, 1920));
    expect(put.status).toBe(200);
    const next = ((await put.json()) as Json).menu.picture.imageId;
    expect(next).not.toBe(pictureId);
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(answer.picture).toEqual({ id: next, width: 1080, height: 1920 });
    expect(answer.boxes).toHaveLength(4);
    expect((await call(`/screen/menu-picture/${pictureId}`, tv.cookie)).status).toBe(404);

    const plan = await call("/kitchen/menu-schedules", owner, "POST", {
      name: "Always",
      entries: [{ menuId: boardId, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"], windows: "" }],
    });
    expect(plan.status).toBe(201);
    const scheduleId = ((await plan.json()) as Json).schedule.id;
    const followed = (await (await call(`/kitchen/menu-schedules/${scheduleId}/preview`, owner)).json()) as Json;
    expect(followed).toMatchObject({ kind: "picture", menuName: "Board" });
    // In use: not removed. Free: removed with its picture.
    expect((await call(`/kitchen/menus/${boardId}`, owner, "DELETE")).status).toBe(400);
    expect((await call(`/kitchen/menu-schedules/${scheduleId}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/kitchen/screens/${tv.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/kitchen/menus/${boardId}`, owner, "DELETE")).status).toBe(200);
    expect(await db.kysely.selectFrom("images").select("id").where("id", "=", next).execute()).toEqual([]);
  });
});

describe("prices per kind of sale on a picture menu", () => {
  it("changes the menu's own kind, lets a box name its own, sends only the kinds asked for, and takes a header", async () => {
    // A pie sold at the table for 9.00 and to take away for 8.00; never delivered.
    const made = await call("/kitchen/menu", owner, "POST", {
      name: "Pie",
      category: "Mains",
      prices: [
        { channel: "dine_in", priceCents: 900, vatPercent: 12 },
        { channel: "takeaway", priceCents: 800, vatPercent: 6 },
      ],
      components: [{ ingredientId: ((await (await call("/kitchen/ingredients", owner)).json()) as Json[])[0]!.id, qty: 100, unit: "g" }],
    });
    expect(made.status).toBe(201);
    const pie = ((await made.json()) as Json).id as string;
    const menu = ((await (await call("/kitchen/menus", owner, "POST", { name: "Three", kind: "picture" })).json()) as Json).menu;
    expect(menu.channel).toBe("dine_in");
    // The editor's list has every kind of price of every dish.
    const list = (await (await call(`/kitchen/menus/${menu.id}/dishes`, owner)).json()) as Json;
    expect(list.dishes.find((d: Json) => d.id === pie)).toMatchObject({
      priceCents: 900,
      prices: { dine_in: 900, takeaway: 800, delivery: null },
    });

    const refused = await call(`/kitchen/menus/${menu.id}`, owner, "PUT", {
      layout: { boxes: [{ ...box("p1", "price", pie, 0.2), channel: "drive-through" }] },
    });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as Json).error).toContain("Box 1: choose dine in, takeaway or delivery");
    // The three buttons: the menu moves to takeaway. One box keeps the table price, one has none for delivery, and two headers.
    const saved = await call(`/kitchen/menus/${menu.id}`, owner, "PUT", {
      channel: "takeaway",
      layout: {
        boxes: [
          box("p1", "price", pie, 0.2),
          { ...box("p2", "price", pie, 0.3), channel: "dine_in" },
          { ...box("p3", "price", pie, 0.4), channel: "delivery" },
          { ...box("h1", "channel", "", 0.5), channel: "dine_in", icon: true },
          box("h2", "channel", "", 0.6),
        ],
      },
    });
    expect(saved.status).toBe(200);
    expect(((await saved.json()) as Json).menu.channel).toBe("takeaway");
    const tv = await pair("menu", { menuId: menu.id });
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(answer.channel).toBe("takeaway");
    // The menu's own price is now the takeaway one; only the two kinds a box asked for come with it.
    expect(answer.dishes[pie]).toMatchObject({ priceCents: 800, prices: { dine_in: 900, delivery: null } });
    expect(Object.keys(answer.dishes[pie].prices).sort()).toEqual(["delivery", "dine_in"]);
    expect(answer.boxes.map((b: Json) => `${b.kind}:${b.channel}:${b.icon}`)).toEqual([
      "price:null:false",
      "price:dine_in:false",
      "price:delivery:false",
      "channel:dine_in:true",
      "channel:null:false",
    ]);
    // A header names no dish, so nothing counts as gone.
    const listed = (await (await call("/kitchen/menus", owner)).json()) as Json;
    expect(listed.gone?.[menu.id]).toBeUndefined();
    expect(JSON.stringify(answer)).not.toMatch(/priceCents":\s*"|margin|"cost|vat|ingredient/i);
    expect((await call(`/kitchen/screens/${tv.id}`, owner, "DELETE")).status).toBe(200);
    expect((await call(`/kitchen/menus/${menu.id}`, owner, "DELETE")).status).toBe(200);
  });
});
