import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  APP_NAMES,
  APP_NEEDS,
  LICENCE_SETTING,
  licencePublicKey,
  makeLicenceKeys,
  setLicence,
  signLicence,
  type LicencePayload,
} from "@foodcost/auth";
import { withCompany } from "@foodcost/db";
import { BACKED_UP_SETTINGS } from "@foodcost/backup";
import { APP_ONLY } from "../src/api-v1.ts";
import { appsOfPath } from "../src/app-routes.ts";
import { behindTheDoor } from "../src/backoffice-routes.ts";
import { createApp } from "../src/app.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/*
 * The template editor behind a licence code (ADR 0050, fifth step; ADR 0034 amendment of 1 Jan 2027): the part `templates` closes the
 * library and a live template of the business's own; where the server has a public key, the part goes on only by entering a code that
 * checks out under it, and it is off again once the code's end day has passed. The gallery, the standard templates and what was made
 * stay.
 */
const keys = makeLicenceKeys();
const payload: LicencePayload = { product: "templates", customer: "Café Léon", vat: "BE0123456749", made: "2027-01-01", until: null };
const code = (p: Partial<LicencePayload> = {}) => signLicence({ ...payload, ...p }, keys.privatePem);
/** A standard back office template with the help line under the action menu: a template of the business's own. */
const template = {
  kind: "backOffice",
  sidebar: "open",
  menus: "locked",
  pages: {
    list: { filters: ["helpLine"], body: ["search", "filterRow", "content"], sidePanel: [], foot: [], menus: null },
    form: { filters: [], body: ["content"], sidePanel: [], foot: [], menus: null },
    detail: { filters: [], body: ["figuresStrip", "content"], sidePanel: [], foot: [], menus: null },
  },
};

let free: Install;
let checked: Install;
const json = async <T>(r: Response) => (await r.json()) as T;

