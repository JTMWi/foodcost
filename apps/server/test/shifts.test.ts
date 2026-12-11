import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApiToken, createAuth, listSecurityEvents, migrateAuth, type Auth, type AuthConfig, type StartApp } from "@foodcost/auth";
import { connect, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";
import { appOfPath } from "../src/app-routes.ts";

/*
 * Shift planning's base (ADR 0017): the switches that let an install run shift planning alone, and people,
 * positions and sites. A switch is tested like a permission: what is off must not answer, whatever asks.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

interface Install {
  db: Db;
  auth: Auth;
  app: ReturnType<typeof createApp>;
  companyId: string;
  owner: string;
  manager: string;
  cook: string;
  userIds: Record<string, string>;
  call(path: string, cookie: string, method?: string, body?: unknown): Promise<Response>;
}
const dir = mkdtempSync(join(tmpdir(), "fc-shifts-"));
mkdirSync(join(dir, "shifts", "assets"), { recursive: true });
writeFileSync(join(dir, "shifts", "index.html"), "<!doctype html><title>Shifts</title>");
mkdirSync(join(dir, "web"), { recursive: true });
writeFileSync(join(dir, "web", "index.html"), "<!doctype html><title>Foodcost</title>");

async function install(startApp?: StartApp, productName?: string): Promise<Install> {
  const db = connect({ kind: "sqlite", path: ":memory:" });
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
  const auth = createAuth(cfg);
  const app = createApp({
    db,
    auth,
    baseURL: BASE,
    webRoot: join(dir, "web"),
    shiftsRoot: join(dir, "shifts"),
    ...(startApp ? { startApp } : {}),
    ...(productName ? { productName } : {}),
  });
  const userIds: Record<string, string> = {};
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  userIds.owner = o.response.user.id;
  const owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  const join_ = async (role: "manager" | "cook") => {
    await auth.api.createInvitation({
      headers: new Headers({ cookie: owner }),
      body: { email: `${role}@example.com`, role, organizationId: company!.id },
    });
    const invite = sent.at(-1)!.split("/").at(-1)!;
    const u = await auth.api.signUpEmail({
      headers: new Headers({ "x-invitation-id": invite }),
      body: { email: `${role}@example.com`, password: PASSWORD, name: role === "cook" ? "Cook" : "Manager" },
      returnHeaders: true,
    });
    userIds[role] = u.response.user.id;
    const cookie = cookies(u.headers);
    await auth.api.acceptInvitation({ headers: new Headers({ cookie }), body: { invitationId: invite } });
    await auth.api.setActiveOrganization({ headers: new Headers({ cookie }), body: { organizationId: company!.id } });
    return cookie;
  };
  const manager = await join_("manager");
  const cook = await join_("cook");
  const call = async (path: string, cookie: string, method = "GET", body?: unknown) =>
    app.request(`${BASE}/api/kitchen${path}`, {
      method,
      headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  return { db, auth, app, companyId: company!.id, owner, manager, cook, userIds, call };
}

let both: Install;
let alone: Install;
beforeAll(async () => {
  both = await install();
  alone = await install("shifts");
}, 60_000);
afterAll(async () => {
  await both.db.close();
  await alone.db.close();
  rmSync(dir, { recursive: true, force: true });
});

describe("which app a path belongs to", () => {
  it("counts everything not named as food costing, so a new route is closed in a shift-only install by default", () => {
    for (const p of ["/recipes", "/ingredients/x", "/menu", "/stock/counts", "/stocktakes", "/images/1", "/invoices", "/reports/costs"])
      expect(appOfPath(p), p).toBe("kitchen");
    expect(appOfPath("/something-new")).toBe("kitchen");
    for (const p of ["/people", "/people/1/contracts", "/positions/usual"]) expect(appOfPath(p), p).toBe("shifts");
    for (const p of ["/apps", "/options", "/team/members/1", "/sites", "/history/saves", "/backups", "/api-tokens", "/security-log"])
      expect(appOfPath(p), p).toBeNull();
    // The same under either mount point; a name that only starts like a shared one is not shared.
    expect(appOfPath("/api/kitchen/recipes")).toBe("kitchen");
    expect(appOfPath("/api/v1/people")).toBe("shifts");
    expect(appOfPath("/api/v1/sites")).toBeNull();
    expect(appOfPath("/sitesmap")).toBe("kitchen");
  });
});

describe("an install for food costing", () => {
  it("is called Foodcost, opens food costing, and has shift planning off until the business switches it on", async () => {
    const { app, call, owner, cook, manager } = both;
    expect(await (await app.request(`${BASE}/api/setup`)).json()).toEqual({
      needsFirstUser: false,
      productName: "Foodcost",
      startApp: "kitchen",
    });
    expect(await (await call("/apps", cook)).json()).toEqual({ kitchen: true, inventory: true, shifts: false });
    expect((await call("/recipes", owner)).status).toBe(200);
    const off = await call("/people", owner);
    expect(off.status).toBe(403);
    expect(await off.json()).toEqual({
      error: "Shift planning is switched off for this business. An owner or admin can switch it on under You.",
      appOff: "shifts",
    });
    expect((await call("/positions", owner, "POST", { name: "Cook" })).status).toBe(403);
    // Sites belong to every app.
    expect((await call("/sites", cook)).status).toBe(200);

    expect((await call("/apps", manager, "PUT", { shifts: true })).status).toBe(403);
    expect((await call("/apps", owner, "PUT", { shifts: "yes" })).status).toBe(400);
    expect((await call("/apps", owner, "PUT", { tasks: true })).status).toBe(400);
    expect(await (await call("/apps", owner, "PUT", { shifts: true })).json()).toEqual({ kitchen: true, inventory: true, shifts: true });
    expect((await call("/people", owner)).status).toBe(200);
  });

  it("closes food costing when it is switched off, and says the inventory app goes with it", async () => {
    const { call, owner, cook, db, companyId } = both;
    expect(await (await call("/apps", owner, "PUT", { kitchen: false })).json()).toEqual({
      kitchen: false,
      inventory: false,
      shifts: true,
    });
    for (const path of ["/recipes", "/ingredients", "/menu", "/stock", "/stocktakes", "/vendors", "/price-changes", "/invoices"]) {
      const res = await call(path, owner);
      expect(res.status, path).toBe(403);
      expect((await res.json()).appOff, path).toBe("kitchen");
    }
    expect((await call("/ingredients", owner, "POST", { name: "Salt" })).status).toBe(403);
    expect((await call("/stock/counts", cook, "POST", { counts: [] })).status).toBe(403);
    // What every app shares stays open.
    for (const path of ["/apps", "/options", "/sites", "/team", "/history/saves", "/api-tokens"])
      expect((await call(path, owner)).status, path).toBe(200);
    // Not both off: nothing would be left to open.
    const none = await call("/apps", owner, "PUT", { shifts: false });
    expect(none.status).toBe(400);
    expect((await none.json()).error).toMatch(/Keep food costing or shift planning on/);
    // Back on: the inventory app is as it was chosen, which was on.
    expect(await (await call("/apps", owner, "PUT", { kitchen: true })).json()).toEqual({ kitchen: true, inventory: true, shifts: true });
    expect((await call("/recipes", owner)).status).toBe(200);
    // Each switch is in the security log.
    const log = await listSecurityEvents(db, companyId, { limit: 50 });
    expect(log.filter((e) => e.kind === "apps.changed").map((e) => e.detail)).toEqual(
      expect.arrayContaining([{ shifts: true }, { kitchen: false, inventory: false }, { kitchen: true, inventory: true }]),
    );
  });
});

describe("an install for shift planning alone", () => {
  it("is called Shifty, opens shift planning, and gives out no recipe, price or stock", async () => {
    const { app, call, owner, cook, manager } = alone;
    expect(await (await app.request(`${BASE}/api/setup`)).json()).toEqual({
      needsFirstUser: false,
      productName: "Shifty",
      startApp: "shifts",
    });
    expect(await (await call("/apps", cook)).json()).toEqual({ kitchen: false, inventory: false, shifts: true });
    for (const who of [owner, manager, cook])
      for (const path of ["/recipes", "/ingredients", "/menu", "/stock", "/stocktakes", "/reports/costs", "/barcodes"])
        expect((await call(path, who)).status, path).toBe(403);
    expect((await call("/people", owner)).status).toBe(200);
    expect((await app.request(`${BASE}/shifts/`)).status).toBe(200);
    expect(await (await app.request(`${BASE}/shifts/`)).text()).toContain("<title>Shifts</title>");
    expect((await app.request(`${BASE}/shifts`)).status).toBe(301);
  });

  it("closes the same routes to an API token", async () => {
    const { app, db, companyId, userIds, call, owner } = alone;
    const { token } = await createApiToken(db, { userId: userIds.owner!, companyId, name: "Script", scope: "write" });
    const v1 = (path: string) => app.request(`${BASE}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
    expect((await v1("/recipes")).status).toBe(403);
    expect((await v1("/stock")).status).toBe(403);
    expect((await v1("/people")).status).toBe(200);
    expect((await v1("/sites")).status).toBe(200);
    const paths = (await (await app.request(`${BASE}/api/v1/openapi.json`)).json()).paths;
    expect(Object.keys(paths)).toEqual(expect.arrayContaining(["/people", "/people/{id}/contracts", "/positions", "/sites/{id}"]));
    // A business in such an install can still switch food costing on for itself.
    expect((await (await call("/apps", owner, "PUT", { kitchen: true })).json()).kitchen).toBe(true);
    expect((await v1("/recipes")).status).toBe(200);
    await call("/apps", owner, "PUT", { kitchen: false });
  });

  it("takes its name from the server's settings", async () => {
    const named = await install("shifts", "Rooster");
    expect((await (await named.app.request(`${BASE}/api/setup`)).json()).productName).toBe("Rooster");
    await named.db.close();
  });
});

describe("people, positions and sites", () => {
  let cookPos = "";
  let ana = "";
  let site = "";

  it("lets owners build the positions list; managers read it; ordinary staff get nothing", async () => {
    const { call, owner, manager, cook } = alone;
    expect(await (await call("/positions", owner)).json()).toEqual([]);
    expect((await call("/positions/usual", manager, "POST")).status).toBe(403);
    const usual = await call("/positions/usual", owner, "POST");
    expect(usual.status).toBe(201);
    expect((await usual.json()).map((p: { name: string }) => p.name)).toEqual(["Bartender", "Busser", "Cook", "Runner", "Server"]);
    const list = await (await call("/positions", manager)).json();
    cookPos = list.find((p: { name: string }) => p.name === "Cook").id;
    expect((await call("/positions", cook)).status).toBe(403);
    expect((await call("/positions", manager, "POST", { name: "Host" })).status).toBe(403);
    const dup = await call("/positions", owner, "POST", { name: "cook" });
    expect(dup.status).toBe(409);
    expect(await dup.json()).toEqual({ error: "There is already a position called cook.", field: "name" });
    const host = await (await call("/positions", owner, "POST", { name: "Host" })).json();
    expect((await (await call(`/positions/${host.id}`, owner, "PATCH", { archived: true })).json()).archived).toBe(true);
    expect((await (await call("/positions", owner)).json()).map((p: { name: string }) => p.name)).not.toContain("Host");
    expect((await (await call("/positions?archived=1", owner)).json()).map((p: { name: string }) => p.name)).toContain("Host");
  });

  it("adds a person linked to a login of this business only", async () => {
    const { call, owner, manager, cook, userIds } = alone;
    expect((await call("/people", cook)).status).toBe(403);
    expect((await call("/people", manager, "POST", { name: "Ana" })).status).toBe(403);
    const stranger = await call("/people", owner, "POST", { name: "Ana", userId: both.userIds.cook });
    expect(stranger.status).toBe(400);
    expect(await stranger.json()).toEqual({ error: "Choose a login from the list.", field: "userId" });
    const made = await call("/people", owner, "POST", {
      name: "Ana Peeters",
      userId: userIds.cook,
      positionIds: [cookPos],
      birthDate: "2004-05-17",
    });
    expect(made.status).toBe(201);
    const person = await made.json();
    ana = person.id;
    expect(person).toMatchObject({ name: "Ana Peeters", userId: userIds.cook, positionIds: [cookPos], contract: null, contracts: [] });
    const twice = await call("/people", owner, "POST", { name: "Twin", userId: userIds.cook });
    expect(twice.status).toBe(409);
    expect((await twice.json()).field).toBe("userId");

    const list = await (await call("/people", owner)).json();
    expect(list.people.map((p: { name: string }) => p.name)).toEqual(["Ana Peeters"]);
    expect(list.logins.map((l: { name: string; email: string }) => [l.name, l.email])).toEqual([
      ["Cook", "cook@example.com"],
      ["Manager", "manager@example.com"],
      ["Owner", "owner@example.com"],
    ]);
  });

  it("keeps contracts for owners and admins: a manager's answers carry none", async () => {
    const { call, owner, manager, cook } = alone;
    expect((await call(`/people/${ana}/contracts`, manager, "POST", { kind: "student", startsOn: "2026-09-01" })).status).toBe(403);
    const wrong = await call(`/people/${ana}/contracts`, owner, "POST", { kind: "student" });
    expect(wrong.status).toBe(400);
    expect(await wrong.json()).toEqual({ error: "Say from which date the contract runs.", field: "startsOn" });
    const first = await call(`/people/${ana}/contracts`, owner, "POST", {
      kind: "student",
      startsOn: "2026-09-01",
      weeklyHours: 12,
      variableRoster: true,
    });
    expect(first.status).toBe(201);
    const contract = (await first.json()).contracts[0];
    expect(contract).toMatchObject({
      kind: "student",
      startsOn: "2026-09-01",
      endsOn: null,
      weeklyHours: 12,
      variableRoster: true,
      written: true,
    });
    const flexi = await call(`/people/${ana}/contracts`, owner, "POST", {
      kind: "flexi",
      startsOn: "2030-01-01",
      written: false,
      viaAgency: true,
    });
    const all = (await flexi.json()).contracts;
    expect(all.map((c: { kind: string; endsOn: string | null }) => [c.kind, c.endsOn])).toEqual([
      ["flexi", null],
      ["student", "2029-12-31"],
    ]);
    expect(all[0]).toMatchObject({ written: false, viaAgency: true });
    const corrected = await call(`/people/${ana}/contracts/${contract.id}`, owner, "PUT", {
      kind: "student",
      startsOn: "2026-10-01",
      endsOn: "2029-12-31",
    });
    expect((await corrected.json()).contracts[1]).toMatchObject({ startsOn: "2026-10-01", weeklyHours: null });
    expect((await call(`/people/${ana}/contracts/${all[0].id}`, manager, "DELETE")).status).toBe(403);
    expect((await (await call(`/people/${ana}/contracts/${all[0].id}`, owner, "DELETE")).json()).contracts).toHaveLength(1);

    const seen = await (await call("/people", manager)).json();
    expect(seen.people[0].name).toBe("Ana Peeters");
    expect("contract" in seen.people[0]).toBe(false);
    expect("logins" in seen).toBe(false);
    const one = await (await call(`/people/${ana}`, manager)).json();
    expect("contract" in one || "contracts" in one).toBe(false);
    expect((await call(`/people/${ana}`, cook)).status).toBe(403);
    expect((await call(`/people/${ana}`, manager, "PUT", { name: "A." })).status).toBe(403);
    // No wage was written anywhere.
    const rows = await withCompany(alone.db, alone.companyId, (s) =>
      s.selectFrom("employment_contracts").select("hourly_wage_cents").execute(),
    );
    expect(rows.map((r) => r.hourly_wage_cents)).toEqual([null]);
  });

  it("archives a person and undoes a save from You, Changes", async () => {
    const { call, owner, manager } = alone;
    expect((await (await call(`/people/${ana}`, owner, "PUT", { archived: true })).json()).archived).toBe(true);
    expect((await (await call("/people", owner)).json()).people).toEqual([]);
    expect((await (await call("/people?archived=1", owner)).json()).people).toHaveLength(1);
    const saves = await (await call("/history/saves", owner)).json();
    expect(saves[0].label ?? saves[0].labels?.[0] ?? JSON.stringify(saves[0])).toMatch(/Ana Peeters/);
    // A manager may undo price changes, but not a save that changed people.
    expect((await call(`/history/${saves[0].batchId}/undo`, manager, "POST")).status).toBe(403);
    expect((await call(`/history/${saves[0].batchId}/undo`, owner, "POST")).status).toBe(200);
    expect((await (await call("/people", owner)).json()).people).toHaveLength(1);
  });

  it("lets owners add sites with opening hours; everyone reads them", async () => {
    const { call, owner, manager, cook } = alone;
    expect((await (await call("/sites", cook)).json()).map((s: { name: string }) => s.name)).toEqual(["Main"]);
    expect((await call("/sites", manager, "POST", { name: "Bar" })).status).toBe(403);
    const made = await call("/sites", owner, "POST", { name: "Bar", hours: { fri: "17-2" } });
    expect(made.status).toBe(201);
    const bar = await made.json();
    site = bar.id;
    expect(bar).toMatchObject({ name: "Bar", timeZone: "Europe/Brussels", hours: { fri: "17:00-02:00", sat: "" }, archived: false });
    const wrong = await call(`/sites/${site}`, owner, "PATCH", { hours: { sat: "evening" } });
    expect(wrong.status).toBe(400);
    expect((await wrong.json()).field).toBe("hours.sat");
    expect((await call(`/sites/${site}`, manager, "PATCH", { name: "Pub" })).status).toBe(403);
    expect((await (await call(`/sites/${site}`, owner, "PATCH", { archived: true })).json()).archived).toBe(true);
    const main = (await (await call("/sites", owner)).json())[0];
    const last = await call(`/sites/${main.id}`, owner, "PATCH", { archived: true });
    expect(last.status).toBe(409);
    expect((await last.json()).error).toBe("This is the only site. A business keeps at least one.");
  });
});
