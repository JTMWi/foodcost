import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addDevice, createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, withCompany, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
let db: Db;
let app: ReturnType<typeof createApp>;
const logged: unknown[] = [];

beforeAll(async () => {
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "x".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  app = createApp({ db, auth: createAuth(cfg), baseURL: BASE, log: (m, d) => logged.push([m, d]) });
  app.get("/api/boom", () => {
    throw new Error("secret detail");
  });
});
afterAll(async () => db.close());

const req = (path: string, init: RequestInit = {}) => app.request(`${BASE}${path}`, init);
const json = (body: unknown, extra: Record<string, string> = {}) => ({
  method: "POST",
  headers: { "content-type": "application/json", origin: BASE, ...extra },
  body: JSON.stringify(body),
});

describe("security headers", () => {
  it("allows only the app's own code and refuses framing", async () => {
    const res = await req("/api/health");
    expect(res.status).toBe(200);
    const csp = res.headers.get("content-security-policy")!;
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    // Styles: the app's own files and the two fixed texts of React Aria by their hash (aria-styles.test.ts), nothing wider.
    expect(csp).toMatch(/style-src 'self'( 'sha256-[A-Za-z0-9+/]{43}=')*(;|$)/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).not.toContain("unsafe-inline");
    expect(csp).not.toContain("unsafe-eval");
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("sends HSTS only over https", async () => {
    expect((await req("/api/health")).headers.get("strict-transport-security")).toBeNull();
  });
});

describe("requests", () => {
  it("refuses writes from another site", async () => {
    const res = await req(
      "/api/auth/sign-in/email",
      json({ email: "a@b.c", password: "x".repeat(12) }, { origin: "https://evil.example" }),
    );
    expect(res.status).toBe(403);
    const form = await req("/api/auth/sign-in/email", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "cross-site" },
      body: "email=a",
    });
    expect(form.status).toBe(403);
  });

  it("refuses bodies over 1 MB", async () => {
    const res = await req("/api/auth/sign-in/email", json({ pad: "x".repeat(1_100_000) }));
    expect(res.status).toBe(413);
  });

  it("hides error details from the browser", async () => {
    const res = await req("/api/boom");
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("secret detail");
    expect(JSON.stringify(logged)).toContain("secret detail");
  });

  it("answers unknown paths with a plain 404", async () => {
    expect((await req("/api/nope")).status).toBe(404);
  });
});

describe("sign-in over HTTP", () => {
  it("asks for sign-in, then knows who you are", async () => {
    expect((await req("/api/me")).status).toBe(401);
    expect(await (await req("/api/setup")).json()).toEqual({
      needsFirstUser: true,
      productName: "Foodcost",
      startApp: "kitchen",
      version: { version: "0.0.0", build: null },
    });
    const signUp = await req(
      "/api/auth/sign-up/email",
      json({ email: "john@example.com", password: "correct horse battery staple", name: "John" }),
    );
    expect(signUp.status).toBe(200);
    const setCookie = signUp.headers.getSetCookie();
    const session = setCookie.find((c) => c.startsWith("foodcost.session_token"))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    const me = await req("/api/me", { headers: { cookie: setCookie.map((c) => c.split(";")[0]).join("; ") } });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({
      user: { email: "john@example.com", twoFactorEnabled: false },
      companies: [],
      // The first account of a new install makes the first business.
      mayCreateCompany: true,
      activeCompany: null,
    });
    expect(await (await req("/api/setup")).json()).toEqual({
      needsFirstUser: false,
      productName: "Foodcost",
      startApp: "kitchen",
      version: { version: "0.0.0", build: null },
    });
  });
});

