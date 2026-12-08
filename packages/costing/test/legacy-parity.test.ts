import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { ingredientLineCost, ingredientRefs, menuFigures, recipeTotals, unitPrice, wouldLoop, type Pack, type PriceBook, type Recipe, type RecipeLine } from "../src/index.ts";

/**
 * Characterisation: the new rules must give the same numbers as the current
 * app's legacy/public/cost-calc.js on many generated price lists and recipes.
 * Legacy works in euros, the new code in cents.
 */
const require = createRequire(import.meta.url);
const C = require("../../../legacy/public/cost-calc.js");

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}
const UNITS = ["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "fl oz", "cup", "pt", "qt", "gal", "each", "pinch", ""];
const NOTE: Record<string, string> = { "no price": "no_price", "unknown unit": "unknown_unit", "units differ": "units_differ", "no quantity": "no_quantity" };

function world(seed: number) {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const ingredients = Array.from({ length: 12 }, (_, i) => {
    const priced = r() > 0.15;
    return { id: `ing${i}`, euros: priced ? Math.round(r() * 5000) / 100 : 0, pq: r() > 0.1 ? Math.round(r() * 50 * 10) / 10 : 0, pu: pick(UNITS.slice(0, 14)) };
  });
  const groups = [{ id: "grp0", def: "ing1" }, { id: "grp1", def: "nothing" }];
  const recipes: Recipe[] = Array.from({ length: 8 }, (_, i) => ({
    id: `rec${i}`,
    servings: r() > 0.1 ? Math.ceil(r() * 8) : 0,
    lines: Array.from({ length: 1 + Math.floor(r() * 6) }, (): RecipeLine => {
      if (r() < 0.2) return { kind: "recipe", recipeId: r() < 0.1 ? "missing" : `rec${Math.floor(r() * 8)}`, servings: Math.ceil(r() * 3) * (r() < 0.05 ? 0 : 1) };
      const fb = r() < 0.3 ? { priceCents: Math.round(r() * 900), packQty: Math.ceil(r() * 100), packUnit: pick(UNITS.slice(0, 14)) } : null;
      return {
        kind: "ingredient",
        ref: r() < 0.15 ? pick(["grp0", "grp1"]) : r() < 0.1 ? "unknown" : `ing${Math.floor(r() * 12)}`,
        qty: r() < 0.05 ? 0 : Math.round(r() * 1000) / 10,
        unit: pick(UNITS),
        yieldPercent: r() < 0.3 ? Math.round(r() * 140) : null,
        fallback: fb,
      };
    }),
  }));

  const legacyLine = (l: RecipeLine) =>
    l.kind === "recipe"
      ? { t: "r", rid: l.recipeId, q: String(l.servings) }
      : { n: l.ref, q: String(l.qty), u: l.unit, y: l.yieldPercent == null ? "" : String(l.yieldPercent),
          ...(l.fallback ? { price: l.fallback.priceCents / 100, pq: l.fallback.packQty, pu: l.fallback.packUnit } : {}) };
  const legacyRecs = Object.fromEntries(recipes.map((x) => [x.id, { id: x.id, servings: String(x.servings), items: x.lines.map(legacyLine) }]));
  const P = {
    book: Object.fromEntries(ingredients.map((g) => [g.id, { price: g.euros, pq: g.pq, pu: g.pu }])),
    groups: Object.fromEntries(groups.map((g) => [g.id, { n: g.id, def: g.def }])),
    gidx: Object.fromEntries(groups.map((g) => [g.id, g.id])),
    recs: legacyRecs,
  };
  const packs = new Map<string, Pack>(ingredients.map((g) => [g.id, { priceCents: g.euros * 100, packQty: g.pq, packUnit: g.pu }]));
  const book: PriceBook = {
    pack: (ref) => packs.get(ref) ?? packs.get(groups.find((g) => g.id === ref)?.def ?? "") ?? null,
    recipe: (id) => recipes.find((x) => x.id === id) ?? null,
  };
  return { P, book, recipes, legacyRecs, ingredients, r };
}

const close = (cents: number | null, euros: number | null | undefined) =>
  cents == null ? euros == null : euros != null && Math.abs(cents - euros * 100) <= 1e-6 * Math.max(1, Math.abs(cents));

describe("parity with the current app", () => {
  for (let seed = 1; seed <= 60; seed++) {
    it(`world ${seed}: same prices, line costs and recipe totals`, () => {
      const { P, book, recipes, legacyRecs, ingredients } = world(seed);

      for (const g of ingredients) {
        const a = unitPrice({ priceCents: g.euros * 100, packQty: g.pq, packUnit: g.pu });
        const b = C.ppu({ price: g.euros, pq: g.pq, pu: g.pu });
        expect(close(a?.cents ?? null, b?.v ?? null)).toBe(true);
        if (a && b) expect(a.per).toBe(b.per);
      }

      for (const rec of recipes) {
        for (const [i, line] of rec.lines.entries()) {
          if (line.kind !== "ingredient") continue;
          for (const useFallback of [false, true]) {
            const ours = ingredientLineCost(book, line, { useFallback });
            const theirs = C.lineCost(P, line.ref, line.qty, line.unit, legacyRecs[rec.id]!.items[i], useFallback ? { fallback: true } : null);
            expect(close(ours.cents, theirs.cost), `${rec.id} line ${i}`).toBe(true);
            if (ours.cents == null) expect(ours.problem).toBe(NOTE[theirs.note]);
          }
        }
        for (const useFallback of [false, true]) {
          const ours = recipeTotals(book, rec, { useFallback });
          const theirs = C.recipeTotals(P, legacyRecs[rec.id], useFallback ? { fallback: true } : null);
          expect(close(ours.totalCents, theirs.total), `${rec.id} total`).toBe(true);
          expect(ours.incompleteLines, `${rec.id} incomplete`).toBe(theirs.bad);
          expect(close(ours.perServingCents, theirs.per), `${rec.id} per serving`).toBe(true);
        }
        expect(ingredientRefs(book, rec).sort()).toEqual(C.ingredientNames(P, legacyRecs[rec.id]).sort());
      }
    });
  }

  it("agrees on loops wherever the current app finishes", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { P, book, recipes } = world(seed);
      for (const a of recipes) for (const b of recipes) {
        let theirs: boolean | undefined;
        try { theirs = C.wouldLoop(P, a.id, b.id); } catch { theirs = undefined; } // the old code can recurse forever on an existing loop
        if (theirs !== undefined) expect(wouldLoop(book, a.id, b.id), `${b.id} into ${a.id}`).toBe(theirs);
      }
    }
  });

  it("matches the menu screen's food cost, margin and suggested price", () => {
    const r = rng(99);
    for (let i = 0; i < 500; i++) {
      const cost = Math.round(r() * 2000) / 100, net = Math.round(r() * 4000) / 100, target = Math.round(r() * 120) - 10, vat = [0, 6, 12, 21][i % 4]!;
      const f = menuFigures({ costCents: cost * 100, netPriceCents: net * 100, targetPercent: target, vatPercent: vat });
      // Same formulas as legacy/public/menu-ui.js mcalc().
      const ok = target > 0 && target < 100, tp = cost && ok ? cost / (target / 100) : 0;
      const pct = cost && net ? (cost / net) * 100 : null;
      if (pct == null) expect(f.foodCostPercent).toBeNull();
      else expect(f.foodCostPercent).toBeCloseTo(pct, 9);
      expect(close(f.marginCents, cost && net ? net - cost : null)).toBe(true);
      expect(close(f.suggestedNetCents, tp || null)).toBe(true);
      expect(close(f.suggestedGrossCents, tp ? tp * (1 + vat / 100) : null)).toBe(true);
      if (tp && net) expect(f.meetsTarget).toBe(!(net < tp - 0.005));
    }
  });
});
