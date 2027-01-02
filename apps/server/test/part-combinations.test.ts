import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_NEEDS, type CompanyApps } from "@foodcost/auth";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/*
 * Every combination of the switches (John, 2026-12-16: "Every combination"). Fourteen switches close routes or parts: food costing,
 * stock, the Stock app, the till, shift planning, tasks, store screens, accounting, the floor plan, quotes, price requests, the meal plan, guest loyalty and online orders. That is 16,384 ways to
 * set them; the 4,096 with food costing and shift planning both off are refused, and the other 12,288 are each saved here and asked for
 * one route per part. What a part stands on (`APP_NEEDS`) leaves 6944 different results among them: 25 for food costing with its
 * add-ons, quotes and price requests, times 3 for shift planning with tasks, times 2 for store screens, times 2 for accounting, times 2 for the
 * floor plan, times 2 for loyalty, less the 16 with neither food costing nor shift planning.
 */
type Part =
  | "kitchen"
  | "stock"
  | "inventory"
  | "till"
  | "shifts"
  | "tasks"
  | "screens"
  | "accounting"
  | "floor"
  | "quotes"
  | "requests"
  | "mealplan"
  | "foodsafety"
  | "loyalty"
  | "online";
const PARTS: Part[] = [
  "kitchen",
  "stock",
  "inventory",
  "till",
  "shifts",
  "tasks",
  "screens",
  "accounting",
  "floor",
  "quotes",
  "requests",
  "mealplan",
  "foodsafety",
  "loyalty",
  "online",
];
type Chosen = Record<Part, boolean>;

/** One route per part, and one that stands on two parts. Each is checked against `appsOfPath` below. */
const PROBES: { path: string; parts: Part[] }[] = [
  { path: "/recipes", parts: ["kitchen"] },
  { path: "/stocktakes", parts: ["stock"] },
  { path: "/tills", parts: ["till"] },
  { path: "/positions", parts: ["shifts"] },
  { path: "/tasks/departments", parts: ["tasks"] },
  { path: "/screens", parts: ["screens"] },
  { path: "/books", parts: ["accounting"] },
  { path: "/floor", parts: ["floor"] },
  { path: "/quotes", parts: ["quotes"] },
  { path: "/price-requests", parts: ["requests"] },
  { path: "/mealplan/slots", parts: ["mealplan"] },
  { path: "/food-safety/points", parts: ["foodsafety"] },
  { path: "/loyalty/program", parts: ["loyalty"] },
  { path: "/online/pages", parts: ["online"] },
  { path: "/menus", parts: ["kitchen", "screens"] },
];

/** Worked out here, not by the server's own function: a part is on when its switch is and everything under it is. */
const on = (chosen: Chosen, part: Part): boolean => chosen[part] && (APP_NEEDS[part] as Part[]).every((need) => on(chosen, need));
/** The part itself and everything it stands on, down to the bottom. */
const under = (part: Part): Part[] => [part, ...(APP_NEEDS[part] as Part[]).flatMap(under)];

const every = (): Chosen[] =>
  Array.from({ length: 2 ** PARTS.length }, (_, n) => Object.fromEntries(PARTS.map((p, i) => [p, Boolean(n & (1 << i))])) as Chosen);
const words = (c: Chosen) => PARTS.map((p) => `${p} ${c[p] ? "on" : "off"}`).join(", ");

let server: Install;
beforeAll(async () => {
  server = await install();
}, 60_000);
afterAll(async () => {
  await server.db.close();
  cleanUp();
});

