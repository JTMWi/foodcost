import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAuth, migrateAuth, type AuthConfig } from "@foodcost/auth";
import { connect, migrateToLatest, type Db } from "@foodcost/db";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { createApp } from "../src/app.ts";
import { packingFor } from "../src/static.ts";

const BASE = "http://localhost:3000";
/** A script the size that is worth packing: text that repeats, as code does. */
const BIG = "export const greet = (name) => `Good evening, ${name}`;\n".repeat(400);
let db: Db;
let app: ReturnType<typeof createApp>;
let dir: string;

beforeAll(async () => {
  const outside = mkdtempSync(join(tmpdir(), "fc-web-"));
  dir = join(outside, "dist");
  mkdirSync(join(dir, "assets"), { recursive: true });
  writeFileSync(join(dir, "index.html"), "<!doctype html><title>Foodcost</title>");
  writeFileSync(join(dir, "assets", "app-abc123.js"), "console.log(1)");
  writeFileSync(join(dir, "assets", "big-def456.js"), BIG);
  writeFileSync(join(dir, "assets", "font-1.woff2"), Buffer.alloc(4096, 7));
  writeFileSync(join(dir, "notes.txt"), "not served");
  writeFileSync(join(outside, "secret.html"), "outside the web folder");
  mkdirSync(join(outside, "inventory", "assets"), { recursive: true });
  writeFileSync(join(outside, "inventory", "index.html"), "<!doctype html><title>Stock</title>");
  writeFileSync(join(outside, "inventory", "assets", "inv-1.js"), "console.log(2)");
  mkdirSync(join(outside, "admin", "assets"), { recursive: true });
  writeFileSync(join(outside, "admin", "index.html"), "<!doctype html><title>Back office</title>");
  writeFileSync(join(outside, "admin", "assets", "bo-1.js"), "console.log(3)");
  db = connect({ kind: "sqlite", path: ":memory:" });
  await migrateToLatest(db);
  const cfg: AuthConfig = { db, secret: "x".repeat(40), baseURL: BASE };
  await migrateAuth(cfg);
  app = createApp({
    db,
    auth: createAuth(cfg),
    baseURL: BASE,
    webRoot: dir,
    inventoryRoot: join(outside, "inventory"),
    adminRoot: join(outside, "admin"),
  });
});
afterAll(async () => {
  await db.close();
  rmSync(join(dir, ".."), { recursive: true, force: true });
});

const req = (path: string) => app.request(`${BASE}${path}`);

describe("back office files", () => {
  it("serves the back office under /admin/, with the same strict headers, and sends /admin to /admin/", async () => {
    expect((await req("/admin")).status).toBe(301);
    const page = await req("/admin/");
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("Back office");
    expect(page.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect((await req("/admin/assets/bo-1.js")).headers.get("cache-control")).toContain("immutable");
  });

  it("answers the door only for a signed-in person who may enter", async () => {
    expect((await req("/api/kitchen/backoffice")).status).toBe(401);
  });
});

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

  it("packs large text files the way the browser asks, and leaves fonts and small files alone", async () => {
    const get = (path: string, accept?: string) => app.request(`${BASE}${path}`, { headers: accept ? { "accept-encoding": accept } : {} });
    const br = await get("/assets/big-def456.js", "gzip, deflate, br");
    expect(br.headers.get("content-encoding")).toBe("br");
    expect(br.headers.get("vary")).toBe("Accept-Encoding");
    expect(br.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    const packedBytes = Buffer.from(await br.arrayBuffer());
    expect(packedBytes.length).toBeLessThan(BIG.length / 10);
    expect(brotliDecompressSync(packedBytes).toString()).toBe(BIG);

    const gz = await get("/assets/big-def456.js", "gzip;q=0.8, br;q=0");
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    expect(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString()).toBe(BIG);

    // Nothing asked for, or nothing we speak: the file as it is.
    for (const accept of [undefined, "identity", "zstd", "gzip;q=0"]) {
      const plain = await get("/assets/big-def456.js", accept);
      expect(plain.headers.get("content-encoding"), String(accept)).toBeNull();
      expect(await plain.text()).toBe(BIG);
    }
    // Too small to gain anything, and already packed.
    expect((await get("/assets/app-abc123.js", "br")).headers.get("content-encoding")).toBeNull();
    const font = await get("/assets/font-1.woff2", "br, gzip");
    expect(font.headers.get("content-encoding")).toBeNull();
    expect(font.headers.get("vary")).toBeNull();
    // The API is never packed here.
    expect((await get("/api/health", "br, gzip")).headers.get("content-encoding")).toBeNull();
  });

  it("reads what the browser accepts", () => {
    expect(packingFor("br")).toBe("br");
    expect(packingFor("gzip, deflate")).toBe("gzip");
    expect(packingFor("GZIP ; q=0.5 , BR;q=1.0")).toBe("br");
    expect(packingFor("br;q=0.0, gzip")).toBe("gzip");
    expect(packingFor("deflate")).toBeNull();
    expect(packingFor("")).toBeNull();
    expect(packingFor(undefined)).toBeNull();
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
    expect(await page.text()).toContain("Stock");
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
