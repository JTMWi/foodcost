import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { Labels, LineMark, type LabelView } from "../src/screens/Labels.tsx";

afterEach(cleanup);

/** ADR 0028: the fold-out allergen list and the mark on each recipe line. */
const view = (over: Partial<LabelView["allergens"]>): LabelView => ({
  allergens: { contains: [], mayContain: [], notChecked: [], diet: { vegetarian: null, vegan: null }, ...over },
  incomplete: [],
  nutrition: null,
});

describe("the allergen list", () => {
  it("is folded, names the allergens and their count, and unfolds to the ingredient behind each", () => {
    render(
      <Labels
        labels={view({
          contains: ["gluten", "milk"],
          detail: {
            contains: [
              { allergen: "gluten", from: ["Flour"] },
              { allergen: "milk", from: ["Butter", "Cream"] },
            ],
            mayContain: [{ allergen: "sesame", from: ["Flour"] }],
            none: ["Water"],
            notChecked: [],
          },
        })}
        per="serving"
      />,
    );
    const fold = screen.getByText("Contains Cereals containing gluten, Milk (2)").closest("details")!;
    expect(fold.open).toBe(false);
    expect(fold.textContent).toContain("Butter, Cream");
    expect(fold.textContent).toContain("Checked, no allergens");
    expect(screen.getByText(/Check the label of the pack in your hands/)).toBeTruthy();
  });

  it("opens by itself and says 'Not fully checked' while an ingredient is not checked, never 'No allergens'", () => {
    render(
      <Labels
        labels={view({ notChecked: ["Sea salt"], detail: { contains: [], mayContain: [], none: ["Water"], notChecked: ["Sea salt"] } })}
        per="serving"
      />,
    );
    const fold = screen.getByText("Not fully checked").closest("details")!;
    expect(fold.open).toBe(true);
    expect(fold.textContent).toContain("Sea salt");
    expect(screen.queryByText("No allergens")).toBeNull();
  });

  it("says 'No allergens' only when everything was checked and has none", () => {
    render(<Labels labels={view({ detail: { contains: [], mayContain: [], none: ["Water"], notChecked: [] } })} per="serving" />);
    expect(screen.getByText("No allergens")).toBeTruthy();
  });

  it("is the old list while the display is off", () => {
    render(<Labels labels={view({ contains: ["milk"] })} per="serving" />);
    expect(screen.getByText("Contains")).toBeTruthy();
    expect(document.querySelector("details")).toBeNull();
  });
});

describe("the mark on a recipe line", () => {
  it("uses words and a shape for each of the four states", () => {
    render(
      <>
        <LineMark a={{ status: "contains", contains: ["milk", "eggs"], mayContain: [] }} />
        <LineMark a={{ status: "traces", contains: [], mayContain: ["nuts"] }} />
        <LineMark a={{ status: "none", contains: [], mayContain: [] }} />
        <LineMark a={{ status: "unchecked", contains: [], mayContain: [] }} />
      </>,
    );
    expect(screen.getByText("⚠ Milk, Eggs")).toBeTruthy();
    expect(screen.getByText("◇ May contain Tree nuts")).toBeTruthy();
    expect(screen.getByText("✓ No allergens")).toBeTruthy();
    expect(screen.getByText("? Not checked")).toBeTruthy();
  });
});
