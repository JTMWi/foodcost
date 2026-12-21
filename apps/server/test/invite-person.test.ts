import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { personForLogin } from "@foodcost/staff";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let auth: Auth;
let app: ReturnType<typeof createApp>;
let owner: string;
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
const setRole = async (memberId: string, role: string) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the sign-in library's table is not in our schema types
  await (db.kysely as any).updateTable("memberships").set({ role }).where("id", "=", memberId).execute();
};
const json = async <T>(res: Response) => (await res.json()) as T;
type Invited = { id: string; link: string; person: { id: string; name: string } | null; error?: string };
type Person = { id: string; name: string; email: string | null; userId: string | null; phone: string | null };

async function join(link: string, email: string, name: string): Promise<string> {
  const id = link.split("/").at(-1)!;
  const res = await call("/auth/sign-up/email", "", "POST", { email, password: PASSWORD, name }, { "x-invitation-id": id });
  expect(res.status).toBe(200);
  const cookie = cookies(res.headers);
  expect((await call("/auth/organization/accept-invitation", cookie, "POST", { invitationId: id })).status).toBe(200);
  expect((await call("/auth/organization/set-active", cookie, "POST", { organizationId: companyId })).status).toBe(200);
  return cookie;
}
const people = async () => (await json<{ people: Person[] }>(await call("/kitchen/people", owner))).people;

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
  await call("/auth/organization/set-active", owner, "POST", { organizationId: companyId });
}, 30_000);
const shiftsOn = () => call("/kitchen/apps", owner, "PUT", { shifts: true });
afterAll(async () => {
  await db.close();
});

describe("an invitation that makes the person (ADR 0043)", () => {
  it("makes no person while shift planning is off, and the invitation works as before", async () => {
    const made = await json<Invited>(
      await call("/kitchen/team/invitations", owner, "POST", { email: "off@example.com", role: "cook", name: "Off Person" }),
    );
    expect(made.person).toBeNull();
    await call("/kitchen/team/invitations/" + made.id, owner, "DELETE");
    expect((await shiftsOn()).status).toBe(200);
  });

  it("makes the person with the invitation and joins the login to them when they accept", async () => {
    const res = await call("/kitchen/team/invitations", owner, "POST", {
      email: "Sam@Example.com",
      role: "cook",
      name: "Sam Peeters",
      phone: "0470 12 34 56",
    });
    expect(res.status).toBe(201);
    const made = await json<Invited>(res);
    expect(made.person?.name).toBe("Sam Peeters");

    // The person exists now, with no login, and the invitation list names them.
    const before = (await people()).find((p) => p.id === made.person!.id)!;
    expect(before).toMatchObject({ name: "Sam Peeters", email: "sam@example.com", userId: null });
    const team = await json<{ invitations: { id: string; person: { name: string } | null }[] }>(await call("/kitchen/team", owner));
    expect(team.invitations.find((i) => i.id === made.id)?.person?.name).toBe("Sam Peeters");

    // The invitation is accepted under another display name; the first app open joins the login to the invited person.
    const cookie = await join(made.link, "sam@example.com", "Sam");
    expect((await call("/me", cookie)).status).toBe(200);
    const after = (await people()).find((p) => p.id === made.person!.id)!;
    expect(after.userId).not.toBeNull();
    expect((await people()).filter((p) => p.name === "Sam Peeters")).toHaveLength(1);
  });

  it("uses the email address alone for the name when none is typed, and sets the inviter's own record as the main manager", async () => {
    const me = await json<{ user: { id: string } }>(await call("/me", owner));
    const own = await json<Person>(await call("/kitchen/people", owner, "POST", { name: "Olga Owner", userId: me.user.id }));
    const made = await json<Invited>(await call("/kitchen/team/invitations", owner, "POST", { email: "kim@example.com", role: "cook" }));
    expect(made.person?.name).toBe("kim");
    const managers = await json<{ managers: Record<string, { managerId: string; main: boolean }[]> }>(
      await call("/kitchen/people/managers", owner),
    );
    expect(managers.managers[made.person!.id]).toEqual([expect.objectContaining({ managerId: own.id, main: true })]);
  });

  it("invites an existing person, and refuses a different address, a second person of the same name and someone who already signs in", async () => {
    const louRes = await call("/kitchen/people", owner, "POST", { name: "Lou Janssens", email: "lou@example.com" });
    const lou = await json<Person>(louRes);
    const made = await json<Invited>(
      await call("/kitchen/team/invitations", owner, "POST", { email: "lou@example.com", role: "cook", staffId: lou.id }),
    );
    expect(made.person).toMatchObject({ id: lou.id, name: "Lou Janssens" });
    expect((await people()).filter((p) => p.name === "Lou Janssens")).toHaveLength(1);

    const ann = await json<Person>(await call("/kitchen/people", owner, "POST", { name: "Ann Maes", email: "ann@work.example" }));
    const other = await call("/kitchen/team/invitations", owner, "POST", { email: "ann@home.example", role: "cook", staffId: ann.id });
    expect(other.status).toBe(400);
    expect((await json<{ error: string }>(other)).error).toContain("ann@work.example");

    const twin = await call("/kitchen/team/invitations", owner, "POST", { email: "ann2@example.com", role: "cook", name: "ann maes" });
    expect(twin.status).toBe(400);
    expect((await json<{ error: string; field: string }>(twin)).field).toBe("name");
    const forced = await call("/kitchen/team/invitations", owner, "POST", {
      email: "ann2@example.com",
      role: "cook",
      name: "ann maes",
      newPerson: true,
    });
    expect(forced.status).toBe(201);

    const signedIn = await call("/kitchen/team/invitations", owner, "POST", { email: "owner@example.com", role: "cook" });
    expect(signedIn.status).toBe(409);
  });

  it("takes the invitation back when the person cannot be made, so nothing is left half done", async () => {
    const res = await call("/kitchen/team/invitations", owner, "POST", {
      email: "ghost@example.com",
      role: "cook",
      staffId: crypto.randomUUID(),
    });
    expect(res.status).toBe(400);
    const team = await json<{ invitations: { email: string }[] }>(await call("/kitchen/team", owner));
    expect(team.invitations.some((i) => i.email === "ghost@example.com")).toBe(false);
  });

  it("lets a manager invite without settings or HR access, and keeps a plain cook out", async () => {
    const m = await json<Invited>(await call("/kitchen/team/invitations", owner, "POST", { email: "mia@example.com", role: "manager" }));
    const manager = await join(m.link, "mia@example.com", "Mia Manager");
    const c = await json<Invited>(await call("/kitchen/team/invitations", owner, "POST", { email: "cleo@example.com", role: "cook" }));
    const cook = await join(c.link, "cleo@example.com", "Cleo Cook");

    // A cook may not. A manager may, and sees the people and roles the form offers, but not the Team list or HR data.
    expect((await call("/kitchen/team/invitations", cook, "POST", { email: "x@example.com", role: "cook" })).status).toBe(403);
    expect((await call("/kitchen/team/invite-options", cook)).status).toBe(403);
    expect((await call("/kitchen/team", manager)).status).toBe(403);
    const options = await json<{ roles: { key: string; canGive: boolean }[]; people: { name: string }[] }>(
      await call("/kitchen/team/invite-options", manager),
    );
    expect(options.roles.find((r) => r.key === "owner")?.canGive).toBe(false);
    expect(options.people.map((p) => p.name)).toContain("Ann Maes");

    const res = await call("/kitchen/team/invitations", manager, "POST", { email: "pat@example.com", role: "cook", name: "Pat Claes" });
    expect(res.status).toBe(201);
    const made = await json<Invited>(res);
    const pat = (await people()).find((p) => p.id === made.person!.id)!;
    expect(pat.name).toBe("Pat Claes");
    // A manager can't give a role above their own.
    expect((await call("/kitchen/team/invitations", manager, "POST", { email: "boss@example.com", role: "owner" })).status).toBe(403);
  });

  it("a business's own role with the switch is not enough on its own yet", async () => {
    const role = await json<{ key: string }>(
      await call("/kitchen/roles", owner, "POST", {
        name: "Floor lead",
        switches: ["people.invite", "staff.read", "backoffice.enter"],
        taskLevel: "staff",
      }),
    );
    const made = await json<Invited>(
      await call("/kitchen/team/invitations", owner, "POST", { email: "rik@example.com", roles: [role.key] }),
    );
    const cookie = await join(made.link, "rik@example.com", "Rik");
    const res = await call("/kitchen/team/invitations", cookie, "POST", { email: "y@example.com", roles: [role.key], name: "Yara" });
    // Known limit (ADR 0043): the sign-in library refuses a role it does not know, so such a person is still turned away.
    expect(res.status).toBe(403);
    void setRole;
  });
});

