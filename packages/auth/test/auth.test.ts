import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SHARED_TABLES, withCompany, type Db } from "@foodcost/db";
import { TARGETS } from "@foodcost/db/testing";
import {
  addDevice,
  can,
  TASK_LEVELS,
  taskLevel,
  createAuth,
  listSecurityEvents,
  LOCKOUT,
  lockedFor,
  recordFailure,
  ROLE_NAMES,
  statements,
  migrateAuth,
  revokeDevice,
  verifyDeviceToken,
  type Auth,
  type AuthConfig,
  type Invitation,
} from "../src/index.ts";

const SECRET = "test-secret-that-is-at-least-32-characters-long";
const PASSWORD = "correct horse battery staple";

/** RFC 6238 TOTP, enough to finish the two-factor set-up in a test. */
function totp(uri: string, now = Date.now()): string {
  const secret = new URL(uri).searchParams.get("secret")!;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of secret.replace(/=+$/, "").toUpperCase()) bits += alphabet.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 1000 / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1]! & 0xf;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}

function cookieFrom(headers: Headers): Headers {
  const cookie = headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

describe("roles", () => {
  it("gives kitchen help exactly what a cook has, for every permission there is", () => {
    expect(ROLE_NAMES).toContain("kitchen_help");
    for (const [resource, actions] of Object.entries(statements))
      for (const action of actions)
        expect(can("kitchen_help", resource as never, action as never), `${resource} ${action}`).toBe(
          can("cook", resource as never, action as never),
        );
    expect(can("kitchen_help", "recipe", "write")).toBe(true);
    expect(can("kitchen_help", "price", "read")).toBe(false);
    expect(can("kitchen_help", "cost", "read")).toBe(false);
  });

  it("gives a chef what a cook has plus planning, the people list and cookbooks, and puts the roles in order for tasks", () => {
    // The extras (ADR 0027): `roster write` plans nobody until an owner lists positions for the chef. `recipe organize` (cookbooks) is for chefs, not cooks.
    const extra = ["staff.read", "roster.read", "roster.write", "recipe.organize"];
    for (const [resource, actions] of Object.entries(statements))
      for (const action of actions)
        expect(can("chef", resource as never, action as never), `${resource} ${action}`).toBe(
          extra.includes(`${resource}.${action}`) || can("cook", resource as never, action as never),
        );
    expect(["kitchen_help", "cook", "chef", "manager", "admin", "owner", "viewer", "nonsense"].map(taskLevel)).toEqual([
      "staff",
      "cook",
      "chef",
      "manager",
      "owner",
      "owner",
      "owner",
      "staff",
    ]);
    // The levels a person can have, lowest first, and every role has one.
    expect(TASK_LEVELS).toEqual(["staff", "cook", "chef", "manager", "owner"]);
    for (const r of ROLE_NAMES) expect(TASK_LEVELS).toContain(taskLevel(r));
  });

  it("never lets a cook see prices or costs", () => {
    expect(can("cook", "recipe", "write")).toBe(true);
    expect(can("cook", "stock", "count")).toBe(true);
    expect(can("cook", "price", "read")).toBe(false);
    expect(can("cook", "cost", "read")).toBe(false);
    expect(can("cook", "recipe", "delete")).toBe(false);
  });
  it("lets a viewer read but not change", () => {
    expect(can("viewer", "cost", "read")).toBe(true);
    expect(can("viewer", "recipe", "write")).toBe(false);
  });
  it("keeps people, devices and settings with admins and owners", () => {
    for (const r of ["owner", "admin"]) expect(can(r, "device", "write")).toBe(true);
    for (const r of ["manager", "cook", "viewer"]) expect(can(r, "settings", "write")).toBe(false);
  });
  it("keeps HR data with owners and admins", () => {
    for (const r of ["owner", "admin"]) expect(can(r, "hr", "read")).toBe(true);
    for (const r of ["manager", "cook", "viewer"]) expect(can(r, "hr", "read")).toBe(false);
  });
  it("gives an unknown role nothing", () => {
    expect(can("superchef", "recipe", "read")).toBe(false);
    expect(can("__proto__", "recipe", "read")).toBe(false);
  });
});

for (const target of TARGETS) {
  describe(`sign-in on ${target.name}`, () => {
    let db: Db;
    let admin: Db;
    let close: () => Promise<void>;
    let auth: Auth;
    let ownerHeaders: Headers;
    let companyId: string;
    let cookHeaders: Headers;
    const sent: Invitation[] = [];
    const config = (d: Db): AuthConfig => ({
      db: d,
      secret: SECRET,
      baseURL: "http://localhost:3000",
      sendInvitation: async (i) => {
        sent.push(i);
      },
    });

    beforeAll(async () => {
      ({ db, admin, close } = await target.open((a) => migrateAuth(config(a))));
      auth = createAuth(config(db));
    }, 30_000);
    afterAll(async () => close?.());

    it("lets the first person sign up and refuses strangers after that", async () => {
      const first = await auth.api.signUpEmail({
        body: { email: "john@example.com", password: PASSWORD, name: "John" },
        returnHeaders: true,
      });
      ownerHeaders = cookieFrom(first.headers);
      await expect(auth.api.signUpEmail({ body: { email: "stranger@example.com", password: PASSWORD, name: "Stranger" } })).rejects.toThrow(
        /invite/i,
      );
    });

    it("creates a company with its first site, owned by its creator", async () => {
      const company = await auth.api.createOrganization({
        headers: ownerHeaders,
        body: { name: "Brasserie", slug: "brasserie", country: "BE", currency: "EUR" },
      });
      companyId = company!.id;
      const row = await admin.kysely.selectFrom("companies").selectAll().where("id", "=", companyId).executeTakeFirstOrThrow();
      expect(row).toMatchObject({ country: "BE", currency: "EUR", prices_include_tax: 1 });
      const sites = await withCompany(db, companyId, (s) => s.selectFrom("sites").select("name").execute());
      expect(sites).toEqual([{ name: "Main" }]);
      const members = await auth.api.listMembers({ headers: ownerHeaders, query: { organizationId: companyId } });
      expect(members.members.map((m) => m.role)).toEqual(["owner"]);
    });

    it("refuses short passwords", async () => {
      await auth.api.createInvitation({
        headers: ownerHeaders,
        body: { email: "short@example.com", role: "viewer", organizationId: companyId },
      });
      const id = sent.at(-1)!.url.split("/").at(-1)!;
      await expect(
        auth.api.signUpEmail({
          headers: new Headers({ "x-invitation-id": id }),
          body: { email: "short@example.com", password: "short", name: "X" },
        }),
      ).rejects.toThrow(/password/i);
    });

    it("lets an invited person sign up and join with the invited role", async () => {
      await auth.api.createInvitation({
        headers: ownerHeaders,
        body: { email: "chef@example.com", role: "cook", organizationId: companyId },
      });
      expect(sent.at(-1)).toMatchObject({ email: "chef@example.com", companyName: "Brasserie", role: "cook" });
      const invitationId = sent.at(-1)!.url.split("/").at(-1)!;

      // Knowing the address isn't enough: the sign-up must show the invitation's id.
      await expect(auth.api.signUpEmail({ body: { email: "chef@example.com", password: PASSWORD, name: "Chef" } })).rejects.toThrow(
        /invite/i,
      );
      await expect(
        auth.api.signUpEmail({
          headers: new Headers({ "x-invitation-id": crypto.randomUUID() }),
          body: { email: "chef@example.com", password: PASSWORD, name: "Chef" },
        }),
      ).rejects.toThrow(/invite/i);
      const chef = await auth.api.signUpEmail({
        headers: new Headers({ "x-invitation-id": invitationId }),
        body: { email: "chef@example.com", password: PASSWORD, name: "Chef" },
        returnHeaders: true,
      });
      cookHeaders = cookieFrom(chef.headers);
      await auth.api.acceptInvitation({ headers: cookHeaders, body: { invitationId } });
      const members = await auth.api.listMembers({ headers: ownerHeaders, query: { organizationId: companyId } });
      expect(members.members.map((m) => m.role).sort()).toEqual(["cook", "owner"]);
    });

    it("lets only an owner make another business: a cook, a manager and an admin are refused", async () => {
      const mine = { name: "Side hustle", slug: "side-hustle", country: "BE", currency: "EUR" };
      await expect(auth.api.createOrganization({ headers: cookHeaders, body: mine })).rejects.toThrow(/not allowed/i);
      for (const role of ["manager", "admin"] as const) {
        await auth.api.createInvitation({ headers: ownerHeaders, body: { email: `${role}@example.com`, role, organizationId: companyId } });
        const id = sent.at(-1)!.url.split("/").at(-1)!;
        const up = await auth.api.signUpEmail({
          headers: new Headers({ "x-invitation-id": id }),
          body: { email: `${role}@example.com`, password: PASSWORD, name: role },
          returnHeaders: true,
        });
        const headers = cookieFrom(up.headers);
        await auth.api.acceptInvitation({ headers, body: { invitationId: id } });
        await expect(auth.api.createOrganization({ headers, body: { ...mine, slug: `${role}-side` } })).rejects.toThrow(/not allowed/i);
      }
      // An owner may, and it is written to the security log with the new business.
      const second = await auth.api.createOrganization({
        headers: ownerHeaders,
        body: { name: "Second place", slug: "second-place", country: "BE", currency: "EUR" },
      });
      const logged = await admin.kysely.selectFrom("security_events").selectAll().where("kind", "=", "company.created").execute();
      expect(logged.map((e) => e.company_id)).toContain(second!.id);
      // Someone with no business at all (nothing accepted yet) may not: businesses exist here, so they wait for their invitation.
      await auth.api.createInvitation({
        headers: ownerHeaders,
        body: { email: "nobody@example.com", role: "cook", organizationId: companyId },
      });
      const nobody = await auth.api.signUpEmail({
        headers: new Headers({ "x-invitation-id": sent.at(-1)!.url.split("/").at(-1)! }),
        body: { email: "nobody@example.com", password: PASSWORD, name: "Nobody" },
        returnHeaders: true,
      });
      await expect(
        auth.api.createOrganization({
          headers: cookieFrom(nobody.headers),
          body: { name: "Their own", slug: "their-own", country: "BE", currency: "EUR" },
        }),
      ).rejects.toThrow(/not allowed/i);
    });

    it("logs role changes in the company's security log", async () => {
      const members = await auth.api.listMembers({ headers: ownerHeaders, query: { organizationId: companyId } });
      const chef = members.members.find((m) => m.role === "cook")!;
      await auth.api.updateMemberRole({ headers: ownerHeaders, body: { memberId: chef.id, role: "manager", organizationId: companyId } });
      const events = await listSecurityEvents(db, companyId);
      expect(events[0]).toMatchObject({ kind: "member.role_changed", detail: { memberId: chef.id, role: "manager" } });
    });

    it("asks for a code at sign-in once two-factor is on", async () => {
      const enabled = await auth.api.enableTwoFactor({ headers: ownerHeaders, body: { password: PASSWORD } });
      if (enabled.method !== "totp") throw new Error("expected an authenticator-app set-up");
      expect(enabled.backupCodes.length).toBeGreaterThanOrEqual(8);
      await auth.api.verifyTOTP({ headers: ownerHeaders, body: { code: totp(enabled.totpURI) } });
      const signIn = await auth.api.signInEmail({ body: { email: "john@example.com", password: PASSWORD } });
      expect(signIn).toMatchObject({ twoFactorRedirect: true });
    });

    it("slows down repeated wrong passwords", async () => {
      const attempt = () =>
        auth.handler(
          new Request("http://localhost:3000/api/auth/sign-in/email", {
            method: "POST",
            headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.9", origin: "http://localhost:3000" },
            body: JSON.stringify({ email: "john@example.com", password: "wrong password here" }),
          }),
        );
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) statuses.push((await attempt()).status);
      expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
      expect(statuses.at(-1)).toBe(429);
    });

    const signIn = (address: string, password: string) =>
      auth.handler(
        new Request("http://localhost:3000/api/auth/sign-in/email", {
          method: "POST",
          headers: { "content-type": "application/json", "x-foodcost-client-ip": address, origin: "http://localhost:3000" },
          body: JSON.stringify({ email: "Chef@example.com", password }),
        }),
      );
    const forget = () => admin.kysely.deleteFrom("sign_in_failures").execute();

    it("locks out the address that keeps guessing, not the account's owner somewhere else", async () => {
      await forget();
      // The per-address limit (5 a minute) would step in first, so count these straight into the lock-out.
      for (let i = 0; i < LOCKOUT.failures - 1; i++) expect(await recordFailure(db, "chef@example.com", "203.0.113.7")).toBe(false);
      expect((await signIn("203.0.113.7", "wrong password here")).status).toBe(401);

      // The guessing address is locked, even with the right password.
      const locked = await signIn("203.0.113.7", PASSWORD);
      expect(locked.status).toBe(429);
      expect((await locked.json()).message).toMatch(/Too many wrong passwords for this account. Try again in 15 minutes/);
      // The owner, at another address, signs in as usual.
      expect((await signIn("198.51.100.20", PASSWORD)).status).toBe(200);
      // Signing in elsewhere does not lift the guesser's lock.
      expect((await signIn("203.0.113.7", PASSWORD)).status).toBe(429);

      const events = await listSecurityEvents(db, companyId);
      const kinds = events.filter((e) => e.email === "chef@example.com").map((e) => e.kind);
      expect(kinds).toContain("account.locked");
      expect(kinds).toContain("sign_in.refused_locked");
      expect(events.find((e) => e.kind === "account.locked")?.ip).toBe("203.0.113.7");
      // Never a password in the log.
      expect(JSON.stringify(events)).not.toContain("wrong password");

      // The lock runs out on its own, and a right password forgets that address's wrong ones.
      await admin.kysely
        .updateTable("sign_in_failures")
        .set({ locked_until: Date.now() - 1 })
        .execute();
      expect((await signIn("203.0.113.7", PASSWORD)).status).toBe(200);
      expect(
        await admin.kysely
          .selectFrom("sign_in_failures")
          .selectAll()
          .where("email", "=", "chef@example.com")
          .where("ip", "=", "203.0.113.7")
          .executeTakeFirst(),
      ).toBeUndefined();
    }, 60_000);

    it("locks the account for everyone when the guessing is spread over many addresses", async () => {
      await forget();
      // A different address for every try: no single address reaches its own limit.
      for (let i = 0; i < LOCKOUT.anyAddress - 1; i++) expect(await recordFailure(db, "chef@example.com", `198.51.100.${i}`)).toBe(false);
      expect(await lockedFor(db, "chef@example.com", "192.0.2.1")).toBe(0);
      expect((await signIn("198.51.100.200", "wrong password here")).status).toBe(401);
      expect((await signIn("192.0.2.1", PASSWORD)).status).toBe(429);
      expect(await lockedFor(db, "chef@example.com", "192.0.2.1")).toBe(15);
      await forget();
    }, 60_000);

    it("counts an unknown address as one place", async () => {
      await forget();
      for (let i = 0; i < LOCKOUT.failures; i++) await recordFailure(db, "chef@example.com", null);
      expect(await lockedFor(db, "chef@example.com", null)).toBe(15);
      expect(await lockedFor(db, "chef@example.com", "192.0.2.1")).toBe(0);
      await forget();
    });

    it("keeps one first account when two people set up a new server at once", async () => {
      const fresh = await target.open((a) => migrateAuth(config(a)));
      try {
        const freshAuth = createAuth(config(fresh.db));
        const results = await Promise.allSettled(
          ["a", "b", "c"].map((n) => freshAuth.api.signUpEmail({ body: { email: `${n}@example.com`, password: PASSWORD, name: n } })),
        );
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        for (const r of results) if (r.status === "rejected") expect(String(r.reason)).toMatch(/invite/i);
        expect(
          await fresh.admin.kysely
            .selectFrom("users" as never)
            .select("id" as never)
            .execute(),
        ).toHaveLength(1);
      } finally {
        await fresh.close();
      }
    }, 30_000);

    it("signs devices in with a token that can be revoked", async () => {
      const site = await withCompany(db, companyId, (s) => s.selectFrom("sites").select("id").executeTakeFirstOrThrow());
      const { deviceId, token } = await addDevice(db, companyId, { siteId: site.id, kind: "kds", name: "Pass screen" });
      expect(token).toMatch(/^fcd_/);
      expect(await verifyDeviceToken(db, token)).toMatchObject({ companyId, deviceId, siteId: site.id, kind: "kds" });
      expect(await verifyDeviceToken(db, token + "x")).toBeNull();
      expect(await verifyDeviceToken(db, "not-a-token")).toBeNull();

      const stored = await admin.kysely.selectFrom("device_tokens").select("token_hash").execute();
      expect(stored.some((r) => r.token_hash.includes(token))).toBe(false);

      expect(await revokeDevice(db, companyId, deviceId)).toBe(true);
      expect(await verifyDeviceToken(db, token)).toBeNull();
    });

    it("refuses to put a device on another company's site", async () => {
      const other = { id: "other-company" };
      await admin.kysely
        .insertInto("companies")
        .values({
          id: other.id,
          name: "Other",
          slug: "other",
          country: "BE",
          currency: "EUR",
          prices_include_tax: 1,
          enterprise_number: null,
          employer_number: null,
          createdAt: new Date().toISOString(),
        } as never)
        .execute();
      const otherSite = "site-other";
      await withCompany(db, other.id, (s) =>
        s
          .insertInto("sites", {
            id: otherSite,
            name: "X",
            time_zone: "Europe/Brussels",
            establishment_number: null,
            has_registered_till: 0,
            business_day_starts_minute: 300,
            clock_rules: null,
            archived_at: null,
            created_at: 0,
          })
          .execute(),
      );
      await expect(addDevice(db, companyId, { siteId: otherSite, kind: "pos", name: "Till" })).rejects.toThrow(/site/);
    });

    it("lists every Better Auth table as shared (fitness function)", async () => {
      const tables = await admin.kysely.introspection.getTables();
      for (const t of tables) {
        if (t.name.startsWith("kysely_")) continue;
        const shared = (SHARED_TABLES as readonly string[]).includes(t.name);
        if (!shared)
          expect(
            t.columns.map((c) => c.name),
            t.name,
          ).toContain("company_id");
      }
    });
  });
}

