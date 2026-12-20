import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, sealerFromKey, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
const NUMBER = "85073003328";
const IBAN = "BE68539007547034";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let noKey: ReturnType<typeof createApp>;
let owner: string;
let sam: string;
let companyId: string;

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (path: string, cookie: string, method = "GET", body?: unknown, which = app, extra: Record<string, string> = {}) =>
  which.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie, origin: BASE, ...(body ? { "content-type": "application/json" } : {}), ...extra },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const json = async <T>(res: Response) => (await res.json()) as T;
type Details = {
  me: { id: string } | null;
  canSeal: boolean;
  required: boolean;
  has: { nationalNumber: boolean; iban: boolean; address: boolean };
  nationalNumber?: string | null;
  iban?: string | null;
  address?: { street: string; postalCode: string; city: string; country: string } | null;
};

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "z".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  const sealer = sealerFromKey(Buffer.alloc(32, 7).toString("base64"));
  app = createApp({ db, auth, baseURL: BASE, sealer });
  noKey = createApp({ db, auth, baseURL: BASE });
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
  await call("/auth/organization/set-active", owner, "POST", { organizationId: companyId });
  await call("/kitchen/apps", owner, "PUT", { shifts: true });
  // Sam is invited as a person and joins; the owner has no person of their own.
  const made = await json<{ id: string }>(
    await call("/kitchen/team/invitations", owner, "POST", { email: "sam@example.com", role: "cook", name: "Sam Cook" }),
  );
  const res = await call("/auth/sign-up/email", "", "POST", { email: "sam@example.com", password: PASSWORD, name: "Sam" }, app, {
    "x-invitation-id": made.id,
  });
  expect(res.status).toBe(200);
  sam = cookies(res.headers);
  expect((await call("/auth/organization/accept-invitation", sam, "POST", { invitationId: made.id })).status).toBe(200);
  expect((await call("/auth/organization/set-active", sam, "POST", { organizationId: companyId })).status).toBe(200);
  // The first /api/me joins the login to the person the invitation made.
  expect((await app.request(`${BASE}/api/me`, { headers: { cookie: sam, origin: BASE } })).status).toBe(200);
}, 30_000);
afterAll(async () => {
  await db.close();
});

const mine = async (cookie = sam) => json<Details>(await call("/kitchen/my/details", cookie));
const save = (body: unknown, cookie = sam, which = app) => call("/kitchen/my/details", cookie, "PUT", body, which);