describe("adding a member who has no person (ADR 0043, phase 4)", () => {
  type Team = { shiftsOn: boolean; members: { id: string; name: string; email: string; person: { id: string; name: string } | null }[] };
  const team = async () => {
    const r = await call("/kitchen/team", owner);
    const j = await r.json();
    expect(r.status).toBe(200);
    return j as Team;
  };

  it("makes a person for a login that joined while shift planning was off, once", async () => {
    await call("/kitchen/apps", owner, "PUT", { shifts: false });
    const made = await json<Invited>(await call("/kitchen/team/invitations", owner, "POST", { email: "lena@example.com", role: "cook" }));
    expect(made.person).toBeNull();
    await join(made.link, "lena@example.com", "Lena Vos");
    await shiftsOn();

    const before = await team();
    expect(before.shiftsOn).toBe(true);
    const lena = before.members.find((m) => m.email === "lena@example.com")!;
    expect(lena.person).toBeNull();

    const added = await call(`/kitchen/team/members/${lena.id}/person`, owner, "POST");
    expect(added.status).toBe(201);
    const person = await json<{ id: string; name: string; created: boolean }>(added);
    expect(person).toMatchObject({ name: "Lena Vos", created: true });
    expect((await team()).members.find((m) => m.id === lena.id)!.person?.id).toBe(person.id);
    expect((await people()).find((p) => p.id === person.id)?.email).toBe("lena@example.com");

    // A second tap changes nothing.
    expect((await call(`/kitchen/team/members/${lena.id}/person`, owner, "POST")).status).toBe(400);
  });

  it("is refused while shift planning is off", async () => {
    const m = (await team()).members.find((x) => x.email === "owner@example.com")!;
    await call("/kitchen/apps", owner, "PUT", { shifts: false });
    const res = await call(`/kitchen/team/members/${m.id}/person`, owner, "POST");
    await shiftsOn();
    expect(res.status).toBe(400);
  });

  it("joins a person typed in by hand with the same email address instead of making a second one", async () => {
    const hand = await json<{ id: string }>(
      await call("/kitchen/people", owner, "POST", { name: "Joanna Peeters", email: "jo@example.com" }),
    );
    const ctx = { userId: "test", source: "app" as const, batchId: crypto.randomUUID() };
    const out = await withCompany(db, companyId, (s) =>
      personForLogin(s, ctx, { userId: "login-jo", name: "Jo", email: "Jo@Example.com" }, { today: "2026-12-20" }),
    );
    expect(out).toMatchObject({ id: hand.id, created: false });
    expect((await people()).filter((p) => p.email === "jo@example.com")).toHaveLength(1);
  });
});
