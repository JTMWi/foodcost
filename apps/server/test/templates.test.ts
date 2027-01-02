import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CSS_MAX } from "@foodcost/template-css";
import {
  GRID_COLUMNS,
  GRID_ROWS,
  GRID_WIDTHS,
  MENU_LOCKS,
  SIDEBAR_FOLDS,
  TEMPLATE_BLOCK_SLOTS,
  TEMPLATE_BLOCKS,
  TEMPLATE_KINDS,
  TEMPLATE_PAGES,
  TEMPLATE_SETTINGS,
  TEMPLATE_SLOTS,
  BOARD_MIN,
  BOARD_REGIONS,
  TILL_MIN,
  TILL_REGIONS,
  cleanTemplate,
  createAuth,
  migrateAuth,
  type Auth,
  type AuthConfig,
} from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { BACKED_UP_SETTINGS } from "@foodcost/backup";
import {
  BLOCKS as UI_BLOCKS,
  BLOCK_SLOTS as UI_BLOCK_SLOTS,
  GRID_COLUMNS as UI_COLUMNS,
  GRID_ROWS as UI_ROWS,
  GRID_WIDTHS as UI_WIDTHS,
  BOARD_MIN as UI_BOARD_MIN,
  BOARD_REGIONS as UI_BOARD_REGIONS,
  TILL_MIN as UI_TILL_MIN,
  TILL_REGIONS as UI_TILL_REGIONS,
  MENU_LOCKS as UI_LOCKS,
  SIDEBAR_FOLDS as UI_FOLDS,
  SLOTS as UI_SLOTS,
  TEMPLATE_PAGES as UI_PAGES,
  pageMenus,
  parseTemplate,
  readyTemplate,
  standardPlaces,
  standardTemplate,
  templateProblems,
} from "../../../packages/ui/src/template.ts";
import { TEMPLATE_KINDS as UI_KINDS } from "../../../packages/ui/src/templates.ts";
import {
  TILL_GRID_COLUMNS,
  TILL_GRID_ROWS,
  TILL_REGION_MIN,
  TILL_REGIONS as CONTRACT_REGIONS,
  TILL_SCREEN_WIDTHS,
} from "@foodcost/till-contract";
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
const backupDir = mkdtempSync(join(tmpdir(), "fc-template-"));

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
  // The editor is the part `templates` (fifth step), off until chosen; this server asks for no licence code.
  expect((await call("/kitchen/apps", owner, "PUT", { templates: true })).status).toBe(200);
}, 30_000);
afterAll(async () => {
  rmSync(backupDir, { recursive: true, force: true });
  await db.close();
});

/** The standard back office arrangement with the help line under the action menu and the figures in the side panel of the list page. */
const template = {
  kind: "backOffice",
  sidebar: "folded",
  menus: "free",
  pages: {
    list: {
      filters: ["helpLine"],
      body: ["search", "filterRow", "content"],
      sidePanel: ["figuresStrip"],
      foot: [],
      menus: { tabMenu: "row", actionMenu: "top", sidebar: "left" },
      // At a desk the side panel stands at the left of the body, two columns wide; the other widths draw as always.
      places: {
        desk: {
          filters: { col: 1, span: 12, row: 1, rows: 1 },
          sidePanel: { col: 1, span: 2, row: 2, rows: 1 },
          body: { col: 3, span: 10, row: 2, rows: 1 },
          foot: { col: 1, span: 12, row: 3, rows: 1 },
        },
      },
    },
    form: { filters: [], body: ["content"], sidePanel: [], foot: [], menus: null },
    detail: { filters: [], body: ["figuresStrip", "content"], sidePanel: [], foot: ["actionRow"], menus: null },
  },
};

