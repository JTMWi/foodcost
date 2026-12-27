import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { asker, requestOf, type FloorApi } from "../src/index.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("asking a described route", () => {
  it("fills in the parts of the path and puts the query behind it", () => {
    expect(requestOf("GET /floor")).toEqual({ method: "GET", path: "/floor" });
    expect(requestOf("PATCH /floor/tables/:id", { params: { id: "t 1/2" } })).toEqual({ method: "PATCH", path: "/floor/tables/t%201%2F2" });
    expect(requestOf("PUT /floor/zones/:id/tables", { params: { id: "z1" } }).path).toBe("/floor/zones/z1/tables");
    expect(requestOf("GET /floor", { query: { siteId: "a&b", room: "kitchen", gone: undefined, none: null } }).path).toBe(
      "/floor?siteId=a%26b&room=kitchen",
    );
  });

  it("refuses a path part that was not given, and a key that is no route", () => {
    expect(() => requestOf("DELETE /floor/walls/:id")).toThrow(/needs id/);
    expect(() => requestOf("DELETE /floor/walls/:id", { params: { id: "" } })).toThrow(/needs id/);
    expect(() => requestOf("/floor")).toThrow(/not a route/);
  });

  it("sends through the app's own way to reach the server, under its prefix", async () => {
    const sent: unknown[] = [];
    const floor = asker<FloorApi>(async (method, path, body) => {
      sent.push([method, path, body]);
      return { id: "new" };
    }, "/kitchen");
    const made = await floor("POST /floor/zones", { body: { siteId: "s1", name: "Terrace" } });
    await floor("DELETE /floor/zones/:id", { params: { id: "z1" } });
    await floor("GET /floor");
    expect(made.id).toBe("new");
    expect(sent).toEqual([
      ["POST", "/kitchen/floor/zones", { siteId: "s1", name: "Terrace" }],
      ["DELETE", "/kitchen/floor/zones/z1", undefined],
      ["GET", "/kitchen/floor", undefined],
    ]);
  });

  it("holds shapes only: it imports nothing but its own files and has no dependency, so every app may use it", () => {
    const files = readdirSync(join(root, "src")).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(2);
    for (const f of files) {
      const from = [...readFileSync(join(root, "src", f), "utf8").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]!);
      expect(
        from.filter((x) => !x.startsWith("./")),
        f,
      ).toEqual([]);
    }
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { dependencies?: object };
    expect(pkg.dependencies).toBeUndefined();
  });
});
