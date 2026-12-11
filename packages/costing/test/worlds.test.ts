import { describe, expect, it } from "vitest";
import {
  ingredientLineCost,
  ingredientRefs,
  menuFigures,
  recipeTotals,
  unitPrice,
  wouldLoop,
  type Pack,
  type PriceBook,
  type Recipe,
  type RecipeLine,
} from "../src/index.ts";

/**
 * Regression: prices, line costs and recipe totals on many generated price
 * lists and recipes must stay what they were. The recorded results
 * (__snapshots__) were taken while these rules still gave the same numbers
 * as the app this one replaced, so a change here is a change in costing.
 */
function rng(seed: number) {
  return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}
const UNITS = ["g", "kg", "oz", "lb", "ml", "l", "tsp", "tbsp", "fl oz", "cup", "pt", "qt", "gal", "each", "pinch", ""];

/** Numbers to 12 significant digits, so the last bits of a float never decide a test. */
function steady(v: unknown): unknown {
  if (typeof v === "number") return Number.isFinite(v) ? Number(v.toPrecision(12)) : String(v);
  if (Array.isArray(v)) return v.map(steady);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, steady(x)]));
  return v;
}

function world(seed: number) {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)]!;
  const ingredients = Array.from({ length: 12 }, (_, i) => {
    const priced = r() > 0.15;
    return {
      id: `ing${i}`,
      euros: priced ? Math.round(r() * 5000) / 100 : 0,
      pq: r() > 0.1 ? Math.round(r() * 50 * 10) / 10 : 0,
      pu: pick(UNITS.slice(0, 14)),
    };
  });
  const groups = [
    { id: "grp0", def: "ing1" },
    { id: "grp1", def: "nothing" },
  ];
  const recipes: Recipe[] = Array.from({ length: 8 }, (_, i) => ({
    id: `rec${i}`,
    servings: r() > 0.1 ? Math.ceil(r() * 8) : 0,
    lines: Array.from({ length: 1 + Math.floor(r() * 6) }, (): RecipeLine => {
      if (r() < 0.2)
        return {
          kind: "recipe",
          recipeId: r() < 0.1 ? "missing" : `rec${Math.floor(r() * 8)}`,
          servings: Math.ceil(r() * 3) * (r() < 0.05 ? 0 : 1),
        };
      const fb =
        r() < 0.3 ? { priceCents: Math.round(r() * 900), packQty: Math.ceil(r() * 100), packUnit: pick(UNITS.slice(0, 14)) } : null;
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
  const packs = new Map<string, Pack>(ingredients.map((g) => [g.id, { priceCents: g.euros * 100, packQty: g.pq, packUnit: g.pu }]));
  const book: PriceBook = {
    pack: (ref) => packs.get(ref) ?? packs.get(groups.find((g) => g.id === ref)?.def ?? "") ?? null,
    recipe: (id) => recipes.find((x) => x.id === id) ?? null,
  };
  return { book, recipes, ingredients };
}

const close = (cents: number | null, euros: number | null | undefined) =>
  cents == null ? euros == null : euros != null && Math.abs(cents - euros * 100) <= 1e-6 * Math.max(1, Math.abs(cents));

describe("costing on generated price lists", () => {
  for (let seed = 1; seed <= 60; seed++) {
    it(`world ${seed}: same prices, line costs and recipe totals`, () => {
      const { book, recipes, ingredients } = world(seed);
      const prices = ingredients.map((g) => unitPrice({ priceCents: g.euros * 100, packQty: g.pq, packUnit: g.pu }));
      const out = recipes.map((rec) => ({
        id: rec.id,
        lines: rec.lines.map((line) =>
          line.kind === "ingredient" ? [false, true].map((useFallback) => ingredientLineCost(book, line, { useFallback })) : null,
        ),
        totals: [false, true].map((useFallback) => recipeTotals(book, rec, { useFallback })),
        refs: ingredientRefs(book, rec).sort(),
      }));
      expect(JSON.stringify(steady({ prices, recipes: out }))).toMatchSnapshot();
    });
  }

  it("says the same about which recipe would loop into which", () => {
    const rows: string[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      const { book, recipes } = world(seed);
      rows.push(
        recipes
          .map((a) =>
            recipes
              .map((b) => {
                try {
                  return wouldLoop(book, a.id, b.id) ? "1" : "0";
                } catch {
                  return "x";
                }
              })
              .join(""),
          )
          .join(" "),
      );
    }
    expect(rows).toMatchSnapshot();
  });

  it("gives the menu screen's food cost, margin and suggested price", () => {
    const r = rng(99);
    for (let i = 0; i < 500; i++) {
      const cost = Math.round(r() * 2000) / 100,
        net = Math.round(r() * 4000) / 100,
        target = Math.round(r() * 120) - 10,
        vat = [0, 6, 12, 21][i % 4]!;
      const f = menuFigures({ costCents: cost * 100, netPriceCents: net * 100, targetPercent: target, vatPercent: vat });
      // The formulas written out a second time, in euros.
      const ok = target > 0 && target < 100,
        tp = cost && ok ? cost / (target / 100) : 0;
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
