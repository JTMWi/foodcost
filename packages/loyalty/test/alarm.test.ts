import { describe, expect, it } from "vitest";
import { LIMITS, oddActivityIn, type LedgerLine } from "../src/alarm.ts";

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 11, 1);
const line = (over: Partial<LedgerLine>): LedgerLine => ({
  guestId: "g1",
  kind: "earn",
  points: 10,
  staffUserId: "ann",
  note: null,
  at: T0,
  ...over,
});
const credits = (n: number, over: Partial<LedgerLine> = {}, gap = DAY / 4) =>
  Array.from({ length: n }, (_, i) => line({ at: T0 + i * gap, ...over }));

describe("odd loyalty activity", () => {
  it("says nothing about an ordinary week", () => {
    const lines = [
      ...credits(4),
      ...credits(4, { guestId: "g2" }),
      line({ kind: "redeem", points: -10 }),
      line({ kind: "adjust", note: "Typed twice" }),
    ];
    expect(oddActivityIn(lines)).toEqual([]);
  });

  it("flags many credits to one card by one person inside a week, not the same count spread over weeks", () => {
    const flags = oddActivityIn(credits(LIMITS.manyCredits));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ rule: "many_credits_one_card", staffUserId: "ann", guestId: "g1", count: 5, points: 50 });
    expect(oddActivityIn(credits(LIMITS.manyCredits, {}, 3 * DAY))).toEqual([]);
    // Another person's credits to the same card are not added to Ann's.
    expect(oddActivityIn([...credits(3), ...credits(3, { staffUserId: "bo" })])).toEqual([]);
  });

  it("flags a credit far above the usual, only once the business has enough credits to know what is usual", () => {
    const usual = credits(12, { points: 20 }, 2 * DAY);
    const big = line({ points: 400, guestId: "g9", at: T0 + 30 * DAY });
    expect(oddActivityIn([...usual, big]).map((f) => [f.rule, f.points, f.guestId])).toEqual([["large_credit", 400, "g9"]]);
    expect(oddActivityIn([...usual.slice(0, 5), big])).toEqual([]);
    expect(oddActivityIn([...usual, line({ points: 90, at: T0 + 30 * DAY })])).toEqual([]); // under the least that counts
  });

  it("flags many rewards and many hand corrections by one person, but not a refund's own line or a system line", () => {
    const rewards = credits(5, { kind: "redeem", points: -10 });
    expect(oddActivityIn(rewards).map((f) => f.rule)).toEqual(["many_rewards"]);
    const fixes = credits(3, { kind: "adjust", note: "Missed sale" });
    expect(oddActivityIn(fixes).map((f) => f.rule)).toEqual(["many_corrections"]);
    expect(oddActivityIn(credits(6, { kind: "adjust", note: "Sale refunded" }))).toEqual([]);
    expect(oddActivityIn(credits(6, { kind: "expire", staffUserId: null }))).toEqual([]);
  });
});
