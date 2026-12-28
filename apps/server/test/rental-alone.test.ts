import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appOfPath } from "../src/app-routes.ts";
import { BASE, cleanUp, install, type Install } from "./shift-install.ts";

/*
 * RentOut (ADR 0044): equipment rental runs alone as its own install (`START_APP=rental`). Its code stands on the shared base and
 * never on food costing, and nothing food-related is shown or said in it. Foodcost's and Shifty's own answers stay as they were.
 */
const root = join(import.meta.dirname, "..", "..", "..");
const FOOD_COSTING = ["@foodcost/kitchen", "@foodcost/costing", "@foodcost/stock", "@foodcost/importer", "@foodcost/till"];
const sources = (dir: string): string[] =>
  existsSync(join(root, dir))
    ? readdirSync(join(root, dir), { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? e.name === "node_modules" || e.name === "dist"
            ? []
            : sources(join(dir, e.name))
          : /\.(ts|tsx)$/.test(e.name)
            ? [join(dir, e.name)]
            : [],
      )
    : [];
const imports = (text: string) => [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]!);
/** Words that would tell a renter they are in a restaurant app. */
const FOOD_WORDS =
  /\b(recipes?|food|foodcost|kitchen|cooks?|chefs?|menus?|dish(?:es)?|ingredients?|meals?|restaurants?|horeca|allergens?)\b/i;

let rental: Install;
let food: Install;
beforeAll(async () => {
  rental = await install("rental");
  food = await install();
}, 60_000);
afterAll(async () => {
  await rental.db.close();
  await food.db.close();
  cleanUp();
});

describe("the rental code stands alone", () => {
  const files = [...sources("apps/rentout/src"), "apps/server/src/rental-routes.ts"];

  it("looks at the real files", () => {
    expect(files.some((f) => f.replaceAll("\\", "/").startsWith("apps/rentout/src/"))).toBe(true);
    expect(existsSync(join(root, "apps/server/src/rental-routes.ts"))).toBe(true);
  });

  it("imports no food costing code and depends on no food costing package", () => {
    const found: string[] = [];
    for (const file of files)
      for (const name of imports(readFileSync(join(root, file), "utf8")))
        if (FOOD_COSTING.some((p) => name === p || name.startsWith(`${p}/`)) || /^(\.\.\/)+(apps|packages)\//.test(name))
          found.push(`${file} imports ${name}`);
    expect(found).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(root, "apps/rentout/package.json"), "utf8")) as Record<
      string,
      Record<string, string> | undefined
    >;
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => FOOD_COSTING.includes(d))).toEqual([]);
  });

  it("has no food word in its screens' words", () => {
    const found: string[] = [];
    for (const f of readdirSync(join(root, "apps/rentout/src/locales/en")))
      for (const [key, text] of Object.entries(
        JSON.parse(readFileSync(join(root, "apps/rentout/src/locales/en", f), "utf8")) as Record<string, string>,
      ))
        if (FOOD_WORDS.test(text)) found.push(`${f} ${key}: ${text}`);
    expect(found).toEqual([]);
    expect(readFileSync(join(root, "apps/rentout/index.html"), "utf8")).not.toMatch(FOOD_WORDS);
  });
});

describe("rental routes", () => {
  it("belong to rental whichever way they are reached", () => {
    for (const p of ["/rental/overview", "/api/kitchen/rental/overview", "/api/v1/rental/overview"]) expect(appOfPath(p), p).toBe("rental");
    expect(appOfPath("/rentals")).toBe("kitchen");
  });
});

describe("an install for rental", () => {
  it("is called RentOut and has only rental on", async () => {
    const { app, call, owner, viewer } = rental;
    expect(await (await app.request(`${BASE}/api/setup`)).json()).toEqual({
      needsFirstUser: false,
      productName: "RentOut",
      startApp: "rental",
      version: { version: "0.0.0", build: null },
    });
    const apps = (await (await call("/apps", viewer)).json()) as Record<string, boolean>;
    expect(apps.rental).toBe(true);
    for (const [name, on] of Object.entries(apps)) if (name !== "rental") expect(on, name).toBe(false);
    expect(await (await call("/rental/overview", owner)).json()).toEqual({
      assets: 0,
      bookings: 0,
      handoversToday: 0,
      returnsToday: 0,
      overdue: 0,
      requests: 0,
      toClose: 0,
      damageOpen: 0,
    });
  });

  it("closes the food and shift routes and says nothing about food", async () => {
    const { call, owner } = rental;
    for (const path of ["/recipes", "/ingredients", "/menu", "/stock/counts", "/people", "/books/accounts", "/tills"]) {
      const r = await call(path, owner);
      expect(r.status, path).toBe(403);
      expect(((await r.json()) as { appOff?: string }).appOff, path).toBeTruthy();
    }
    // Sites and the team belong to every app.
    expect((await call("/sites", owner)).status).toBe(200);
  });

  it("asks only the rights a renter has: owners and managers may read; a role with no rental switch may not", async () => {
    const { call, manager, cook, viewer } = rental;
    expect((await call("/rental/overview", manager)).status).toBe(200);
    expect((await call("/rental/overview", cook)).status).toBe(403);
    expect((await call("/rental/overview", viewer)).status).toBe(403);
  });

  it("will not switch rental off while it is the only thing on, and the refusal talks about rental", async () => {
    const { call, owner } = rental;
    const r = await call("/apps", owner, "PUT", { rental: false });
    expect(r.status).toBe(400);
    const message = ((await r.json()) as { error: string }).error;
    expect(message).toBe("Keep rental on: with it off there is nothing left to open.");
    expect(message).not.toMatch(FOOD_WORDS);
  });
});

describe("the other installs", () => {
  it("answer as before: rental is not named and its route is closed", async () => {
    const { call, owner, cook } = food;
    expect(Object.keys(await (await call("/apps", cook)).json())).not.toContain("rental");
    const r = await call("/rental/overview", owner);
    expect(r.status).toBe(403);
    expect(((await r.json()) as { appOff: string }).appOff).toBe("rental");
  });
});
