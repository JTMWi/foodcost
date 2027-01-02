import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bundleSwitches, createAuth, migrateAuth, ROLE_NAMES, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

/*
 * Who the server lets into which route, for every built-in role (ADR 0027). Roles are becoming data a business can
 * edit; until one does, each built-in role must reach exactly the routes recorded here. Every route is asked with
 * no body by a person of every role, with the business's apps all on: "no" is the answer "Your role can't do this".
 * Update the snapshot only when what a role may do is meant to change (`vitest run -u`), and say so in the change.
 */
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let app: ReturnType<typeof createApp>;
let companyId = "";
let owner = "";
const dir = mkdtempSync(join(tmpdir(), "fc-route-roles-"));
const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) =>
  app.request(`${BASE}${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...extra },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

/** People of every role, signed in, in the business. The owner makes the others by invitation, as in the app. */
const people = new Map<string, string>();

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "r".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  const auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, backups: { dir, keep: 3, time: { h: 2, m: 30 } } });
  const o = await auth.api.signUpEmail({ body: { email: "owner@example.com", password: PASSWORD, name: "Owner" }, returnHeaders: true });
  owner = cookies(o.headers);
  companyId = (await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  }))!.id;
  await call("/api/kitchen/confirm-password", owner, "POST", { password: PASSWORD });
  expect(
    (
      await call("/api/kitchen/apps", owner, "PUT", {
        shifts: true,
        tasks: true,
        accounting: true,
        quotes: true,
        requests: true,
        mealplan: true,
        foodsafety: true,
        rental: true,
        templates: true,
      })
    ).status,
  ).toBe(200);
  people.set("owner", owner);
  for (const role of ROLE_NAMES.filter((r) => r !== "owner")) {
    const made = await call("/api/kitchen/team/invitations", owner, "POST", { email: `${role}@example.com`, role });
    expect(made.status, role).toBe(201);
    const id = ((await made.json()) as { id: string }).id;
    // Through the library directly: signing up over HTTP is limited to 5 a minute.
    const up = await auth.api.signUpEmail({
      headers: new Headers({ "x-invitation-id": id }),
      body: { email: `${role}@example.com`, password: PASSWORD, name: role },
      returnHeaders: true,
    });
    const cookie = cookies(up.headers);
    const asThem = new Headers({ cookie });
    await auth.api.acceptInvitation({ headers: asThem, body: { invitationId: id } });
    await auth.api.setActiveOrganization({ headers: asThem, body: { organizationId: companyId } });
    people.set(role, cookie);
  }
}, 60_000);
afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  await db.close();
});

describe("who reaches which route", () => {
  it("matches the recorded table for every built-in role", async () => {
    const routes = app.routes
      .filter((r) => r.path.startsWith("/api/kitchen/") && ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(r.method))
      .map((r) => `${r.method} ${r.path.slice("/api/kitchen".length)}`);
    const unique = [...new Set(routes)].sort();
    expect(unique.length).toBeGreaterThan(150);
    const lines: string[] = [];
    for (const route of unique) {
      const [method, path] = route.split(" ") as [string, string];
      const url = `/api/kitchen${path.replace(/:[A-Za-z]+(\{[^}]*\})?/g, "x").replace(/\*$/, "x")}`;
      const reach: string[] = [];
      for (const role of ["owner", ...ROLE_NAMES.filter((r) => r !== "owner")]) {
        const res = await call(url, people.get(role)!, method, method === "GET" ? undefined : {});
        const text = await res.text();
        const refused = res.status === 403 && /Your role can't/.test(text);
        if (!refused) reach.push(role);
        expect(res.status, `${role} ${route}: ${text.slice(0, 200)}`).toBeLessThan(500);
      }
      lines.push(`${route}: ${reach.join(" ")}`);
    }
    expect(lines.join("\n")).toMatchSnapshot();
  }, 300_000);
});

/** Gives a person's membership another text, as an owner will once roles can be edited (ADR 0027). */
const setRole = async (role: string, text: string) => {
  // The membership and user tables belong to the sign-in library, so they are not in our typed schema.
  const k = db.kysely as unknown as {
    selectFrom(t: string): {
      select(c: string): { where(c: string, o: string, v: string): { executeTakeFirstOrThrow(): Promise<{ id: string }> } };
    };
    updateTable(t: string): { set(v: object): { where(c: string, o: string, v: string): { execute(): Promise<unknown> } } };
  };
  const user = await k.selectFrom("users").select("id").where("email", "=", `${role}@example.com`).executeTakeFirstOrThrow();
  await k.updateTable("memberships").set({ role: text }).where("userId", "=", user.id).execute();
};
const addIngredient = (cookie: string, url = "/api/kitchen/ingredients") =>
  call(url, cookie, "POST", { name: `Salt ${Math.random()}`, pack: { priceCents: 100, qty: 1, unit: "kg" } });

describe("what the server lets a person do, from all their roles", () => {
  it("tells the screens what a person's roles allow", async () => {
    for (const role of ["manager", "cook", "viewer"]) {
      const me = (await (await call("/api/me", people.get(role)!)).json()) as {
        activeCompany: { role: string; roles: string[]; permissions: string[]; taskLevel: string };
      };
      expect(me.activeCompany.roles).toEqual([role]);
      expect([...me.activeCompany.permissions].sort()).toEqual(bundleSwitches(role as "cook").sort());
    }
  });

  it("adds the rights of several roles together, at once, and takes them away with the role", async () => {
    // A cook cannot see or change prices; a viewer sees them; a cook who is also a viewer sees them but cannot change them.
    expect((await call("/api/kitchen/ingredients", people.get("cook")!)).status).toBe(200);
    expect((await call("/api/kitchen/price-alerts", people.get("cook")!)).status).toBe(403);
    await setRole("cook", "cook,viewer");
    expect((await call("/api/kitchen/price-alerts", people.get("cook")!)).status).toBe(200);
    expect((await addIngredient(people.get("cook")!)).status).toBe(201); // a cook may add one by name
    expect((await call("/api/kitchen/vendors", people.get("cook")!, "POST", { name: "Mill" })).status).toBe(403); // neither may change vendors
    await setRole("cook", "cook,manager");
    expect((await call("/api/kitchen/vendors", people.get("cook")!, "POST", { name: "Mill" })).status).toBe(201);
    await setRole("cook", "cook");
    expect((await call("/api/kitchen/vendors", people.get("cook")!, "POST", { name: "Mill 2" })).status).toBe(403);
  });

  it("uses a role the business saved, and a name nobody knows allows nothing", async () => {
    const save = (key: string, switches: string[], archivedAt: number | null = null) =>
      withCompany(db, companyId, (s) =>
        s
          .insertInto("company_roles", {
            id: `id-${key}`,
            key,
            name: key,
            switches: JSON.stringify(switches),
            preset: null,
            preset_snapshot: null,
            task_level: "cook",
            created_at: 1,
            archived_at: archivedAt,
          })
          .execute(),
      );
    await save("r_buyer", ["price.read", "price.write", "recipe.read"]);
    await setRole("viewer", "r_buyer");
    const asBuyer = people.get("viewer")!;
    expect((await call("/api/kitchen/vendors", asBuyer, "POST", { name: "Farm" })).status).toBe(201);
    expect((await call("/api/kitchen/stock/locations", asBuyer, "POST", { name: "Cellar" })).status).toBe(403); // not in its switches
    const me = (await (await call("/api/me", asBuyer)).json()) as { activeCompany: { permissions: string[]; taskLevel: string } };
    expect(me.activeCompany.permissions.sort()).toEqual(["price.read", "price.write", "recipe.read"]);
    expect(me.activeCompany.taskLevel).toBe("cook");
    await setRole("viewer", "r_unknown");
    expect((await call("/api/kitchen/ingredients", asBuyer)).status).toBe(403);
    await setRole("viewer", "viewer");
  });

  it("gives an API token what all its owner's roles give, as they are now", async () => {
    await setRole("cook", "cook,viewer");
    const asCook = people.get("cook")!;
    expect((await call("/api/kitchen/confirm-password", asCook, "POST", { password: PASSWORD })).status).toBe(200);
    const made = await call("/api/kitchen/api-tokens", asCook, "POST", { name: "Sheet", scope: "write" });
    expect(made.status).toBe(201);
    const token = ((await made.json()) as { token: string }).token;
    const v1 = (path: string, method = "GET", body?: unknown) =>
      app.request(`${BASE}/api/v1${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    expect((await v1("/price-alerts")).status).toBe(200); // from the viewer role
    expect((await v1("/vendors", "POST", { name: "Via token" })).status).toBe(403);
    await setRole("cook", "cook");
    expect((await v1("/price-alerts")).status).toBe(403); // the token follows the person's roles now
  });
});
