import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  fits,
  menuVersionFaults,
  menuVersionSchema,
  problems,
  sampleMenuVersion,
  type MenuVersion,
  type Schema,
} from "../src/index.ts";

const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

describe("the checker", () => {
  const schema: Schema = {
    type: "object",
    additionalProperties: false,
    required: ["n", "tags"],
    properties: {
      n: { type: "integer", minimum: 1, maximum: 3 },
      tags: { type: "array", minItems: 1, items: { type: "string", pattern: "^[a-z]+$", maxLength: 4 } },
      note: { type: ["string", "null"] },
      kind: { type: "string", enum: ["a", "b"] },
    },
  };
  it("accepts what fits", () => {
    expect(problems(schema, { n: 2, tags: ["ab"], note: null, kind: "a" })).toEqual([]);
    expect(fits(schema, { n: 1, tags: ["x"] })).toBe(true);
  });
  it("says what is wrong and where", () => {
    expect(problems(schema, { n: 4, tags: ["ok", "Bad", "toolong"], extra: 1, kind: "c" })).toEqual([
      { path: "n", message: "must be at most 3" },
      { path: "tags[1]", message: "must match ^[a-z]+$" },
      { path: "tags[2]", message: "must have at most 4 characters" },
      { path: "extra", message: "is not part of the contract" },
      { path: "kind", message: "must be one of a, b" },
    ]);
    expect(problems(schema, { n: 1.5, tags: [] })).toEqual([
      { path: "n", message: "must be integer, not number" },
      { path: "tags", message: "must have at least 1" },
    ]);
    expect(problems(schema, { tags: "x" })).toEqual([
      { path: "n", message: "is missing" },
      { path: "tags", message: "must be array, not string" },
    ]);
    expect(problems(schema, null)).toEqual([{ path: "", message: "must be object, not null" }]);
    expect(problems({ type: "number" }, 3)).toEqual([]);
  });
});

describe("menu version", () => {
  it("the sample fits its schema, is written in this version and points only at itself", () => {
    expect(problems(menuVersionSchema, sampleMenuVersion)).toEqual([]);
    expect(sampleMenuVersion.contract).toBe(CONTRACT_VERSION);
    expect(menuVersionFaults(sampleMenuVersion)).toEqual([]);
    // It survives being sent: nothing in it is lost as JSON.
    expect(copy(sampleMenuVersion)).toEqual(sampleMenuVersion);
  });

  it("refuses a field nobody named, at every level", () => {
    const top = { ...copy(sampleMenuVersion), costCents: 1 };
    expect(problems(menuVersionSchema, top)).toEqual([{ path: "costCents", message: "is not part of the contract" }]);
    const deep = copy(sampleMenuVersion) as MenuVersion & { products: { prices: { marginCents?: number }[] }[] };
    deep.products[0]!.prices[0]!.marginCents = 5;
    expect(problems(menuVersionSchema, deep)).toEqual([
      { path: "products[0].prices[0].marginCents", message: "is not part of the contract" },
    ]);
  });

  it("refuses a missing field, a price in fractions of a cent and an unknown VAT code", () => {
    const v = copy(sampleMenuVersion) as unknown as { products: Record<string, unknown>[] };
    delete v.products[0]!.code;
    (v.products[1]!.prices as { priceCents: number; vatCode: string }[])[0]!.priceCents = 4.5;
    (v.products[2]!.prices as { priceCents: number; vatCode: string }[])[0]!.vatCode = "E";
    expect(problems(menuVersionSchema, v).map((p) => p.path)).toEqual([
      "products[0].code",
      "products[1].prices[0].priceCents",
      "products[2].prices[0].vatCode",
    ]);
  });

  it("finds what a schema can't: doubles and ids that point nowhere", () => {
    const v = copy(sampleMenuVersion);
    v.products[1]!.code = v.products[0]!.code;
    v.products[1]!.departmentId = "gone";
    v.products[0]!.course = "cheese";
    v.products[0]!.stationId = "pass";
    v.products[0]!.prices.push({ channel: "dine_in", priceCents: 1, vatCode: "B" });
    expect(menuVersionFaults(v)).toEqual([
      'Product code "10006" is in the version twice',
      "Product 10006 names a course that is not in the version",
      "Product 10006 names a station that is not in the version",
      'Product 10006: the price for "dine_in" is in the version twice',
      "Product 10006 names a department that is not in the version",
    ]);
  });
});

describe("the package stands alone", () => {
  const root = join(import.meta.dirname, "..");
  it("imports nothing but its own files, so a till under another licence can use it (ADR 0011)", () => {
    const files = readdirSync(join(root, "src")).filter((f) => f.endsWith(".ts"));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const from = [...readFileSync(join(root, "src", f), "utf8").matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]!);
      expect(
        from.filter((x) => !x.startsWith("./")),
        f,
      ).toEqual([]);
    }
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { license: string; version: string; dependencies?: object };
    expect(pkg.license).toBe("MIT");
    expect(pkg.dependencies).toBeUndefined();
    expect(pkg.version).toBe(CONTRACT_VERSION);
    expect(readFileSync(join(root, "LICENSE"), "utf8")).toContain("MIT License");
  });

  it("its schemas use only what the checker knows", () => {
    const known = new Set([
      "$id",
      "title",
      "description",
      "type",
      "enum",
      "const",
      "properties",
      "required",
      "additionalProperties",
      "items",
      "minimum",
      "maximum",
      "minLength",
      "maxLength",
      "pattern",
      "minItems",
      "maxItems",
    ]);
    const look = (s: Schema, path: string) => {
      for (const key of Object.keys(s)) expect(known.has(key), `${path}.${key}`).toBe(true);
      // Every object says no to fields it does not name.
      if (s.type === "object") expect(s.additionalProperties, path).toBe(false);
      for (const [name, sub] of Object.entries(s.properties ?? {})) look(sub, `${path}.${name}`);
      if (s.items) look(s.items, `${path}[]`);
    };
    look(menuVersionSchema, "MenuVersion");
  });
});