describe("rental staff", () => {
  it("hands items out and takes them back: reads rentals, never prices, changes nothing", () => {
    expect(ROLE_NAMES).toContain("rental_staff");
    for (const [r, a] of [
      ["rental", "read"],
      ["rental", "handover"],
    ] as const)
      expect(can("rental_staff", r, a), `${r} ${a}`).toBe(true);
    for (const [r, a] of [
      ["rental", "write"],
      ["rental", "price"],
      ["price", "read"],
      ["cost", "read"],
      ["recipe", "read"],
      ["stock", "read"],
      ["roster", "read"],
      ["settings", "write"],
    ] as const)
      expect(can("rental_staff", r, a), `${r} ${a}`).toBe(false);
    expect(taskLevel("rental_staff")).toBe("staff");
  });
  it("keeps the manager for permission segmentation: a manager runs rentals, prices included", () => {
    for (const a of ["read", "write", "handover", "price"] as const) expect(can("manager", "rental", a)).toBe(true);
  });
});

describe("front of house", () => {
  it("serves guests: menu, recipes, stock and orders to read, sent back, clock in; no prices, costs or counts", () => {
    expect(ROLE_NAMES).toContain("front_of_house");
    for (const [r, a] of [
      ["menu", "read"],
      ["recipe", "read"],
      ["stock", "read"],
      ["order", "read"],
      ["order", "sendback"],
      ["clock", "use"],
    ] as const)
      expect(can("front_of_house", r, a), `${r} ${a}`).toBe(true);
    for (const [r, a] of [
      ["price", "read"],
      ["cost", "read"],
      ["menu", "write"],
      ["stock", "count"],
      ["recipe", "write"],
      ["report", "read"],
      ["roster", "write"],
    ] as const)
      expect(can("front_of_house", r, a), `${r} ${a}`).toBe(false);
    expect(taskLevel("front_of_house")).toBe("staff");
  });
});
