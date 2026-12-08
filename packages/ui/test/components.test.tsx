import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Meter, parseDecimal } from "../src/components";

describe("Meter", () => {
  const text = (value: number, target: number) => renderToStaticMarkup(<Meter label="Food cost" value={value} target={target} />);
  it("says how much better or too much the food cost is", () => {
    expect(text(25.5, 28)).toContain("2.5% better");
    expect(text(31, 28)).toContain("3% too much");
    expect(text(28, 28)).toContain("On target");
    expect(text(25, 28)).not.toContain("points");
  });
});

describe("parseDecimal", () => {
  it("reads both decimal marks and refuses anything else", () => {
    expect(parseDecimal("1,5")).toBe(1.5);
    expect(parseDecimal(" 12.25 ")).toBe(12.25);
    expect(parseDecimal("7")).toBe(7);
    expect(parseDecimal(".5")).toBe(0.5);
    expect(parseDecimal("3.")).toBe(3);
    for (const bad of ["", "abc", "1,2,3", "1e3", "--1", "1.2.3"]) expect(parseDecimal(bad), bad).toBeNull();
  });
});
