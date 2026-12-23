import { describe, expect, it } from "vitest";
import { hexToHsl, hslToHex, isHex, wheelAt, wheelPlace } from "../src/screens/colour-wheel.ts";

describe("the colour wheel", () => {
  it("turns hue, strength and lightness into #rrggbb and back", () => {
    expect(hslToHex({ h: 0, s: 100, l: 50 })).toBe("#ff0000");
    expect(hslToHex({ h: 120, s: 100, l: 50 })).toBe("#00ff00");
    expect(hslToHex({ h: 240, s: 100, l: 50 })).toBe("#0000ff");
    expect(hslToHex({ h: 0, s: 0, l: 100 })).toBe("#ffffff");
    expect(hexToHsl("#ff0000")).toEqual({ h: 0, s: 100, l: 50 });
    expect(hexToHsl("#0000ff")).toEqual({ h: 240, s: 100, l: 50 });
    expect(hexToHsl("#808080")).toEqual({ h: 0, s: 0, l: 50 });
    expect(hexToHsl("#bf4040")).toEqual({ h: 0, s: 50, l: 50 });
    expect(hslToHex({ h: 0, s: 50, l: 50 })).toBe("#bf4040");
  });
  it("reads a place on the wheel: red at the top, round clockwise, and strength from the middle", () => {
    expect(wheelAt(0, -1)).toEqual({ h: 0, s: 100 });
    expect(wheelAt(1, 0)).toEqual({ h: 90, s: 100 });
    expect(wheelAt(0, 0.5)).toEqual({ h: 180, s: 50 });
    expect(wheelAt(-3, 0)).toEqual({ h: 270, s: 100 });
    const p = wheelPlace(90, 100);
    expect([Math.round(p.x), Math.round(p.y)]).toEqual([1, 0]);
  });
  it("tells a colour code from other text", () => {
    expect(isHex("#a1B2c3")).toBe(true);
    for (const bad of ["a1b2c3", "#abc", "#12345g", ""]) expect(isHex(bad)).toBe(false);
  });
});
