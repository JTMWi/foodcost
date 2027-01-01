import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MENU_LOCKS,
  SIDEBAR_FOLDS,
  TEMPLATE_BLOCK_SLOTS,
  TEMPLATE_BLOCKS,
  TEMPLATE_KINDS,
  TEMPLATE_PAGES,
  TEMPLATE_SETTINGS,
  TEMPLATE_SLOTS,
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
  MENU_LOCKS as UI_LOCKS,
  SIDEBAR_FOLDS as UI_FOLDS,
  SLOTS as UI_SLOTS,
  TEMPLATE_PAGES as UI_PAGES,
  pageMenus,
  parseTemplate,
  standardTemplate,
  templateProblems,
} from "../../../packages/ui/src/template.ts";
import { TEMPLATE_KINDS as UI_KINDS } from "../../../packages/ui/src/templates.ts";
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
    for (const kind of UI_KINDS) expect(templateProblems(standardTemplate(kind))).toEqual([]);
  });

  it("is in the backup file, read by every app in the app only, and changed only behind the back office door", async () => {
    for (const key of TEMPLATE_SETTINGS) expect(BACKED_UP_SETTINGS).toContain(key);
    expect(appOfPath("/api/kitchen/template")).toBeNull();
    expect(appOfPath("/api/kitchen/templates")).toBeNull();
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
    await refused({ ...template, kind: "till" }, "kind", "not built yet");
    await refused({ ...template, sidebar: "hidden" }, "sidebar", "sidebar");
    await refused({ ...template, menus: "loose" }, "menus", "locked or free");
    await refused({ ...template, pages: { ...pages, form: { ...pages.form, menus: { tabMenu: "floating" } } } }, "pages.form", "tab menu");
    await refused({ ...template, pages: { ...pages, form: { ...pages.form, menus: "row" } } }, "pages.form", "as an object");
    await refused({ ...template, pages: { ...pages, form: { body: [] } } }, "pages.form", "once");
    await refused({ ...template, pages: { ...pages, form: { body: ["content"], foot: ["content"] } } }, "pages.form", "cannot stand");
    await refused({ ...template, pages: { ...pages, form: { body: ["content", "search", "search"] } } }, "pages.form", "twice");
    await refused({ ...template, pages: { ...pages, form: { body: ["content", "carousel"] } } }, "pages.form", "not one the editor knows");
    await refused({ ...template, pages: { list: pages.list, form: pages.form } }, "pages.detail", "missing");
    expect(await (await call("/kitchen/template?kind=backOffice", cook)).json()).toEqual({ template: null });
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
