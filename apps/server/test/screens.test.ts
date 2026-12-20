import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { shortName } from "../src/screen-routes.ts";

/* Paired screens (ADR 0029): a code, a cookie the page can't read, and only the answers of the screen's own mode. */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let makeApp: () => ReturnType<typeof createApp>;
let owner = "";
let siteId = "";

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const pair = async () => (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
const poll = (secret: string) => call("/screen/pair/poll", "", "POST", { secret });

/** A screen paired in a mode; returns its cookie. */
async function paired(mode: string, config: object = {}, name = "Screen"): Promise<{ cookie: string; id: string }> {
  const p = await pair();
  const made = await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name, mode, config });
  expect(made.status).toBe(201);
  const res = await poll(p.secret);
  const got = (await res.clone().json()) as { state: string };
  expect(got, `poll ${res.status}`).toMatchObject({ state: "paired" });
  return { cookie: cookies(res.headers), id: ((await made.json()) as { id: string }).id };
}

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "s".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  makeApp = () => createApp({ db, auth, baseURL: BASE });
  app = makeApp();
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  // A business starts with one site; give it opening hours.
  const sites = (await (await call("/kitchen/sites", owner)).json()) as { id: string; name: string }[];
  siteId = sites[0]!.id;
  expect(
    (await call(`/kitchen/sites/${siteId}`, owner, "PATCH", { name: "Main", hours: { mon: "11:30-14:30, 18:00-23:00" } })).status,
  ).toBe(200);
}, 30_000);
afterAll(async () => {
  await db.close();
});

describe("pairing a screen", () => {
  it("hands the token over once, as a cookie the page can't read, and never in the answer", async () => {
    const p = await pair();
    expect(p.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(((await (await poll(p.secret)).json()) as { state: string }).state).toBe("waiting");
    expect(
      (await call("/kitchen/screens", owner, "POST", { code: p.code.toLowerCase(), siteId, name: "Pass", mode: "kitchen" })).status,
    ).toBe(201);
    const res = await poll(p.secret);
    const setCookie = res.headers.getSetCookie().join(";");
    expect(setCookie).toMatch(/fc_screen=fcd_/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(JSON.stringify(await res.json())).not.toContain("fcd_");
    // The token was collected: a second ask finds nothing.
    expect(((await (await poll(p.secret)).json()) as { state: string }).state).toBe("expired");
  });

  it("refuses a code that isn't on a screen, a code used twice, and a code typed by someone who may not", async () => {
    const wrong = await call("/kitchen/screens", owner, "POST", { code: "AAAAAA", siteId, name: "Nope", mode: "display" });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toMatch(/isn't on a screen/);
    const p = await pair();
    expect((await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "One", mode: "display" })).status).toBe(201);
    expect((await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "Two", mode: "display" })).status).toBe(400);
    const q = await pair();
    expect((await call("/kitchen/screens", "", "POST", { code: q.code, siteId, name: "Anon", mode: "display" })).status).toBe(401);
  });

  it("pairs a code onto a screen that is listed without a pairing, and never onto one that is paired", async () => {
    const tv = await paired("display", { notice: "Open till late" }, "Window");
    // What a restored backup leaves: the screen's row, and no token for it.
    await db.kysely.deleteFrom("device_tokens").where("device_id", "=", tv.id).execute();
    const listed = async () =>
      ((await (await call("/kitchen/screens", owner)).json()) as { screens: { id: string; paired: boolean }[] }).screens.find(
        (x) => x.id === tv.id,
      );
    expect(await listed()).toMatchObject({ paired: false });
    expect((await call("/screen/config", tv.cookie)).status).toBe(401);

    expect((await call(`/kitchen/screens/${tv.id}/pair`, owner, "POST", { code: "ZZZZZZ" })).status).toBe(400);
    expect((await call(`/kitchen/screens/${tv.id}/pair`, owner, "POST", { code: 12 })).status).toBe(400);
    expect((await call("/kitchen/screens/no-such-screen/pair", owner, "POST", { code: "ZZZZZZ" })).status).toBe(400);
    const p = await pair();
    expect((await call(`/kitchen/screens/${tv.id}/pair`, owner, "POST", { code: p.code })).status).toBe(200);
    const res = await poll(p.secret);
    expect(await res.clone().json()).toEqual({ state: "paired" });
    const cookie = cookies(res.headers);
    // The same screen as before: its name and what it shows.
    const config = (await (await call("/screen/config", cookie)).json()) as { name: string; mode: string };
    expect(config).toMatchObject({ name: "Window", mode: "display" });
    expect(await listed()).toMatchObject({ paired: true });

    // A paired screen can't be taken over with a code, and the code stays free for a new screen.
    const other = await pair();
    const refused = await call(`/kitchen/screens/${tv.id}/pair`, owner, "POST", { code: other.code });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: string }).error).toMatch(/paired already/);
    expect((await call("/screen/config", cookie)).status).toBe(200);
    expect((await call("/kitchen/screens", owner, "POST", { code: other.code, siteId, name: "Bar", mode: "display" })).status).toBe(201);
  });

  it("says what is wrong with the name or the mode", async () => {
    const p = await pair();
    const noName = await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "  ", mode: "display" });
    expect(noName.status).toBe(400);
    const badMode = await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "Bad", mode: "toaster" });
    expect(badMode.status).toBe(400);
    expect(((await badMode.json()) as { error: string }).error).toMatch(/what the screen shows/);
  });
});

