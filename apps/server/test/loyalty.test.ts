import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { expireAllIdle } from "../src/loyalty-service.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/* Guest loyalty (ADR 0040, phase 1): its own switch and rights, one read route, and a purpose limit kept by the shape of the code. */
let i: Install;
beforeAll(async () => {
  i = await install();
}, 60_000);
afterAll(async () => {
  await i.db.close();
  cleanUp();
});

describe("the loyalty program route", () => {
  it("answers the defaults to owner and manager, and nothing to a cook", async () => {
    for (const who of [i.owner, i.manager]) {
      const r = await i.call("/loyalty/program", who);
      expect(r.status).toBe(200);
      const answer = (await r.json()) as { program: { expireMonths: number }; rewards: unknown[] };
      expect(answer.program.expireMonths).toBe(24);
      expect(answer.rewards).toEqual([]);
    }
    expect((await i.call("/loyalty/program", i.cook)).status).toBe(403);
  });

  it("is closed with appOff while the part is switched off", async () => {
    expect((await i.call("/apps", i.owner, "PUT", { loyalty: false })).status).toBe(200);
    const r = await i.call("/loyalty/program", i.owner);
    expect(r.status).toBe(403);
    expect(((await r.json()) as { appOff?: string }).appOff).toBe("loyalty");
    await i.call("/apps", i.owner, "PUT", { loyalty: true });
  });

  it("is never served on the token API", async () => {
    expect((await i.call("/api/v1/loyalty/program", i.owner)).status).toBeGreaterThanOrEqual(400);
  });
});

describe("the scheduled look", () => {
  it("closes nothing in a business with no cards, and skips one with the part off", async () => {
    expect(await expireAllIdle(i.db, "kitchen")).toBe(0);
    await i.call("/apps", i.owner, "PUT", { loyalty: false });
    expect(await expireAllIdle(i.db, "kitchen")).toBe(0);
    await i.call("/apps", i.owner, "PUT", { loyalty: true });
  });
});

/* The purpose limit: what guests give for points is read by loyalty code and nothing else. */
describe("purpose", () => {
  const root = join(import.meta.dirname, "..", "..", "..");
  const files = (dir: string): string[] =>
    readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() && e.name !== "node_modules" && e.name !== "dist"
        ? files(join(dir, e.name))
        : /\.(ts|tsx)$/.test(e.name)
          ? [join(dir, e.name)]
          : [],
    );

  it("is imported by the server's loyalty files only, and by no other package", () => {
    const users = [...files("apps"), ...files("packages")].filter(
      (f) => !f.startsWith(join("packages", "loyalty")) && readFileSync(join(root, f), "utf8").includes("@foodcost/loyalty"),
    );
    for (const f of users) expect(f, f).toMatch(/^apps[\\/]server[\\/](src[\\/]loyalty-[\w-]+\.ts|test[\\/]loyalty\.test\.ts)$/);
    expect(users.length).toBeGreaterThan(0);
  });

  it("depends on the database package only", () => {
    const deps = Object.keys(JSON.parse(readFileSync(join(root, "packages", "loyalty", "package.json"), "utf8")).dependencies ?? {});
    expect(deps.filter((d) => d.startsWith("@foodcost/"))).toEqual(["@foodcost/db"]);
    for (const f of files(join("packages", "loyalty", "src"))) {
      for (const m of readFileSync(join(root, f), "utf8").matchAll(/from "(@foodcost\/[^"]+)"/g)) expect(m[1], f).toBe("@foodcost/db");
    }
  });

  it("is read by no report: the tables are named in the loyalty package only", () => {
    const users = [...files("apps"), ...files("packages")].filter(
      (f) =>
        !f.startsWith(join("packages", "loyalty")) &&
        // The backup copies and restores the tables as a part of its own (its restore rules are in this one file); no report reads them.
        f !== join("packages", "backup", "src", "loyalty-restore.ts") &&
        !f.includes("migrations") &&
        !/schema\.ts$|tables\.ts$/.test(f) &&
        !/\.test\.tsx?$/.test(f) &&
        /loyalty_(guests|ledger|consents|cards)/.test(readFileSync(join(root, f), "utf8")),
    );
    expect(users).toEqual([]);
  });
});
