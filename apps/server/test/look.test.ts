import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACTION_MENU_PLACES,
  createAuth,
  KITCHEN_CARD_PARTS,
  KITCHEN_COLUMNS,
  KITCHEN_FIRSTS,
  KITCHEN_LAYOUTS,
  KITCHEN_TEXTS,
  LOOK_CONTROL_SIZES,
  LOOK_PAGE_WIDTHS,
  LOOK_TEXT_SIZES,
  LOOK_CORNERS,
  LOOK_DENSITIES,
  LOOK_FONTS,
  LOOK_THEMES,
  SIDEBAR_PLACES,
  TAB_MENU_PLACES,
  migrateAuth,
  type Auth,
  type AuthConfig,
} from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { BACKED_UP_SETTINGS } from "@foodcost/backup";
import { DENSITIES, THEMES } from "../../../packages/ui/src/tokens.ts";
import {
  ACTION_MENU_PLACES as UI_ACTION_PLACES,
  KITCHEN_CARD_PARTS as UI_KPARTS,
  KITCHEN_COLUMNS as UI_KCOLUMNS,
  KITCHEN_FIRSTS as UI_KFIRSTS,
  KITCHEN_LAYOUTS as UI_KLAYOUTS,
  KITCHEN_TEXTS as UI_KTEXTS,
  LOOK_CONTROL_SIZES as UI_CONTROL_SIZES,
  LOOK_PAGE_WIDTHS as UI_PAGE_WIDTHS,
  LOOK_TEXT_SIZES as UI_TEXT_SIZES,
  LOOK_CORNERS as UI_CORNERS,
  LOOK_FONTS as UI_FONTS,
  SIDEBAR_PLACES as UI_SIDEBAR_PLACES,
  TAB_MENU_PLACES as UI_TAB_PLACES,
  lookProperties,
  parseLook,
} from "../../../packages/ui/src/look.ts";
import { createApp } from "../src/app.ts";
import { APP_ONLY } from "../src/api-v1.ts";
import { appOfPath } from "../src/app-routes.ts";
import { behindTheDoor } from "../src/backoffice-routes.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
let cook: string;
const backupDir = mkdtempSync(join(tmpdir(), "fc-look-"));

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

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const sent: string[] = [];
  const cfg: AuthConfig = {
    db,
    secret: "y".repeat(40),
    baseURL: BASE,
    sendInvitation: async (i) => {
      sent.push(i.url);
    },
  };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, backups: { dir: backupDir, keep: 3, time: { h: 2, m: 30 } } });

  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  await auth.api.createInvitation({
    headers: new Headers({ cookie: owner }),
    body: { email: "cook@example.com", role: "cook", organizationId: company!.id },
  });
  const k = await auth.api.signUpEmail({
    headers: new Headers({ "x-invitation-id": sent[0]!.split("/").at(-1)! }),
    body: { email: "cook@example.com", password: PASSWORD, name: "Cook" },
    returnHeaders: true,
  });
  cook = cookies(k.headers);
  await auth.api.acceptInvitation({ headers: new Headers({ cookie: cook }), body: { invitationId: sent[0]!.split("/").at(-1)! } });
  await auth.api.setActiveOrganization({ headers: new Headers({ cookie: cook }), body: { organizationId: company!.id } });
}, 30_000);
afterAll(async () => {
  rmSync(backupDir, { recursive: true, force: true });
  await db.close();
});

const look = {
  theme: "menu",
  density: "compact",
  font: "hanken",
  corners: "soft",
  band: { color: "#1f3d2b", text: "#ffffff" },
  button: null,
  kitchen: { layout: "cards", columns: 3, first: "time", text: "normal", hide: ["times"] },
  menus: { tabMenu: "row", actionMenu: "bottom", sidebar: "left" },
  sizes: { text: "normal", controls: "large", width: "normal" },
};

