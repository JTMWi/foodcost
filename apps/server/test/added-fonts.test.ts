import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { APP_ONLY } from "../src/api-v1.ts";

/*
 * Fonts a business adds to its menus by name (ADR 0029, amendment "added fonts"): fetched once from the font service (here a made-up one
 * on this machine), kept, and served to the editor and to the business's own screens from this server.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let owner = "";
let cook = "";
let siteId = "";
let service: Server;
const asked: string[] = [];
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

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
async function pair(config: object) {
  const p = (await (await call("/screen/pair", "", "POST")).json()) as { code: string; secret: string };
  const made = await call("/kitchen/screens", owner, "POST", { code: p.code, siteId, name: "TV", mode: "menu", config });
  expect(made.status).toBe(201);
  const res = await call("/screen/pair/poll", "", "POST", { secret: p.secret });
  return { id: ((await made.json()) as Json).id as string, cookie: cookies(res.headers) };
}

const woff2 = (n: number) => Buffer.from([0x77, 0x4f, 0x46, 0x32, ...new Array(60).fill(n)]);
const OFL = "Copyright 2010 The Josefin Sans Project Authors\n\nSIL OPEN FONT LICENSE Version 1.1\n";
const META = {
  id: "josefin-sans",
  family: "Josefin Sans",
  subsets: ["latin", "latin-ext"],
  weights: [400, 700],
  styles: ["italic", "normal"],
  category: "sans-serif",
  license: { type: "OFL-1.1" },
  type: "google",
};
/** What the made-up font service has: Josefin Sans (open licence) and Closed Sans (another licence). */
function answerOf(path: string): string | Buffer | null {
  const closed = path.startsWith("/closed-sans");
  if (!closed && !path.startsWith("/josefin-sans")) return null;
  const id = closed ? "closed-sans" : "josefin-sans";
  if (path === `/${id}/package.json`) return JSON.stringify({ version: "5.2.8" });
  if (path === `/${id}@5.2.8/metadata.json`)
    return JSON.stringify(closed ? { ...META, id, family: "Closed Sans", license: { type: "Proprietary" } } : META);
  if (path === `/${id}@5.2.8/LICENSE`) return closed ? "All rights reserved." : OFL;
  const file = new RegExp(`^/${id}@5\\.2\\.8/files/${id}-(latin|latin-ext)-(400|700)-(normal|italic)\\.woff2$`).exec(path);
  return file ? woff2(Number(file[2]) / 100) : null;
}