describe("devices", () => {
  it("lets a paired device in and keeps everyone else out", async () => {
    await db.kysely
      .insertInto("companies")
      .values({
        id: "c1",
        name: "C1",
        slug: "c1",
        country: "BE",
        currency: "EUR",
        prices_include_tax: 1,
        enterprise_number: null,
        employer_number: null,
        createdAt: new Date().toISOString(),
      } as never)
      .execute();
    await withCompany(db, "c1", (s) =>
      s
        .insertInto("sites", {
          id: "s1",
          name: "Main",
          time_zone: "Europe/Brussels",
          establishment_number: null,
          has_registered_till: 0,
          business_day_starts_minute: 300,
          archived_at: null,
          created_at: 0,
        })
        .execute(),
    );
    const { token } = await addDevice(db, "c1", { siteId: "s1", kind: "kds", name: "Pass" });

    expect((await req("/api/device/whoami")).status).toBe(401);
    expect((await req("/api/device/whoami", { headers: { authorization: "Bearer fcd_wrong" } })).status).toBe(401);
    const ok = await req("/api/device/whoami", { headers: { authorization: `Bearer ${token}` } });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ siteId: "s1", kind: "kds", name: "Pass" });
  });
});

describe("sign-in throttling", () => {
  // The connection's address, as @hono/node-server hands it over.
  const from = (ip: string) => ({ incoming: { socket: { remoteAddress: ip } } });
  const signIn = (ip: string, extra: Record<string, string> = {}) =>
    app.request(`${BASE}/api/auth/sign-in/email`, json({ email: "nobody@example.com", password: "wrong-password-123" }, extra), from(ip));

  it("counts guesses per real address, whatever X-Forwarded-For says", async () => {
    const codes: number[] = [];
    for (let i = 0; i < 7; i++)
      codes.push((await signIn("203.0.113.7", { "x-forwarded-for": `198.51.100.${i}`, "x-foodcost-client-ip": `198.51.100.${i}` })).status);
    expect(codes.slice(0, 5).every((s) => s === 401)).toBe(true);
    expect(codes.slice(5)).toEqual([429, 429]);
    const throttled = await db.kysely.selectFrom("security_events").selectAll().where("kind", "=", "sign_in.throttled").execute();
    expect(throttled.map((e) => e.ip)).toEqual(["203.0.113.7", "203.0.113.7"]);
    // Someone else, on another address, can still sign in.
    expect((await signIn("203.0.113.8")).status).toBe(401);
  });
});

describe("client address", () => {
  it("believes X-Forwarded-For only from a listed proxy, read from the right", async () => {
    const { clientIp, parseTrustedProxies } = await import("../src/client-ip.ts");
    const proxies = parseTrustedProxies("172.18.0.0/16, ::1");
    const probe = new (await import("hono")).Hono();
    probe.get("/", (c) => c.text(String(clientIp(c, proxies))));
    const ask = async (peer: string, xff?: string) =>
      (
        await probe.request("/", { headers: xff ? { "x-forwarded-for": xff } : {} }, { incoming: { socket: { remoteAddress: peer } } })
      ).text();
    expect(await ask("203.0.113.9", "1.2.3.4")).toBe("203.0.113.9");
    expect(await ask("::ffff:172.18.0.2", "1.2.3.4, 198.51.100.5")).toBe("198.51.100.5");
    expect(await ask("172.18.0.2", "198.51.100.5, 172.18.0.3")).toBe("198.51.100.5");
    expect(await ask("172.18.0.2")).toBe("172.18.0.2");
    expect(() => parseTrustedProxies("nonsense")).toThrow(/TRUSTED_PROXIES/);
  });
});

describe("sign in with a provider", () => {
  it("names the providers the join page may offer, only where the server has their credentials", async () => {
    const withGoogle = connect({ kind: "sqlite", path: ":memory:" });
    await migrateToLatest(withGoogle);
    const cfg: AuthConfig = {
      db: withGoogle,
      secret: "x".repeat(40),
      baseURL: BASE,
      google: { clientId: "id.apps.googleusercontent.com", clientSecret: "secret" },
    };
    await migrateAuth(cfg);
    const both = createApp({ db: withGoogle, auth: createAuth(cfg), baseURL: BASE });
    expect(((await (await both.request(`${BASE}/api/setup`)).json()) as { signInWith?: string[] }).signInWith).toEqual(["google"]);
    expect(((await (await req("/api/setup")).json()) as { signInWith?: string[] }).signInWith).toBeUndefined();
    // The credentials themselves are never in the answer.
    expect(JSON.stringify(await (await both.request(`${BASE}/api/setup`)).json())).not.toContain("secret");
    await withGoogle.close();
  });
});
