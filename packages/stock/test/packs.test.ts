import { describe, expect, it } from "vitest";
import { choosePacks, type PackOption } from "../src/packs.ts";

// Flour sold as 1 kg (€1.20), 5 kg (€5.00) and 10 kg (€9.00), worked out by hand.
const flour: PackOption[] = [
  { key: "1", size: 1, priceCents: 120 },
  { key: "5", size: 5, priceCents: 500 },
  { key: "10", size: 10, priceCents: 900 },
];
const shown = (need: number, options = flour) => {
  const c = choosePacks(need, options)!;
  return `${c.picks.map((p) => `${p.count}x${p.key}`).join("+")} over ${c.over}`;
};

describe("choosePacks", () => {
  it("takes the least over first, then the fewest packs", () => {
    expect(shown(3)).toBe("3x1 over 0");
    expect(shown(6)).toBe("1x5+1x1 over 0");
    expect(shown(12)).toBe("1x10+2x1 over 0");
    expect(shown(4.5)).toBe("1x5 over 0.5");
    expect(shown(0.3)).toBe("1x1 over 0.7");
    expect(shown(10)).toBe("1x10 over 0");
    expect(shown(25)).toBe("2x10+1x5 over 0");
  });

  it("gives today's whole-pack rounding when there is one size", () => {
    expect(shown(6, [{ key: "10", size: 10, priceCents: 900 }])).toBe("1x10 over 4");
    expect(shown(21, [{ key: "10", size: 10, priceCents: 900 }])).toBe("3x10 over 9");
    expect(shown(20, [{ key: "10", size: 10, priceCents: null }])).toBe("2x10 over 0");
  });

  it("when nothing can be exact, uses the fewest packs among the least over", () => {
    // Only 5 and 10: 6 kg is 4 kg over either way, so one 10 kg pack beats two 5 kg.
    const big = flour.slice(1);
    expect(shown(6, big)).toBe("1x10 over 4");
    // 13 kg: 15 either as 10+5 (two packs) or three 5s.
    expect(shown(13, big)).toBe("1x10+1x5 over 2");
  });

  it("uses mixed sizes that do not divide each other", () => {
    // 2, 3 and 4 kg: 5 kg is 2+3 and nothing leaves less over.
    const odd: PackOption[] = [2, 3, 4].map((s) => ({ key: String(s), size: s, priceCents: null }));
    expect(shown(5, odd)).toBe("1x3+1x2 over 0");
    // 9 kg with 4 and 5 kg packs: 4+5 is exact.
    expect(
      shown(
        9,
        [4, 5].map((s) => ({ key: String(s), size: s, priceCents: null })),
      ),
    ).toBe("1x5+1x4 over 0");
  });

  it("lets the price decide only between equal answers", () => {
    // 6 kg as 3+3 (€4 each) or 2+4 (€2 + €5): both two packs and nothing over, 2+4 is cheaper.
    const priced: PackOption[] = [
      { key: "2", size: 2, priceCents: 200 },
      { key: "3", size: 3, priceCents: 400 },
      { key: "4", size: 4, priceCents: 500 },
    ];
    expect(shown(6, priced)).toBe("1x4+1x2 over 0");
    // The same size listed twice: the cheaper one is used.
    expect(
      choosePacks(5, [
        { key: "dear", size: 5, priceCents: 900 },
        { key: "cheap", size: 5, priceCents: 700 },
      ])!.picks,
    ).toEqual([{ key: "cheap", count: 1 }]);
  });

  it("copes with small amounts and decimals", () => {
    const l: PackOption[] = [
      { key: "0.75", size: 0.75, priceCents: null },
      { key: "1.5", size: 1.5, priceCents: null },
      { key: "6", size: 6, priceCents: null },
    ];
    expect(shown(2.25, l)).toBe("1x1.5+1x0.75 over 0");
    expect(shown(7.4, l)).toBe("1x6+1x1.5 over 0.1");
  });

  it("answers nothing for no need and null for no pack", () => {
    expect(choosePacks(0, flour)).toEqual({ picks: [], total: 0, over: 0 });
    expect(choosePacks(5, [])).toBeNull();
  });

  it("handles a big need quickly", () => {
    const c = choosePacks(1_234_567.25, flour)!;
    expect(c.total).toBeGreaterThanOrEqual(1_234_567.25);
    expect(c.over).toBeLessThan(1);
  });
});