/* The template a kind of screen follows (plan "Framework for making templates", second step): data only, one per business and kind. */
describe("the template of a kind of screen", () => {
  it("has the same lists as the shared design package, whose standard templates pass its own rules", () => {
    expect([...TEMPLATE_KINDS]).toEqual([...UI_KINDS]);
    expect(TEMPLATE_PAGES).toEqual(UI_PAGES);
    expect([...TEMPLATE_SLOTS]).toEqual([...UI_SLOTS]);
    expect([...TEMPLATE_BLOCKS]).toEqual([...UI_BLOCKS]);
    expect(TEMPLATE_BLOCK_SLOTS).toEqual(UI_BLOCK_SLOTS);
    expect([...SIDEBAR_FOLDS]).toEqual([...UI_FOLDS]);
    expect([...MENU_LOCKS]).toEqual([...UI_LOCKS]);
    expect([...GRID_WIDTHS]).toEqual([...UI_WIDTHS]);
    expect(GRID_COLUMNS).toEqual(UI_COLUMNS);
    expect(GRID_ROWS).toBe(UI_ROWS);
    expect([...BOARD_REGIONS]).toEqual([...UI_BOARD_REGIONS]);
    expect(BOARD_MIN).toEqual(UI_BOARD_MIN);
    expect([...TILL_REGIONS]).toEqual([...UI_TILL_REGIONS]);
    expect(TILL_MIN).toEqual(UI_TILL_MIN);
    // The till contract carries the same grid and minimum sizes, so a till may count on them.
    expect([...TILL_SCREEN_WIDTHS]).toEqual([...UI_WIDTHS]);
    expect(TILL_GRID_COLUMNS).toEqual(UI_COLUMNS);
    expect(TILL_GRID_ROWS).toBe(UI_ROWS);
    expect([...CONTRACT_REGIONS]).toEqual([...UI_TILL_REGIONS]);
    expect(TILL_REGION_MIN).toEqual(UI_TILL_MIN);
    for (const kind of UI_KINDS) expect(templateProblems(standardTemplate(kind))).toEqual([]);
    // The standard places of every width pass the server's check too.
    const standard = standardTemplate("backOffice");
    for (const width of UI_WIDTHS) {
      const withPlaces = {
        ...standard,
        pages: { ...standard.pages, list: { ...standard.pages.list, places: { [width]: standardPlaces(width) } } },
      };
      expect(cleanTemplate(withPlaces).pages.list!.places).toEqual({ [width]: standardPlaces(width) });
    }
  });

  it("is in the backup file, read by every app in the app only, and changed only behind the back office door", async () => {
    for (const key of TEMPLATE_SETTINGS) expect(BACKED_UP_SETTINGS).toContain(key);
    expect(appOfPath("/api/kitchen/template")).toBeNull();
    // The library is the part `templates` (fifth step): closed until the editor is switched on.
    expect(appOfPath("/api/kitchen/templates")).toBe("templates");
    expect(APP_ONLY.test("/template")).toBe(true);
    expect(APP_ONLY.test("/templates/abc")).toBe(true);
    expect(behindTheDoor("GET", "/api/kitchen/template")).toBe(false);
    expect(behindTheDoor("PUT", "/api/kitchen/template")).toBe(true);
    expect(behindTheDoor("DELETE", "/api/kitchen/template")).toBe(true);
    expect(behindTheDoor("GET", "/api/kitchen/templates")).toBe(true);
  });

  it("starts as the standard arrangement, is set by an owner, is read by everyone, and goes back", async () => {
    expect(await (await call("/kitchen/template?kind=backOffice", cook)).json()).toEqual({ template: null });
    expect((await call("/kitchen/template", cook)).status).toBe(400);
    const put = await call("/kitchen/template", owner, "PUT", template);
    expect(put.status).toBe(200);
    expect((await put.json()).template).toEqual(template);
    expect((await (await call("/kitchen/template?kind=backOffice", cook)).json()).template).toEqual(template);
    // Another kind is untouched.
    expect(await (await call("/kitchen/template?kind=staff", cook)).json()).toEqual({ template: null });
    // /me carries the live ones of the kinds with pages, so a page follows them with the request it already makes.
    expect((await (await call("/me", cook)).json()).activeCompany.templates).toEqual({ backOffice: template, staff: null });
    // What the apps read from it: the pages, and the sidebar's fold.
    const read = parseTemplate(template);
    expect(read?.sidebar).toBe("folded");
    expect(read?.pages.list?.sidePanel).toEqual(["figuresStrip"]);
    // The menus left free: the list page has its own places, the others follow the look.
    expect(read?.menus).toBe("free");
    expect(pageMenus(read, "list")).toEqual({ tabMenu: "row", actionMenu: "top", sidebar: "left" });
    expect(pageMenus(read, "form")).toBeNull();
    // The list page's places at a desk come back as sent; the other widths have none.
    expect(read?.pages.list?.places).toEqual(template.pages.list.places);
    expect(read?.pages.form?.places).toBeUndefined();
    // Sent without the lock, a template is locked, and a page's places are kept as sent.
    const { menus: _lock, ...noLock } = template;
    const kept = await (await call("/kitchen/template", owner, "PUT", noLock)).json();
    expect(kept.template.menus).toBe("locked");
    expect(kept.template.pages.list.menus).toEqual(template.pages.list.menus);
    expect((await call("/kitchen/template?kind=backOffice", owner, "DELETE")).status).toBe(200);
    expect(await (await call("/kitchen/template?kind=backOffice", cook)).json()).toEqual({ template: null });
    expect((await (await call("/me", cook)).json()).activeCompany.templates).toEqual({ backOffice: null, staff: null });
  });

  it("is changed by nobody without settings write, and never saved against its rules", async () => {
    expect((await call("/kitchen/template", cook, "PUT", template)).status).toBe(403);
    expect((await call("/kitchen/template?kind=backOffice", cook, "DELETE")).status).toBe(403);
    const refused = async (sent: unknown, field: string, words: string) => {
      const r = await call("/kitchen/template", owner, "PUT", sent);
      expect(r.status).toBe(400);
      const j = await r.json();
      expect(j.field).toBe(field);
      expect(j.error).toContain(words);
    };
    const pages = template.pages;
    await refused({ ...template, kind: "customer" }, "pages.board", "wait time screen");
    await refused({ ...template, sidebar: "hidden" }, "sidebar", "sidebar");
    await refused({ ...template, menus: "loose" }, "menus", "locked or free");
    await refused({ ...template, pages: { ...pages, form: { ...pages.form, menus: { tabMenu: "floating" } } } }, "pages.form", "tab menu");
    await refused({ ...template, pages: { ...pages, form: { ...pages.form, menus: "row" } } }, "pages.form", "as an object");
    await refused({ ...template, pages: { ...pages, form: { body: [] } } }, "pages.form", "once");
    await refused({ ...template, pages: { ...pages, form: { body: ["content"], foot: ["content"] } } }, "pages.form", "cannot stand");
    await refused({ ...template, pages: { ...pages, form: { body: ["content", "search", "search"] } } }, "pages.form", "twice");
    await refused({ ...template, pages: { ...pages, form: { body: ["content", "carousel"] } } }, "pages.form", "not one the editor knows");
    await refused({ ...template, pages: { list: pages.list, form: pages.form } }, "pages.detail", "missing");
    // The places: whole cells inside the grid of the width, every region placed, no two overlapping.
    const desk = pages.list.places.desk;
    const placed = (places: unknown) => ({ ...template, pages: { ...pages, list: { ...pages.list, places } } });
    await refused(placed("left"), "pages.list", "as an object");
    await refused(placed({ desk: { ...desk, foot: { col: 1, span: 13, row: 3, rows: 1 } } }), "pages.list", "12 columns, 6 rows");
    await refused(placed({ desk: { ...desk, foot: { col: 1, span: 12, row: 7, rows: 1 } } }), "pages.list", "inside the grid");
    await refused(placed({ desk: { ...desk, foot: { col: 1.5, span: 12, row: 3, rows: 1 } } }), "pages.list", "whole cells");
    await refused(placed({ desk: { ...desk, foot: null } }), "pages.list", "the foot");
    await refused(placed({ desk: { ...desk, foot: { col: 1, span: 12, row: 2, rows: 1 } } }), "pages.list", "overlap");
    await refused(placed({ phone: { ...desk } }), "pages.list", "1 column,");
    // The style sheet (seventh step): checked by the shared rules, each refusal with its line; the till's template has none.
    await refused({ ...template, css: 42 }, "css", "as text");
    await refused(
      { ...template, css: ".fc-header { color: red; }\n.fc-secret { color: red; }" },
      "css",
      "Line 2: .fc-secret is not a published class name",
    );
    await refused({ ...template, css: ".fc-header { background: url(https://x/y.png); }" }, "css", "Line 1: the value");
    await refused({ ...template, css: "x".repeat(CSS_MAX + 1) }, "css", "under 32768 characters");
    await refused({ ...readyTemplate("tillFocus"), css: ".fc-header { color: red; }" }, "css", "the till draws its own look");
    expect(await (await call("/kitchen/template?kind=backOffice", cook)).json()).toEqual({ template: null });
    // A good one is kept as written, reaches every app on /me, and an empty one is left out.
    const css = "/* warm */\n.fc-header { background: #7a2e1d; }\n.fc-button--secondary { display: none; }";
    expect((await (await call("/kitchen/template", owner, "PUT", { ...template, css })).json()).template.css).toBe(css);
    expect((await (await call("/me", cook)).json()).activeCompany.templates.backOffice.css).toBe(css);
    expect("css" in (await (await call("/kitchen/template", owner, "PUT", { ...template, css: "" })).json()).template).toBe(false);
    expect((await call("/kitchen/template?kind=backOffice", owner, "DELETE")).status).toBe(200);
  });

  /* The library: templates under a name, settings write only, behind the door, in the backup. */
  it("keeps templates under a name for settings writers, without changing what anyone sees", async () => {
    expect((await call("/kitchen/templates", cook)).status).toBe(403);
    expect((await call("/kitchen/templates", cook, "POST", { ...template, name: "Mine" })).status).toBe(403);
    expect(await (await call("/kitchen/templates", owner)).json()).toEqual({ templates: [] });
    const made = await call("/kitchen/templates", owner, "POST", { ...template, name: "Desk with figures" });
    expect(made.status).toBe(201);
    const saved = (await made.json()).template;
    expect(saved).toMatchObject({ ...template, name: "Desk with figures" });
    expect(typeof saved.id).toBe("string");
    const changed = await call(`/kitchen/templates/${saved.id}`, owner, "PUT", { ...template, name: "Desk", sidebar: "auto" });
    expect(changed.status).toBe(200);
    expect((await (await call("/kitchen/templates", owner)).json()).templates).toEqual([
      { ...saved, name: "Desk", sidebar: "auto", updatedAt: expect.any(Number) },
    ]);
    const twice = await call("/kitchen/templates", owner, "POST", { ...template, name: "desk" });
    expect(twice.status).toBe(400);
    expect((await twice.json()).field).toBe("name");
    expect((await call("/kitchen/templates", owner, "POST", { ...template, name: "Bad", pages: {} })).status).toBe(400);
    expect(await (await call("/kitchen/template?kind=backOffice", cook)).json()).toEqual({ template: null });
    expect((await call(`/kitchen/templates/${saved.id}`, owner, "DELETE")).status).toBe(200);
    expect(await (await call("/kitchen/templates", owner)).json()).toEqual({ templates: [] });
  });
});