beforeAll(async () => {
  free = await install();
  // The same install, started with the public key: the routes are asked through an app that knows it.
  checked = await install();
  checked.app = createApp({
    db: checked.db,
    auth: checked.auth,
    baseURL: "http://localhost:3000",
    templatesLicenceKey: licencePublicKey(keys.publicText),
  });
  const app = checked.app;
  checked.call = async (path, cookie, method = "GET", body?) =>
    app.request(`http://localhost:3000/api/kitchen${path}`, {
      method,
      headers: { cookie, origin: "http://localhost:3000", ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
}, 60_000);
afterAll(async () => {
  await free.db.close();
  await checked.db.close();
  cleanUp();
});

describe("the part", () => {
  it("stands on nothing, nothing stands on it, it starts off, and its settings are in the backup", () => {
    expect(APP_NAMES).toContain("templates");
    expect(APP_NEEDS.templates).toEqual([]);
    for (const name of APP_NAMES) expect(APP_NEEDS[name], name).not.toContain("templates");
    expect(BACKED_UP_SETTINGS).toContain("apps.templates");
    expect(BACKED_UP_SETTINGS).toContain(LICENCE_SETTING);
  });
  it("closes the library and nothing else; the live template and the Apps page stay shared", () => {
    expect(appsOfPath("/templates")).toEqual(["templates"]);
    expect(appsOfPath("/templates/t-1")).toEqual(["templates"]);
    expect(appsOfPath("/api/kitchen/templates")).toEqual(["templates"]);
    expect(appsOfPath("/template")).toEqual([]);
    expect(appsOfPath("/apps/licence")).toEqual([]);
    expect(behindTheDoor("POST", "/api/kitchen/apps/licence")).toBe(true);
    expect(APP_ONLY.test("/apps/licence")).toBe(true);
    expect(APP_ONLY.test("/apps")).toBe(false);
    expect(behindTheDoor("GET", "/api/kitchen/templates")).toBe(true);
  });

  it("without a key: a switch like the others; off, the library and a template of its own are closed, the standard one and reading stay", async () => {
    const { call, owner, cook } = free;
    expect((await json<Record<string, boolean>>(await call("/apps", owner))).templates).toBe(false);
    expect(await json<unknown>(await call("/apps/licence", owner))).toEqual({ needed: false, licence: null, endsSoon: false });
    expect((await call("/apps/licence", cook)).status).toBe(403);
    // Off: the library is closed with the part's name, a template of the business's own is refused the same way.
    const closed = await call("/templates", owner);
    expect(closed.status).toBe(403);
    expect(await json<{ appOff: string }>(closed)).toMatchObject({ appOff: "templates" });
    const refused = await call("/template", owner, "PUT", template);
    expect(refused.status).toBe(403);
    expect(await json<{ appOff: string; error: string }>(refused)).toMatchObject({ appOff: "templates" });
    expect((await json<{ error: string }>(await call("/template", owner, "PUT", template))).error).toContain(
      "template editor is switched off",
    );
    // Reading the live template and going back to the standard arrangement are free, for the business whose licence ended too.
    expect(await json<unknown>(await call("/template?kind=backOffice", cook))).toEqual({ template: null });
    expect((await call("/template?kind=backOffice", owner, "DELETE")).status).toBe(200);
    // On: the owner switches it on, and the library and a template of its own open.
    expect((await json<Record<string, boolean>>(await call("/apps", owner, "PUT", { templates: true }))).templates).toBe(true);
    expect(await json<unknown>(await call("/templates", owner))).toEqual({ templates: [] });
    expect((await call("/template", owner, "PUT", template)).status).toBe(200);
    expect((await json<{ template: unknown }>(await call("/template?kind=backOffice", cook))).template).toEqual(template);
    // Off again: what was made keeps being drawn, only editing closes.
    expect((await json<Record<string, boolean>>(await call("/apps", owner, "PUT", { templates: false }))).templates).toBe(false);
    expect((await json<{ template: unknown }>(await call("/template?kind=backOffice", cook))).template).toEqual(template);
    expect((await call("/templates", owner)).status).toBe(403);
    expect((await call("/template?kind=backOffice", owner, "DELETE")).status).toBe(200);
    expect(await json<unknown>(await call("/template?kind=backOffice", cook))).toEqual({ template: null });
  });

  it("with a key: the switch alone is refused, a code that checks out and names this business switches it on, and the log gets a line", async () => {
    const { call, owner, cook, db, companyId } = checked;
    expect(await json<unknown>(await call("/apps/licence", owner))).toEqual({ needed: true, licence: null, endsSoon: false });
    const alone = await call("/apps", owner, "PUT", { templates: true });
    expect(alone.status).toBe(400);
    expect(await json<{ error: string; field: string }>(alone)).toMatchObject({
      error: "Enter the licence code of the template editor first.",
      field: "templates",
    });
    // Only someone who writes settings enters a code, and a code that is not one is refused before anything is looked up.
    expect((await call("/apps/licence", cook, "POST", { code: code() })).status).toBe(403);
    for (const bad of [{ code: "FCTP1.nope.nope" }, { code: 12 }, {}, { code: code().slice(0, -3) }]) {
      const r = await call("/apps/licence", owner, "POST", bad);
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
    // A code for another business is refused, naming the number to type first; the business has none yet.
    const other = await call("/apps/licence", owner, "POST", { code: code({ vat: "BE0999999999" }) });
    expect(other.status).toBe(400);
    expect((await json<{ error: string }>(other)).error).toContain("Type the VAT number of this business under Business options first");
    await db.kysely.updateTable("companies").set({ vat_number: "BE0123456749" }).where("id", "=", companyId).execute();
    const mismatch = await call("/apps/licence", owner, "POST", { code: code({ vat: "BE0999999999" }) });
    expect((await json<{ error: string }>(mismatch)).error).toBe(
      "That licence code is for the business with VAT number BE0999999999; this business has BE0123456749.",
    );
    // One that already ended is refused too.
    const ended = await call("/apps/licence", owner, "POST", { code: code({ until: "2026-12-31" }) });
    expect((await json<{ error: string }>(ended)).error).toBe("That licence code ended on 2026-12-31. Ask for a new one.");
    expect((await json<Record<string, boolean>>(await call("/apps", owner))).templates).toBe(false);
    // The right one: kept, the part on, the library open, the log says who it is for and never the code.
    const good = await call("/apps/licence", owner, "POST", { code: code({ until: "2099-12-31" }) });
    expect(good.status).toBe(200);
    const answer = await json<{ needed: boolean; licence: LicencePayload; endsSoon: boolean; apps: Record<string, boolean> }>(good);
    expect(answer.needed).toBe(true);
    expect(answer.licence).toMatchObject({ customer: "Café Léon", vat: "BE0123456749", until: "2099-12-31", ended: false });
    expect(answer.endsSoon).toBe(false);
    expect(answer.apps.templates).toBe(true);
    expect(await json<unknown>(await call("/templates", owner))).toEqual({ templates: [] });
    const logged = await json<{ kind: string; detail: Record<string, unknown> | string | null }[]>(await call("/security-log", owner));
    const line = logged.find((e) => e.kind === "licence.entered");
    expect(typeof line?.detail === "string" ? JSON.parse(line.detail) : line?.detail).toEqual({
      product: "templates",
      customer: "Café Léon",
      until: "2099-12-31",
    });
    expect(JSON.stringify(logged)).not.toContain("FCTP1.");
    // Off and on again by the switch: allowed while the code holds.
    expect((await json<Record<string, boolean>>(await call("/apps", owner, "PUT", { templates: false }))).templates).toBe(false);
    expect((await json<Record<string, boolean>>(await call("/apps", owner, "PUT", { templates: true }))).templates).toBe(true);
    // A code for any business (no VAT number) is fine too, and a code that ends within thirty days says so.
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const any = await json<{ licence: { daysLeft: number }; endsSoon: boolean }>(
      await call("/apps/licence", owner, "POST", { code: code({ vat: null, until: soon }) }),
    );
    expect(any.endsSoon).toBe(true);
    expect(any.licence.daysLeft).toBeLessThanOrEqual(10);
  });

  it("with a key: once the end day has passed the part is off, the switch says so, and what was made keeps being drawn", async () => {
    const { call, owner, cook, db, companyId } = checked;
    expect((await call("/template", owner, "PUT", template)).status).toBe(200);
    // The code's day passes: written straight into the setting, as time would leave it.
    await withCompany(db, companyId, (s) => setLicence(s, code({ until: "2026-12-31" })));
    expect((await json<Record<string, boolean>>(await call("/apps", owner))).templates).toBe(false);
    expect((await call("/templates", owner)).status).toBe(403);
    const again = await call("/apps", owner, "PUT", { templates: true });
    expect(again.status).toBe(400);
    expect((await json<{ error: string }>(again)).error).toBe(
      "The licence code of the template editor ended on 2026-12-31. Enter a new one.",
    );
    expect(await json<unknown>(await call("/apps/licence", owner))).toMatchObject({
      needed: true,
      licence: { until: "2026-12-31", ended: true },
    });
    expect((await json<{ template: unknown }>(await call("/template?kind=backOffice", cook))).template).toEqual(template);
    expect((await call("/template", owner, "PUT", template)).status).toBe(403);
    expect((await call("/template?kind=backOffice", owner, "DELETE")).status).toBe(200);
  });
});