beforeAll(async () => {
  service = createServer((req, res) => {
    asked.push(req.url ?? "");
    const body = answerOf(req.url ?? "");
    res.writeHead(body === null ? 404 : 200);
    res.end(body ?? "Not found");
  });
  await new Promise<void>((done) => service.listen(0, "127.0.0.1", done));
  Object.assign(process.env, {
    FONT_SOURCE_BASE: `http://127.0.0.1:${(service.address() as { port: number }).port}/`,
    FOODCOST_IMPORT_ALLOW_PRIVATE: "true",
  });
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
  const invited = await call("/kitchen/team/invitations", owner, "POST", { email: "cook@example.com", role: "cook" });
  const invitationId = ((await invited.json()) as Json).id as string;
  const c = await app.request(`${BASE}/api/auth/sign-up/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, "x-invitation-id": invitationId },
    body: JSON.stringify({ email: "cook@example.com", password: PASSWORD, name: "Carl Cook" }),
  });
  cook = cookies(c.headers);
  await app.request(`${BASE}/api/auth/organization/accept-invitation`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie: cook },
    body: JSON.stringify({ invitationId }),
  });
}, 30_000);
afterAll(async () => {
  delete process.env.FONT_SOURCE_BASE;
  delete process.env.FOODCOST_IMPORT_ALLOW_PRIVATE;
  await new Promise((done) => service.close(done));
  await db.close();
});

describe("adding a font by its name", () => {
  it("stays in the app and is for who may change screens", async () => {
    expect(APP_ONLY.test("/menus/fonts")).toBe(true);
    expect((await call("/kitchen/menus/fonts", cook, "POST", { name: "Josefin Sans" })).status).toBe(403);
    expect((await call("/kitchen/menus/fonts", "", "POST", { name: "Josefin Sans" })).status).toBe(401);
    expect(asked).toEqual([]);
  });

  it("refuses a name that is no font, a font under another licence and a font that is built in, and keeps nothing", async () => {
    const none = await call("/kitchen/menus/fonts", owner, "POST", { name: "Josefine Sans" });
    expect(none.status).toBe(400);
    expect(await none.json()).toMatchObject({ field: "name", error: expect.stringContaining("No Google font with that name was found") });
    const closed = await call("/kitchen/menus/fonts", owner, "POST", { name: "Closed Sans" });
    expect(closed.status).toBe(400);
    expect(((await closed.json()) as Json).error).toContain("Closed Sans is not under the SIL Open Font License");
    const builtIn = await call("/kitchen/menus/fonts", owner, "POST", { name: "Lora" });
    expect(((await builtIn.json()) as Json).error).toBe("That font is already in the list.");
    expect((await call("/kitchen/menus/fonts", owner, "POST", { name: ["Lora"] })).status).toBe(400);
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).fonts).toHaveLength(38);
  });

  it("fetches the family once, lists it as added, and serves its files to the editor from this server", async () => {
    asked.length = 0;
    const made = await call("/kitchen/menus/fonts", owner, "POST", { name: "josefin sans" });
    expect(made.status).toBe(201);
    expect(await made.json()).toEqual({ font: { id: "josefin-sans", name: "Josefin Sans", mood: "sans", added: true } });
    // The package, its facts, its licence and eight files: eleven questions, all to the font service.
    expect(asked).toHaveLength(11);
    const fonts = ((await (await call("/kitchen/menus", owner)).json()) as Json).fonts as Json[];
    expect(fonts).toHaveLength(39);
    expect(fonts.filter((f) => f.added)).toEqual([{ id: "josefin-sans", name: "Josefin Sans", mood: "sans", added: true }]);
    const again = await call("/kitchen/menus/fonts", owner, "POST", { name: "Josefin Sans" });
    expect(((await again.json()) as Json).error).toBe("That font is already in the list.");

    const css = await call("/kitchen/menus/fonts/josefin-sans/faces.css", owner);
    expect(css.headers.get("content-type")).toBe("text/css; charset=utf-8");
    const sheet = await css.text();
    expect(sheet.match(/@font-face/g)).toHaveLength(8);
    // Every file the style sheet names is next to it; no other site is named.
    expect(sheet).not.toMatch(/https?:/);
    const file = await call("/kitchen/menus/fonts/josefin-sans/josefin-sans-latin-700-normal.woff2", owner);
    expect(file.headers.get("content-type")).toBe("font/woff2");
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...woff2(7)]);
    const licence = await call("/kitchen/menus/fonts/josefin-sans/LICENSE.txt", owner);
    expect(await licence.text()).toBe(OFL);
    expect((await call("/kitchen/menus/fonts/josefin-sans/nothing.woff2", owner)).status).toBe(404);
    expect((await call("/kitchen/menus/fonts/lora/faces.css", owner)).status).toBe(404);
    expect((await call("/kitchen/menus/fonts/josefin-sans/faces.css", "")).status).toBe(401);
  });
});

describe("a menu with an added font", () => {
  let menuId = "";
  it("is saved with it, and a screen is told the font is the business's own and gets its files without asking anyone else", async () => {
    const made = await call("/kitchen/menus", owner, "POST", { name: "Lunch", look: { headingFont: "josefin-sans", bodyFont: "lora" } });
    expect(made.status).toBe(201);
    menuId = ((await made.json()) as Json).menu.id;
    const unknown = await call("/kitchen/menus", owner, "POST", { name: "Dinner", look: { bodyFont: "closed-sans" } });
    expect(await unknown.json()).toMatchObject({ field: "bodyFont", error: expect.stringContaining("from the list") });
    const tv = await pair({ menuId });
    asked.length = 0;
    const answer = (await (await call("/screen/menu", tv.cookie)).json()) as Json;
    expect(answer.look).toMatchObject({ headingFont: "josefin-sans", bodyFont: "lora" });
    expect(answer.fontStacks.heading).toMatch(/^"Josefin Sans", system-ui/);
    expect(answer.ownFonts).toEqual(["josefin-sans"]);
    const css = await call("/screen/fonts/josefin-sans/faces.css", tv.cookie);
    expect(css.status).toBe(200);
    expect(await css.text()).toContain('url("./josefin-sans-latin-ext-400-italic.woff2")');
    const file = await call("/screen/fonts/josefin-sans/josefin-sans-latin-400-normal.woff2", tv.cookie);
    expect([...new Uint8Array(await file.arrayBuffer())]).toEqual([...woff2(4)]);
    expect((await call("/screen/fonts/josefin-sans/faces.css", "")).status).toBe(401);
    expect(asked).toEqual([]);
    expect((await call(`/kitchen/screens/${tv.id}`, owner, "DELETE")).status).toBe(200);
  });

  it("keeps the font while the menu uses it, and after that removes it with its files", async () => {
    const used = await call("/kitchen/menus/fonts/josefin-sans", owner, "DELETE");
    expect(used.status).toBe(400);
    expect(((await used.json()) as Json).error).toBe('Josefin Sans is used by the menu "Lunch". Choose another font there first.');
    expect((await call("/kitchen/menus/fonts/josefin-sans", cook, "DELETE")).status).toBe(403);
    expect((await call(`/kitchen/menus/${menuId}`, owner, "PUT", { look: { headingFont: null } })).status).toBe(200);
    expect((await call("/kitchen/menus/fonts/josefin-sans", owner, "DELETE")).status).toBe(200);
    expect((await call("/kitchen/menus/fonts/josefin-sans", owner, "DELETE")).status).toBe(404);
    expect((await call("/kitchen/menus/fonts/josefin-sans/faces.css", owner)).status).toBe(404);
    expect(((await (await call("/kitchen/menus", owner)).json()) as Json).fonts).toHaveLength(38);
  });
});
