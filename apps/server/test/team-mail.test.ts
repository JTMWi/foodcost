import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type Auth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
const PASSWORD = "correct horse battery staple";
let db: Db;
let owner: string;
let app: ReturnType<typeof createApp>;
let plain: ReturnType<typeof createApp>;
const sent: { to: string; subject: string; text: string }[] = [];
let failWith: string | null = null;
const mailer = {
  async send(mail: { to: string; subject: string; text: string }) {
    if (failWith) throw new Error(failWith);
    sent.push(mail);
  },
  last: () => (failWith ? { at: 1, ok: false, reason: "The mail host refused the sign-in." } : null),
};

const cookies = (h: Headers) =>
  h
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
const call = (a: typeof app, path: string, method = "GET", body?: unknown) =>
  a.request(`${BASE}/api${path}`, {
    method,
    headers: { cookie: owner, origin: BASE, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
const teamOf = async (a: typeof app) =>
  (await (await call(a, "/kitchen/team")).json()) as {
    mailOn: boolean;
    invitations: { id: string; email: string; mail: { status: string } }[];
  };

let auth: Auth;
beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "z".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  auth = createAuth(cfg);
  app = createApp({ db, auth, baseURL: BASE, mailer });
  plain = createApp({ db, auth, baseURL: BASE });
  const o = await auth.api.signUpEmail({
    body: { email: "owner@example.com", password: PASSWORD, name: "Olga Owner" },
    returnHeaders: true,
  });
  owner = cookies(o.headers);
  const company = await auth.api.createOrganization({
    headers: new Headers({ cookie: owner }),
    body: { name: "Bistro", slug: "bistro", country: "BE", currency: "EUR" },
  });
  await auth.api
    .setActiveOrganization({ headers: new Headers({ cookie: owner }), body: { organizationId: company!.id } })
    .catch(() => undefined);
}, 30_000);
afterAll(async () => {
  await db.close();
});

describe("the mail of an invitation", () => {
  it("says the mail went out, in the chosen language, and keeps saying so in the list", async () => {
    const res = await call(app, "/kitchen/team/invitations", "POST", { email: "sam@example.com", role: "cook", language: "nl" });
    expect(res.status).toBe(201);
    const inv = await res.json();
    expect(inv.mail).toMatchObject({ status: "sent", language: "nl", reason: null });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.to).toBe("sam@example.com");
    expect(sent[0]!.subject).toContain("heeft je uitgenodigd");
    expect(sent[0]!.text).toContain(inv.link);
    const team = await teamOf(app);
    expect(team.mailOn).toBe(true);
    expect(team.invitations.find((i) => i.id === inv.id)!.mail.status).toBe("sent");
  });

  it("writes French with tu, and the inviter's language when none is asked for", async () => {
    await call(app, "/kitchen/team/invitations", "POST", { email: "lou@example.com", role: "cook", language: "fr" });
    expect(sent.at(-1)!.text).toContain("t'invite à rejoindre");
    await call(app, "/kitchen/team/invitations", "POST", { email: "kim@example.com", role: "cook" });
    expect(sent.at(-1)!.text).toContain("invited you to join");
  });

  it("notes a failure with its reason, keeps the invitation and its link, and can send again", async () => {
    failWith = "535 bad login";
    const res = await call(app, "/kitchen/team/invitations", "POST", { email: "bo@example.com", role: "cook" });
    expect(res.status).toBe(201);
    const inv = await res.json();
    expect(inv.link).toContain("#join/");
    expect(inv.mail).toMatchObject({ status: "failed", reason: "The mail host refused the sign-in." });
    expect((await teamOf(app)).invitations.find((i) => i.id === inv.id)!.mail.status).toBe("failed");
    failWith = null;
    const again = await call(app, `/kitchen/team/invitations/${inv.id}/resend`, "POST", { language: "fr" });
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ status: "sent", language: "fr" });
    expect((await teamOf(app)).invitations.find((i) => i.id === inv.id)!.mail.status).toBe("sent");
  });

  it("says plainly when the server has no mail host", async () => {
    const res = await call(plain, "/kitchen/team/invitations", "POST", { email: "no@example.com", role: "cook" });
    expect(res.status).toBe(201);
    expect((await res.json()).mail.status).toBe("off");
    const team = await teamOf(plain);
    expect(team.mailOn).toBe(false);
    expect(team.invitations.find((i) => i.email === "no@example.com")!.mail.status).toBe("off");
    const resend = await call(plain, `/kitchen/team/invitations/${team.invitations[0]!.id}/resend`, "POST", {});
    expect(resend.status).toBe(400);
  });
});
