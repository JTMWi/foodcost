import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APP_NEEDS, type CompanyApps } from "@foodcost/auth";
import { appsOfPath } from "../src/app-routes.ts";
import { cleanUp, install, type Install } from "./shift-install.ts";

/*
 * Every combination of the switches (John, 2026-12-16: "Every combination"). Twelve switches close routes or parts: food costing,
 * stock, the Stock app, the till, shift planning, tasks, store screens, accounting, the floor plan, quotes, loyalty and price requests. That is 4,096 ways to
 * set them; the 1,024 with food costing and shift planning both off are refused, and the other 3,072 are each saved here and asked for
 * one route per part. What a part stands on (`APP_NEEDS`) leaves 1,184 different results among them: 25 for food costing with its
 * add-ons, quotes and price requests, times 3 for shift planning with tasks, times 2 for store screens, times 2 for accounting, times 2 for the
 * floor plan, times 2 for loyalty, less the 16 with neither food costing nor shift planning.
 */
type Part =
  "kitchen" | "stock" | "inventory" | "till" | "shifts" | "tasks" | "screens" | "accounting" | "floor" | "quotes" | "loyalty" | "requests";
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
  "loyalty",
  "requests",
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
  { path: "/loyalty/program", parts: ["loyalty"] },
  { path: "/price-requests", parts: ["requests"] },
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

  it("refuses the 1,024 with food costing and shift planning both off, and changes nothing", async () => {
    const before = await (await server.call("/apps", server.owner)).json();
    const refused = every().filter((c) => !c.kitchen && !c.shifts);
    expect(refused).toHaveLength(1024);
    for (const c of refused) expect((await server.call("/apps", server.owner, "PUT", c)).status, words(c)).toBe(400);
    expect(await (await server.call("/apps", server.owner)).json()).toEqual(before);
  });

  // In 48 tests, so that none comes near the time limit of one test: the six switches that stand on nothing or on one part, with the
  // other six (food costing's add-ons, tasks, screens, accounting and the Stock app) saved inside each.
  const fixed = [true, false].flatMap((kitchen) =>
    [true, false].flatMap((shifts) =>
      [true, false].flatMap((floor) =>
        [true, false].flatMap((quotes) =>
          [true, false].flatMap((loyalty) => [true, false].map((requests) => ({ kitchen, shifts, floor, quotes, loyalty, requests }))),
        ),
      ),
    ),
  );
  for (const f of fixed.filter((x) => x.kitchen || x.shifts))
    it(`saves and follows each one with food costing ${f.kitchen ? "on" : "off"}, shift planning ${f.shifts ? "on" : "off"}, the floor plan ${f.floor ? "on" : "off"}, quotes ${f.quotes ? "on" : "off"} loyalty ${f.loyalty ? "on" : "off"} and price requests ${f.requests ? "on" : "off"}`, async () => {
      const mine = every().filter(
        (c) =>
          c.kitchen === f.kitchen &&
          c.shifts === f.shifts &&
          c.floor === f.floor &&
          c.quotes === f.quotes &&
          c.loyalty === f.loyalty &&
          c.requests === f.requests,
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

  it("leaves 1,184 different results", () => {
    const results = new Set(
      every()
        .filter((c) => c.kitchen || c.shifts)
        .map((c) => PARTS.map((p) => (on(c, p) ? "1" : "0")).join("")),
    );
    // Quotes and price requests stand on food costing: 25 ways for food costing with its add-ons (1 off, 6 on x quotes x requests).
    // Both off is refused, so the 25 x 3 x 2 x 2 x 2 x 2 = 1,200 lose the 16 where neither food costing nor shift planning is on.
    expect(results.size).toBe(1184);
  });
});
