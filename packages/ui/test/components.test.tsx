import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { Chip, DataTable, LinkButton, Meter, parseDecimal, ToggleChips } from "../src/components";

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

describe("ToggleChips", () => {
  it("marks each picked option pressed and none means none", () => {
    const opts = [
      { value: "milk", label: "Milk" },
      { value: "eggs", label: "Eggs" },
    ] as const;
    const none = renderToStaticMarkup(<ToggleChips label="Contains" options={[...opts]} value={[]} onChange={() => {}} />);
    expect(none.match(/aria-pressed="true"/g)).toBeNull();
    const one = renderToStaticMarkup(<ToggleChips label="Contains" options={[...opts]} value={["eggs"]} onChange={() => {}} />);
    expect(one).toMatch(/<legend>Contains<\/legend>/);
    expect(one.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(one).toMatch(/aria-pressed="true"[^>]*>Eggs/);
  });
});

describe("Chip, LinkButton and DataTable", () => {
  it("draw the shared classes, and a chip is pressed only when it says so", () => {
    const chip = renderToStaticMarkup(
      <Chip pressed onClick={() => {}} className="bo-palette__item">
        Wall
      </Chip>,
    );
    expect(chip).toContain('class="fc-chip bo-palette__item"');
    expect(chip).toContain('aria-pressed="true"');
    expect(chip).toContain('type="button"');
    expect(renderToStaticMarkup(<Chip onClick={() => {}}>Plain</Chip>)).not.toContain("aria-pressed");
    expect(renderToStaticMarkup(<LinkButton onClick={() => {}}>Send now</LinkButton>)).toContain('class="fc-linkbutton"');
    expect(renderToStaticMarkup(<DataTable className="bo-invoice__table">{null}</DataTable>)).toContain(
      'class="fc-table bo-invoice__table"',
    );
  });
});
