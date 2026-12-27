import { describe, expect, it } from "vitest";
import { coversWeekend, priceForPeriod, type Rate } from "../src/index.ts";

const rate = (per: Rate["per"], priceCents: number, minPeriods = 1): Rate => ({ per, priceCents, minPeriods });
const CARD = [rate("hour", 1000), rate("day", 5000), rate("week", 25000), rate("weekend", 8000)];
const H = 60;
const D = 24 * H;

describe("price by period", () => {
  it("charges hours, then the day rate once that is cheaper", () => {
    expect(priceForPeriod(CARD, 1 * H)).toBe(1000);
    expect(priceForPeriod(CARD, 3 * H)).toBe(3000);
    expect(priceForPeriod(CARD, 5 * H)).toBe(5000);
    expect(priceForPeriod(CARD, 6 * H)).toBe(5000);
  });
  it("charges a started hour whole", () => {
    expect(priceForPeriod(CARD, 61)).toBe(2000);
  });
  it("takes a day and an hour for 25 hours, not two days", () => {
    expect(priceForPeriod(CARD, 25 * H)).toBe(6000);
  });
  it("takes the week rate when it is cheaper than the days", () => {
    expect(priceForPeriod(CARD, 7 * D)).toBe(25000);
    expect(priceForPeriod(CARD, 6 * D)).toBe(25000);
    expect(priceForPeriod(CARD, 8 * D)).toBe(30000);
  });
  it("uses the weekend rate only for a short rental over a weekend", () => {
    expect(priceForPeriod(CARD, 2 * D, { coversWeekend: true })).toBe(8000);
    expect(priceForPeriod(CARD, 2 * D, { coversWeekend: false })).toBe(10000);
    expect(priceForPeriod(CARD, 4 * D, { coversWeekend: true })).toBe(20000);
  });
  it("holds a rental to the shortest period of a rate", () => {
    expect(priceForPeriod([rate("day", 5000, 2)], 1 * D)).toBe(10000);
    expect(priceForPeriod([rate("hour", 1000, 3)], 1 * H)).toBe(3000);
  });
  it("uses only the rates the card has", () => {
    expect(priceForPeriod([rate("day", 5000)], 1)).toBe(5000);
    expect(priceForPeriod([rate("day", 5000)], 26 * H)).toBe(10000);
    expect(priceForPeriod([], 5 * H)).toBeNull();
    expect(priceForPeriod([rate("weekend", 8000)], 5 * H)).toBeNull();
    expect(priceForPeriod(CARD, 0)).toBeNull();
  });
});

describe("a period over a weekend", () => {
  // 2026-12-26 is a Saturday, 2026-12-27 a Sunday (Brussels, winter time).
  const at = (day: string, hour: number) => Date.parse(`${day}T${String(hour).padStart(2, "0")}:00:00+01:00`);
  it("needs a Saturday and a Sunday on the place's clock", () => {
    expect(coversWeekend(at("2026-12-26", 10), at("2026-12-27", 18), "Europe/Brussels")).toBe(true);
    expect(coversWeekend(at("2026-12-26", 10), at("2026-12-26", 18), "Europe/Brussels")).toBe(false);
    expect(coversWeekend(at("2026-12-25", 10), at("2026-12-26", 18), "Europe/Brussels")).toBe(false);
  });
  it("is not a weekend when it lasts more than three days", () => {
    expect(coversWeekend(at("2026-12-24", 10), at("2026-12-28", 18), "Europe/Brussels")).toBe(false);
  });
});