/* The look of a business (ADR 0047): one for everyone, set in the back office, read by every app. */
describe("the look of a business", () => {
  it("has the same lists as the shared design package", () => {
    expect([...LOOK_THEMES]).toEqual([...THEMES]);
    expect([...LOOK_DENSITIES]).toEqual([...DENSITIES]);
    expect([...LOOK_FONTS]).toEqual([...UI_FONTS]);
    expect([...LOOK_CORNERS]).toEqual([...UI_CORNERS]);
    expect([...KITCHEN_LAYOUTS]).toEqual([...UI_KLAYOUTS]);
    expect([...KITCHEN_COLUMNS]).toEqual([...UI_KCOLUMNS]);
    expect([...KITCHEN_FIRSTS]).toEqual([...UI_KFIRSTS]);
    expect([...KITCHEN_TEXTS]).toEqual([...UI_KTEXTS]);
    expect([...KITCHEN_CARD_PARTS]).toEqual([...UI_KPARTS]);
    expect([...TAB_MENU_PLACES]).toEqual([...UI_TAB_PLACES]);
    expect([...ACTION_MENU_PLACES]).toEqual([...UI_ACTION_PLACES]);
    expect([...SIDEBAR_PLACES]).toEqual([...UI_SIDEBAR_PLACES]);
    expect([...LOOK_TEXT_SIZES]).toEqual([...UI_TEXT_SIZES]);
    expect([...LOOK_CONTROL_SIZES]).toEqual([...UI_CONTROL_SIZES]);
    expect([...LOOK_PAGE_WIDTHS]).toEqual([...UI_PAGE_WIDTHS]);
  });

  it("is in the backup file, read by every app in the app only, and changed only behind the back office door", () => {
    expect(BACKED_UP_SETTINGS).toContain("ui.look");
    expect(appOfPath("/api/kitchen/look")).toBeNull();
    expect(APP_ONLY.test("/look")).toBe(true);
    expect(behindTheDoor("GET", "/api/kitchen/look")).toBe(false);
    expect(behindTheDoor("PUT", "/api/kitchen/look")).toBe(true);
    expect(behindTheDoor("DELETE", "/api/kitchen/look")).toBe(true);
  });

  it("starts as the standard look, is set by an owner, reaches everyone through /api/me, and goes back", async () => {
    expect(await (await call("/kitchen/look", cook)).json()).toEqual({ look: null });
    expect((await (await call("/me", cook)).json()).activeCompany.look).toBeNull();
    const put = await call("/kitchen/look", owner, "PUT", look);
    expect(put.status).toBe(200);
    expect((await put.json()).look).toEqual(look);
    expect((await (await call("/kitchen/look", cook)).json()).look).toEqual(look);
    expect((await (await call("/me", cook)).json()).activeCompany.look).toEqual(look);
    // What the apps draw from it: the band's colours, the font and the corner shape, as custom properties.
    const props = lookProperties(parseLook(look), "light");
    expect(props["--fc-header"]).toBe("#1f3d2b");
    expect(props["--fc-on-header"]).toBe("#ffffff");
    expect(props["--fc-action"]).toBeUndefined();
    expect(props["--fc-radius-control"]).toBe("6px");
    expect(props["--fc-font-body"]).toContain("Hanken Grotesk");
    // High contrast keeps its own colours; the shape and font still follow.
    expect(lookProperties(parseLook(look), "contrast")["--fc-header"]).toBeUndefined();
    expect(lookProperties(parseLook(look), "contrast")["--fc-radius-control"]).toBe("6px");
    expect((await call("/kitchen/look", owner, "DELETE")).status).toBe(200);
    expect(await (await call("/kitchen/look", cook)).json()).toEqual({ look: null });
  });

  it("is changed by nobody without settings write, and never saved with a pair too faint to read", async () => {
    expect((await call("/kitchen/look", cook, "PUT", look)).status).toBe(403);
    expect((await call("/kitchen/look", cook, "DELETE")).status).toBe(403);
    const faint = await call("/kitchen/look", owner, "PUT", { ...look, band: { color: "#777777", text: "#ffffff" } });
    expect(faint.status).toBe(400);
    expect((await faint.json()).field).toBe("bandText");
    expect((await call("/kitchen/look", owner, "PUT", { theme: "neon" })).status).toBe(400);
    expect(await (await call("/kitchen/look", cook)).json()).toEqual({ look: null });
  });

  /* The library: looks under a name, settings write only, behind the door, in the backup. */
  it("keeps looks under a name for settings writers, behind the back office door", async () => {
    expect(BACKED_UP_SETTINGS).toContain("ui.looks");
    expect(appOfPath("/api/kitchen/looks")).toBeNull();
    expect(APP_ONLY.test("/looks")).toBe(true);
    expect(behindTheDoor("GET", "/api/kitchen/looks")).toBe(true);
    expect(behindTheDoor("PUT", "/api/kitchen/looks/abc")).toBe(true);
    expect((await call("/kitchen/looks", cook)).status).toBe(403);
    expect((await call("/kitchen/looks", cook, "POST", { ...look, name: "Mine" })).status).toBe(403);
    expect(await (await call("/kitchen/looks", owner)).json()).toEqual({ looks: [] });
    const made = await call("/kitchen/looks", owner, "POST", { ...look, name: "Warm bistro" });
    expect(made.status).toBe(201);
    const saved = (await made.json()).look;
    expect(saved).toMatchObject({ ...look, name: "Warm bistro" });
    expect(typeof saved.id).toBe("string");
    const changed = await call(`/kitchen/looks/${saved.id}`, owner, "PUT", { ...look, name: "Warm", corners: "round" });
    expect(changed.status).toBe(200);
    expect((await (await call("/kitchen/looks", owner)).json()).looks).toEqual([
      { ...saved, name: "Warm", corners: "round", updatedAt: expect.any(Number) },
    ]);
    const twice = await call("/kitchen/looks", owner, "POST", { ...look, name: "warm" });
    expect(twice.status).toBe(400);
    expect((await twice.json()).field).toBe("name");
    expect(
      (await call("/kitchen/looks", owner, "POST", { ...look, name: "Faint", band: { color: "#777777", text: "#ffffff" } })).status,
    ).toBe(400);
    // The library never changes what people see.
    expect(await (await call("/kitchen/look", cook)).json()).toEqual({ look: null });
    expect((await call(`/kitchen/looks/${saved.id}`, owner, "DELETE")).status).toBe(200);
    expect(await (await call("/kitchen/looks", owner)).json()).toEqual({ looks: [] });
  });
});
