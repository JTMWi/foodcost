import { describe, expect, it } from "vitest";
import { applyFilters, NO_FILTERS, type Shift } from "../src/roster.ts";

/* The roster's "My team" filter (ADR 0036): only shifts of people under the signed-in person. */
const shift = (id: string, staffId: string | null) => ({ id, staffId, positionId: null, seriesId: null }) as unknown as Shift;

describe("the My team filter", () => {
  it("keeps the shifts of the team and drops open shifts and other people's", () => {
    const shifts = [shift("1", "a"), shift("2", "b"), shift("3", null)];
    const people = [
      { id: "a", contract: null },
      { id: "b", contract: null },
    ];
    expect(applyFilters(shifts, { ...NO_FILTERS, who: "team" }, people, new Set(["a"])).map((s) => s.id)).toEqual(["1"]);
    expect(applyFilters(shifts, { ...NO_FILTERS, who: "team" }, people).map((s) => s.id)).toEqual([]);
    expect(applyFilters(shifts, NO_FILTERS, people).map((s) => s.id)).toEqual(["1", "2", "3"]);
  });
});