describe("what a screen may read", () => {
  it("answers 401 without the cookie, and with one that isn't a screen's", async () => {
    expect((await call("/screen/config", "")).status).toBe(401);
    expect((await call("/screen/config", "fc_screen=fcd_nonsense")).status).toBe(401);
  });

  it("gives each mode only its own answer", async () => {
    const kitchen = await paired("kitchen", {}, "Pass");
    const display = await paired("display", { notice: "Closed on Monday", special: "Soup" }, "Window");
    expect((await call("/screen/kitchen", kitchen.cookie)).status).toBe(200);
    expect((await call("/screen/display", kitchen.cookie)).status).toBe(403);
    expect((await call("/screen/today", kitchen.cookie)).status).toBe(403);
    expect((await call("/screen/kitchen", display.cookie)).status).toBe(403);
    const shown = (await (await call("/screen/display", display.cookie)).json()) as {
      hours: { day: string; text: string }[];
      siteName: string;
    };
    expect(shown.siteName).toBe("Main");
    expect(shown.hours[0]).toEqual({ day: "mon", text: "11:30-14:30, 18:00-23:00" });
    const config = (await (await call("/screen/config", display.cookie)).json()) as { mode: string; config: Record<string, unknown> };
    expect(config.mode).toBe("display");
    expect(config.config).toMatchObject({ notice: "Closed on Monday", special: "Soup", showHours: true });
  });

  it("a kitchen display never carries a price, a cost or a total", async () => {
    const { cookie } = await paired("kitchen", {}, "Kitchen");
    const text = JSON.stringify(await (await call("/screen/kitchen", cookie)).json());
    expect(JSON.parse(text)).toMatchObject({ waitingForOrders: true, orders: [] });
    expect(text).not.toMatch(/price|cost|cents|total|margin|vat/i);
  });

  it("cannot reach the business's own routes with its cookie", async () => {
    const { cookie } = await paired("display", {}, "Wall");
    for (const path of ["/kitchen/ingredients", "/kitchen/recipes", "/kitchen/team", "/me"])
      expect((await call(path, cookie)).status, path).toBe(401);
  });
});

describe("changing and removing a screen", () => {
  it("follows a change of mode, keeps only the options the mode knows, and goes back to a code when removed", async () => {
    const { cookie, id } = await paired("display", { notice: "Hi" }, "Door");
    const listed = (await (await call("/kitchen/screens", owner)).json()) as { screens: { id: string; mode: string }[] };
    expect(listed.screens.find((s) => s.id === id)?.mode).toBe("display");
    const changed = await call(`/kitchen/screens/${id}`, owner, "PATCH", {
      mode: "other",
      config: { page: "notice", notice: "Back at 3", url: "https://evil.example" },
    });
    expect(changed.status).toBe(200);
    const now = (await (await call("/screen/config", cookie)).json()) as { mode: string; config: Record<string, unknown> };
    expect(now.mode).toBe("other");
    expect(now.config).toEqual({ page: "notice", notice: "Back at 3", language: null });
    expect((await call(`/kitchen/screens/${id}`, owner, "DELETE")).status).toBe(200);
    const gone = await call("/screen/config", cookie);
    expect(gone.status).toBe(401);
    expect(((await gone.json()) as { unpaired: boolean }).unpaired).toBe(true);
    expect((await call(`/kitchen/screens/${id}`, owner, "DELETE")).status).toBe(404);
  });
});

describe("names on the wall", () => {
  it("shows a first name and one initial, nothing more", () => {
    expect(shortName("Olga Owner")).toBe("Olga O.");
    expect(shortName("  Jan   van der Berg ")).toBe("Jan V.");
    expect(shortName("Madonna")).toBe("Madonna");
    expect(shortName("")).toBe("");
  });
});

describe("a path that only looks like pairing", () => {
  it("is asked for the screen's token like every other", async () => {
    for (const path of ["/screen/menu-picture/pair", "/screen/slides/pair", "/screen/config/pair/poll"]) {
      const res = await call(path, "");
      expect(res.status, path).toBe(401);
      expect(((await res.json()) as { unpaired: boolean }).unpaired).toBe(true);
    }
  });

  it("hangs a screen on the kitchen plan, keeps the spot when the form is saved, and takes it off", async () => {
    const { id } = await paired("kitchen", {}, "Pass");
    const config = async () =>
      ((
        (await (await call("/kitchen/screens", owner)).json()) as { screens: { id: string; config: Record<string, unknown> }[] }
      ).screens.find((s) => s.id === id)?.config ?? {}) as Record<string, unknown>;
    expect((await call(`/kitchen/screens/${id}/spot`, owner, "PUT", { x: 120.4, y: 5000 })).status).toBe(200);
    expect((await config()).spot).toEqual({ x: 120, y: 1000 });
    // The form never sends the spot, and saving it leaves the spot where it is.
    expect(
      (await call(`/kitchen/screens/${id}`, owner, "PATCH", { name: "Pass", mode: "kitchen", config: { shows: "orders" } })).status,
    ).toBe(200);
    expect(await config()).toMatchObject({ shows: "orders", spot: { x: 120, y: 1000 } });
    expect((await call(`/kitchen/screens/${id}/spot`, owner, "PUT", { x: "left", y: 3 })).status).toBe(400);
    expect((await call(`/kitchen/screens/${id}/spot`, owner, "PUT", { x: null, y: null })).status).toBe(200);
    expect((await config()).spot).toBeUndefined();
    expect((await call(`/kitchen/screens/nobody/spot`, owner, "PUT", { x: 1, y: 1 })).status).toBe(404);
  });
});

/* Last: it uses up this address's asks for the minute. */
describe("limits", () => {
  it("a wrong secret learns nothing, and asking for codes is limited", async () => {
    expect(((await (await poll("x".repeat(43))).json()) as { state: string }).state).toBe("expired");
    let refused = 0;
    app = makeApp(); // a fresh count for the minute
    for (let i = 0; i < 35; i++) if ((await call("/screen/pair", "", "POST")).status === 429) refused++;
    expect(refused).toBeGreaterThan(0);
  });
});