describe("a person's own details (ADR 0043, phase 2)", () => {
  it("start empty, and the person sees them without another password step", async () => {
    const d = await mine();
    expect(d.me).not.toBeNull();
    expect(d.canSeal).toBe(true);
    expect(d.has).toEqual({ nationalNumber: false, iban: false, address: false });
  });

  it("keep what the person saves, sealed, and give it back to them only", async () => {
    const r = await save({
      nationalNumber: "85.07.30-033.28",
      iban: "BE68 5390 0754 7034",
      address: { street: "Rue Haute 1", postalCode: "1000", city: "Brussels" },
    });
    expect(r.status).toBe(200);
    expect(await mine()).toMatchObject({
      has: { nationalNumber: true, iban: true, address: true },
      nationalNumber: NUMBER,
      iban: IBAN,
      address: { street: "Rue Haute 1", postalCode: "1000", city: "Brussels", country: "Belgium" },
    });
    // The same values are the ones the hr routes (and Dimona) read.
    const id = (await mine()).me!.id;
    expect(await json(await call(`/kitchen/people/${id}/national-number`, owner))).toEqual({ nationalNumber: NUMBER });
    expect((await call(`/kitchen/people/${id}/private-details`, sam)).status).toBe(403);
  });

  it("change only the fields that are sent, and take one away when it is sent empty", async () => {
    expect((await save({ iban: "" })).status).toBe(200);
    expect(await mine()).toMatchObject({ has: { nationalNumber: true, iban: false, address: true }, iban: null });
  });

  it("check everything before saving anything", async () => {
    const bad = await save({ nationalNumber: "85.07.30-033.00", iban: "BE68 5390 0754 7035" });
    expect(bad.status).toBe(400);
    expect(await json(bad)).toMatchObject({ field: "nationalNumber" });
    const badIban = await save({ nationalNumber: "85.07.30-033.28", iban: "BE00 0000 0000 0000" });
    expect(badIban.status).toBe(400);
    expect(await json(badIban)).toMatchObject({ field: "iban" });
    expect((await mine()).iban).toBeNull();
    expect((await save({})).status).toBe(400);
  });

  it("are refused for a login that is nobody in the staff list, and never take an id from the request", async () => {
    expect(await mine(owner)).toMatchObject({ me: null });
    const r = await save({ iban: IBAN }, owner);
    expect(r.status).toBe(400);
    expect(await json(r)).toMatchObject({ field: "me" });
    const other = (await mine()).me!.id;
    await call("/kitchen/my/details", sam, "PUT", { iban: IBAN, staffId: "someone-else", id: "x" });
    expect((await mine()).me!.id).toBe(other);
  });

  it("are not served to an API token's route (app only)", async () => {
    const r = await call("/v1/my/details", sam);
    expect([401, 403, 404]).toContain(r.status);
  });

  it("say so when the server has no seal key, and keep nothing", async () => {
    const d = await json<Details>(await call("/kitchen/my/details", sam, "GET", undefined, noKey));
    expect(d.canSeal).toBe(false);
    const r = await save({ iban: IBAN }, sam, noKey);
    expect(r.status).toBe(400);
    expect(await json<{ error: string }>(r)).toMatchObject({ field: "iban", error: expect.stringContaining("seal key") });
  });

  it("write the field names to the security log and no value anywhere", async () => {
    const events = await db.kysely.selectFrom("security_events").selectAll().where("kind", "like", "my_details.%").execute();
    expect(events.some((e) => e.kind === "my_details.changed" && String(e.detail).includes("nationalNumber,iban,address"))).toBe(true);
    expect(events.some((e) => e.kind === "my_details.read")).toBe(true);
    const everything = JSON.stringify([
      events,
      await db.kysely.selectFrom("changes").selectAll().execute(),
      await db.kysely.selectFrom("events").selectAll().execute(),
    ]);
    for (const secret of [NUMBER, "85.07.30", IBAN, "Rue Haute", "5390 0754"]) expect(everything).not.toContain(secret);
  });

  it("show managers only who has given what, never a value, and let an owner ask for all of it", async () => {
    const id = (await mine()).me!.id;
    const seen = await json<{ required: boolean; people: { id: string; nationalNumber: boolean; iban: boolean; address: boolean }[] }>(
      await call("/kitchen/people/details-status", owner),
    );
    expect(seen.required).toBe(false);
    expect(seen.people.find((p) => p.id === id)).toEqual({ id, nationalNumber: true, iban: true, address: true });
    expect(JSON.stringify(seen)).not.toContain(NUMBER);
    // A cook may not read the list or change the setting.
    expect((await call("/kitchen/people/details-status", sam)).status).toBe(403);
    expect((await call("/kitchen/people/details-required", sam, "PUT", { required: true })).status).toBe(403);
    expect((await call("/kitchen/people/details-required", owner, "PUT", { required: "yes" })).status).toBe(400);
    expect(await json(await call("/kitchen/people/details-required", owner, "PUT", { required: true }))).toEqual({ required: true });
    expect((await mine()).required).toBe(true);
    await call("/kitchen/people/details-required", owner, "PUT", { required: false });
    expect((await mine()).required).toBe(false);
  });

  it("slow a login that saves too often", async () => {
    let last = 200;
    for (let i = 0; i < 12; i++) last = (await save({ address: { street: `Rue ${i}`, postalCode: "1000", city: "Brussels" } })).status;
    expect(last).toBe(429);
  });
});