describe("every combination of the switches", () => {
  it("has a probe on a path of the part it says", () => {
    for (const p of PROBES) expect(appsOfPath(p.path), p.path).toEqual(p.parts);
    // Every part that closes routes has a probe. The Stock app closes none of its own: it is a way into stock.
    expect([...new Set(PROBES.flatMap((p) => p.parts))].sort()).toEqual(PARTS.filter((p) => p !== "inventory").sort());
  });

  // In sixteen tests of 512, so that none comes near the time limit of one test.
  for (let part = 0; part < 16; part++)
    it(`refuses the 8,192 with food costing and shift planning both off, and changes nothing (part ${part + 1} of 16)`, async () => {
      const before = await (await server.call("/apps", server.owner)).json();
      const all = every().filter((c) => !c.kitchen && !c.shifts);
      expect(all).toHaveLength(8192);
      const refused = all.slice(part * 512, part * 512 + 512);
      for (const c of refused) expect((await server.call("/apps", server.owner, "PUT", c)).status, words(c)).toBe(400);
      expect(await (await server.call("/apps", server.owner)).json()).toEqual(before);
    });

  // In three hundred and eighty-four tests, so that none comes near the time limit of one test.
  for (const [kitchen, shifts, floor, quotes, requests, mealplan, foodsafety, loyalty, online] of [true, false]
    .flatMap((k) => [true, false].map((sh) => [k, sh] as const))
    .filter(([k, sh]) => k || sh)
    .flatMap(([k, sh]) =>
      [true, false].flatMap((f) =>
        [true, false].flatMap((q) =>
          [true, false].flatMap((r) =>
            [true, false].flatMap((m) =>
              [true, false].flatMap((fs) => [true, false].flatMap((l) => [true, false].map((o) => [k, sh, f, q, r, m, fs, l, o] as const))),
            ),
          ),
        ),
      ),
    ))
    it(`saves and follows each one with food costing ${kitchen ? "on" : "off"}, shift planning ${shifts ? "on" : "off"}, the floor plan ${floor ? "on" : "off"}, quotes ${quotes ? "on" : "off"} price requests ${requests ? "on" : "off"} the meal plan ${mealplan ? "on" : "off"} food safety ${foodsafety ? "on" : "off"} loyalty ${loyalty ? "on" : "off"} and online orders ${online ? "on" : "off"}`, async () => {
      const mine = every().filter(
        (c) =>
          c.kitchen === kitchen &&
          c.shifts === shifts &&
          c.floor === floor &&
          c.quotes === quotes &&
          c.requests === requests &&
          c.mealplan === mealplan &&
          c.foodsafety === foodsafety &&
          c.loyalty === loyalty &&
          c.online === online,
      );
      expect(mine).toHaveLength(64);
      for (const chosen of mine) {
        const saved = await server.call("/apps", server.owner, "PUT", chosen);
        expect(saved.status, words(chosen)).toBe(200);
        const answer = (await saved.json()) as CompanyApps;
        for (const part of PARTS) expect(answer[part], `${part} with ${words(chosen)}`).toBe(on(chosen, part));

        for (const probe of PROBES) {
          const r = await server.call(probe.path, server.owner);
          const open = probe.parts.every((p) => on(chosen, p));
          const said = `${probe.path} with ${words(chosen)}`;
          if (open) {
            // Open means the gate let it through: the route itself answers, and never with "switched off".
            expect(r.status, said).toBe(200);
            continue;
          }
          expect(r.status, said).toBe(403);
          const { appOff } = (await r.json()) as { appOff?: Part };
          // The refusal names a switch that really is off, and one this route stands on: the one to go and switch.
          expect(appOff && !chosen[appOff], said).toBe(true);
          expect(probe.parts.flatMap(under), said).toContain(appOff);
        }
      }
    });

  it("leaves 6944 different results", () => {
    const results = new Set(
      every()
        .filter((c) => c.kitchen || c.shifts)
        .map((c) => PARTS.map((p) => (on(c, p) ? "1" : "0")).join("")),
    );
    // Quotes and price requests stand on food costing: 25 ways for food costing with its add-ons (1 off, 6 on x quotes x requests).
    // Both off is refused, so the 25 x 3 x 2 x 2 x 2 x 2 = 1,200 lose the 16 where neither food costing nor shift planning is on; online orders needs both food costing and stock, which adds its own results; the meal plan stands on food costing and doubles what is left.
    expect(results.size).toBe(6944);
  });
});
