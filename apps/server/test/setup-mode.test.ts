import { describe, expect, it, vi } from "vitest";
import { createSetupApp, needsSetup, newSetupCode, SETUP_TRIES, setupNeeds, type SetupAnswers, type SetupDeps } from "../src/setup-mode.ts";

/* Set-up mode: a server without an address or sign-in secret serves the wizard and nothing else. */
const CODE = "ABCD-2345";
function server(known: Record<string, string> = {}, over: Partial<SetupDeps> = {}) {
  const finished: SetupAnswers[] = [];
  const done = vi.fn();
  const app = createSetupApp({
    known,
    code: CODE,
    testDatabase: async (url) => (url.includes("super") ? "That account is a superuser." : null),
    finish: async (a) => {
      finished.push(a);
      return { sealKey: "seal-key-made-now" };
    },
    done,
    log: () => {},
    ...over,
  });
  const send = (body: unknown) =>
    app.request("/api/setup/server", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { app, send, finished, done };
}
const good = { code: CODE, baseURL: "https://bar.example.com/", database: "sqlite", startApp: "shifts", productName: "Corner Bar" };

describe("when a server needs setting up", () => {
  it("needs it without an address or without a sign-in secret, and not with both", () => {
    expect(needsSetup({})).toBe(true);
    expect(needsSetup({ BASE_URL: "http://x" })).toBe(true);
    expect(needsSetup({ BETTER_AUTH_SECRET: "s".repeat(40), BASE_URL: " " })).toBe(true);
    expect(needsSetup({ BASE_URL: "http://x", BETTER_AUTH_SECRET: "s".repeat(40) })).toBe(false);
  });

  it("asks only for what nobody has set", () => {
    expect(setupNeeds({})).toEqual({ address: true, database: true, product: true, name: true });
    expect(setupNeeds({ BASE_URL: "http://x", DATABASE_URL: "postgres://x", START_APP: "shifts", PRODUCT_NAME: "" })).toEqual({
      address: false,
      database: false,
      product: false,
      name: true,
    });
  });

  it("makes codes of eight clear characters, different each time", () => {
    const codes = new Set(Array.from({ length: 50 }, newSetupCode));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  });
});

describe("set-up mode", () => {
  it("tells the browser what to ask, reports healthy, and answers nothing else", async () => {
    const { app } = server({ START_APP: "shifts" });
    expect(await (await app.request("/api/setup")).json()).toEqual({
      needsFirstUser: false,
      productName: "Shifty",
      startApp: "shifts",
      serverSetup: { address: true, database: true, product: false, name: true },
    });
    expect((await app.request("/api/health")).status).toBe(200);
    for (const path of ["/api/me", "/api/kitchen/recipes", "/api/auth/sign-up/email", "/api/v1/people"]) {
      const res = await app.request(path, { method: path.includes("sign-up") ? "POST" : "GET" });
      expect(res.status, path).toBe(503);
    }
  });

  it("takes the answers with the right code, however it is typed, and hands the seal key back once", async () => {
    const { send, finished, done } = server();
    const res = await send({ ...good, code: " abcd 2345 " });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, sealKey: "seal-key-made-now", baseURL: "https://bar.example.com" });
    expect(finished).toEqual([{ baseURL: "https://bar.example.com", databaseUrl: "", startApp: "shifts", productName: "Corner Bar" }]);
    await vi.waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    // Done is done: a second set of answers is refused.
    expect((await send(good)).status).toBe(409);
    expect(finished).toHaveLength(1);
  });

  it("refuses a wrong code, and stops listening to codes after ten", async () => {
    const { send, finished } = server();
    for (let i = 0; i < SETUP_TRIES; i++) {
      const res = await send({ ...good, code: "WRNG-0000" });
      expect(res.status).toBe(403);
      expect(((await res.json()) as { field: string }).field).toBe("code");
    }
    // Even the right code is too late now: the server has to be restarted, which makes a new code.
    expect((await send(good)).status).toBe(429);
    expect((await send({ ...good, code: undefined })).status).toBe(429);
    expect(finished).toEqual([]);
  });

  it("says which answer is wrong and saves nothing", async () => {
    const { send, finished } = server();
    const field = async (body: unknown) => {
      const res = await send(body);
      expect(res.status).toBe(400);
      return ((await res.json()) as { field: string }).field;
    };
    expect(await field({ ...good, baseURL: "bar.example.com" })).toBe("baseURL");
    expect(await field({ ...good, startApp: "till" })).toBe("startApp");
    expect(await field({ ...good, productName: "x".repeat(41) })).toBe("productName");
    expect(await field({ ...good, database: "mysql" })).toBe("database");
    expect(await field({ ...good, database: "postgres", databaseUrl: "db.example.com" })).toBe("databaseUrl");
    // The address works but its account is a superuser: refused, because businesses would not be kept apart.
    expect(await field({ ...good, database: "postgres", databaseUrl: "postgres://super:pw@db:5432/app" })).toBe("databaseUrl");
    expect((await send("[]")).status).toBe(400);
    expect(finished).toEqual([]);
  });

  it("uses a PostgreSQL address that passes the test", async () => {
    const { send, finished } = server();
    expect((await send({ ...good, database: "postgres", databaseUrl: "postgres://app:pw@db:5432/app" })).status).toBe(200);
    expect(finished[0]!.databaseUrl).toBe("postgres://app:pw@db:5432/app");
  });

  it("leaves alone what the server's own .env already says", async () => {
    const known = {
      BASE_URL: "https://set.example.com",
      DATABASE_URL: "postgres://app:pw@db/app",
      START_APP: "kitchen",
      PRODUCT_NAME: "Set",
    };
    const { send, finished } = server(known);
    // Whatever the browser sends for those is not looked at.
    expect((await send({ code: CODE, baseURL: "nonsense", database: "mysql", startApp: "till", productName: "x".repeat(99) })).status).toBe(
      200,
    );
    expect(finished).toEqual([{ baseURL: "https://set.example.com", databaseUrl: "", startApp: "kitchen", productName: "" }]);
  });

  it("says so when the settings can't be saved, and can be tried again", async () => {
    let fail = true;
    const { send, done } = server(
      {},
      {
        finish: async () => {
          if (fail) throw new Error("read-only file system");
          return { sealKey: null };
        },
      },
    );
    const res = await send(good);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toMatch(/read-only file system/);
    expect(done).not.toHaveBeenCalled();
    fail = false;
    expect((await send(good)).status).toBe(200);
  });
});
