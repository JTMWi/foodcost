import { describe, expect, it } from "vitest";
import { COMPACT_OFF, COMPACT_ON, compactAt } from "../src/sticky-menus";

describe("sticky menus", () => {
  it("shrinks after some scrolling and loosens only near the top again", () => {
    expect(compactAt(0, false)).toBe(false);
    expect(compactAt(COMPACT_ON, false)).toBe(false);
    expect(compactAt(COMPACT_ON + 1, false)).toBe(true);
    // Shrinking makes the page shorter: between the two limits it keeps the state it has, so it cannot flicker.
    expect(compactAt(50, true)).toBe(true);
    expect(compactAt(50, false)).toBe(false);
    expect(compactAt(COMPACT_OFF, true)).toBe(false);
  });
});
