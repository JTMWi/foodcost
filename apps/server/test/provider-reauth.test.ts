import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, hasTwoStep, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the sign-in library's tables are not in our schema types
const raw = () => db.kysely as any;
const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
let cook: string;
let cookUserId: string;
let cookSessionId: string;
let companyId: string;

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown, extra: Record<string, string> = {}) =>
  app.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...extra },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "z".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  companyId = company!.id;
  // A cook who joins by invitation, as the join page does.
  expect((await call("/kitchen/confirm-password", owner, "POST", { password: PASSWORD })).status).toBe(200);
  const inv = await (await call("/kitchen/team/invitations", owner, "POST", { email: "cleo@example.com", role: "cook" })).json();
  const res = await call(
    "/auth/sign-up/email",
    "",
    "POST",
    { email: "cleo@example.com", password: PASSWORD, name: "Cleo Cook" },
    { "x-invitation-id": inv.id },
  );
  cook = cookies(res.headers);
  await call("/auth/organization/accept-invitation", cook, "POST", { invitationId: inv.id });
  await call("/auth/organization/set-active", cook, "POST", { organizationId: companyId });
  cookUserId = (await raw().selectFrom("users").select("id").where("email", "=", "cleo@example.com").executeTakeFirstOrThrow()).id;
  cookSessionId = (await raw().selectFrom("sessions").select("id").where("userId", "=", cookUserId).executeTakeFirstOrThrow()).id;
}, 30_000);
afterAll(async () => {
  await db.close();
});

/** Makes the cook's login one that only a provider can open: the password account goes, a Google one comes. */
async function becomeGoogleOnly() {
  await raw().deleteFrom("accounts").where("userId", "=", cookUserId).where("providerId", "=", "credential").execute();
  const at = new Date().toISOString();
  await raw()
    .insertInto("accounts")
    .values({ id: "acc-google-1", accountId: "google-sub-1", providerId: "google", userId: cookUserId, createdAt: at, updatedAt: at })
    .execute();
}
const setSessionAge = async (ms: number) => {
  await raw()
    .updateTable("sessions")
    .set({ createdAt: new Date(Date.now() - ms).toISOString() })
    .where("id", "=", cookSessionId)
    .execute();
};

describe("password again for a login with no password (ADR 0048)", () => {
  it("still asks a person with a password for it", async () => {
    const how = await (await call("/kitchen/confirm-password", cook)).json();
    expect(how).toMatchObject({ recent: false, method: "password", provider: null });
    const refused = await call("/kitchen/confirm-password", cook, "POST", { provider: true });
    expect(refused.status).toBe(400);
  });

  it("refuses an older session and says to sign in again", async () => {
    await becomeGoogleOnly();
    await setSessionAge(6 * 60_000);
    const how = await (await call("/kitchen/confirm-password", cook)).json();
    expect(how).toMatchObject({ method: "provider", provider: "google", fresh: false });
    const res = await call("/kitchen/confirm-password", cook, "POST", { provider: true });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ provider: "google" });
    expect((await (await call("/kitchen/confirm-password", cook)).json()).recent).toBe(false);
  });

  it("takes a sign-in with the provider from the last five minutes instead", async () => {
    await setSessionAge(60_000);
    const how = await (await call("/kitchen/confirm-password", cook)).json();
    expect(how).toMatchObject({ recent: false, method: "provider", provider: "google", fresh: true });
    const ok = await call("/kitchen/confirm-password", cook, "POST", { provider: true });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ ok: true, validMinutes: 10 });
    expect((await (await call("/kitchen/confirm-password", cook)).json()).recent).toBe(true);
  });

  it("writes who was asked and how to the security log", async () => {
    const rows: { kind: string; detail: string | null }[] = await raw()
      .selectFrom("security_events")
      .select(["kind", "detail"])
      .where("kind", "like", "password_confirm.%")
      .where("user_id", "=", cookUserId)
      .execute();
    expect(rows.some((r) => r.kind === "password_confirm.ok" && r.detail?.includes("google"))).toBe(true);
    expect(rows.some((r) => r.kind === "password_confirm.failed" && r.detail?.includes("has_password"))).toBe(true);
    expect(rows.some((r) => r.kind === "password_confirm.failed" && r.detail?.includes("provider_stale"))).toBe(true);
  });

  it("counts a login with only a provider as having a second step, and the team list says how each person signs in", async () => {
    expect(await hasTwoStep(db, cookUserId)).toBe(true);
    const o = await raw().selectFrom("users").select("id").where("email", "=", "owner@example.com").executeTakeFirstOrThrow();
    expect(await hasTwoStep(db, o.id)).toBe(false);
    const team = await (await call("/kitchen/team", owner)).json();
    const by = (email: string) => team.members.find((m: { email: string }) => m.email === email);
    expect(by("owner@example.com").signIn).toEqual({ password: true, providers: [] });
    expect(by("cleo@example.com").signIn).toEqual({ password: false, providers: ["google"] });
  });
});
