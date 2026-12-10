import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { createApp } from "../src/app.ts";

const BASE = "http://localhost:3000";
let db: Db;
let app: ReturnType<typeof createApp>;
let dir: string;

beforeAll(async () => {
  const outside = mkdtempSync(join(tmpdir(), "fc-web-"));
  dir = join(outside, "dist");
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Foodcost</title>");
  writeFileSync(join(dir, "assets", "app-abc123.js"), "console.log(1)");
  writeFileSync(join(dir, "notes.txt"), "not served");
  writeFileSync(join(outside, "secret.html"), "outside the web folder");
  mkdirSync(join(outside, "inventory", "assets"), { recursive: true });
  writeFileSync(join(outside, "inventory", "index.html"), "<!doctype html><title>Inventory</title>");
  writeFileSync(join(outside, "inventory", "assets", "inv-1.js"), "console.log(2)");
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "x".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  app = createApp({ db, auth: createAuth(cfg), baseURL: BASE, webRoot: dir, inventoryRoot: join(outside, "inventory") });
});
afterAll(async () => {
  await db.close();
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

const req = (path: string) => app.request(`${BASE}${path}`);

describe("phone app files", () => {
  it("serves the page fresh and hashed assets for a year, with the same strict headers", async () => {
    const page = await req("/");
    expect(page.status).toBe(200);
    expect(page.headers.get("content-type")).toContain("text/html");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    const js = await req("/assets/app-abc123.js");
    expect(js.headers.get("content-type")).toContain("text/javascript");
    expect(js.headers.get("cache-control")).toContain("immutable");
  });

  it("serves nothing outside the folder or of an unknown type", async () => {
    for (const p of [
      "/../secret.html",
      "/%2e%2e/secret.html",
      "/assets/%2e%2e%2f%2e%2e/secret.html",
      "/notes.txt",
      "/missing.js",
      "/%E0%A4%A",
    ]) {
      const res = await req(p);
      expect(res.status, p).toBe(404);
      expect(await res.text()).not.toContain("outside the web folder");
    }
  });

  it("serves the inventory app under /inventory/", async () => {
    const bare = await req("/inventory");
    expect([bare.status, bare.headers.get("location")]).toEqual([301, "/inventory/"]);
    const page = await req("/inventory/");
    expect(await page.text()).toContain("Inventory");
    expect(page.headers.get("cache-control")).toBe("no-cache");
    expect((await req("/inventory/assets/inv-1.js")).headers.get("cache-control")).toContain("immutable");
    for (const p of ["/inventory/../secret.html", "/inventory/%2e%2e/secret.html", "/inventory/%2e%2e/dist/notes.txt"]) {
      const res = await req(p);
      expect(res.status, p).toBe(404);
      expect(await res.text()).not.toContain("outside the web folder");
    }
  });

  it("still answers the API as before", async () => {
    expect((await req("/api/health")).status).toBe(200);
    expect((await req("/api/nope")).status).toBe(404);
  });
});
