import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Labels, type LabelView } from "../src/screens/Labels.tsx";

afterEach(cleanup);

const view = (over: Partial<LabelView["allergens"]> = {}, incomplete: LabelView["incomplete"] = []): LabelView => ({
  allergens: { contains: [], mayContain: [], notChecked: [], diet: { vegetarian: null, vegan: null }, ...over },
  incomplete,
  nutrition: { values: { energyKcal: 100 }, partial: [], grams: 200 },
});
const row = (id: string, name: string, allergens: boolean, nutrition: string | null) => ({ id, name, recipe: false, allergens, nutrition });

describe("allergens and nutrition on a dish", () => {
  it("never reads as none while an ingredient is not checked", () => {
    render(<Labels labels={view({ notChecked: ["Soy sauce"] }, [row("i1", "Soy sauce", true, null)])} per="portion" />);
    expect(screen.getByText("Not known yet")).toBeTruthy();
    expect(screen.queryByText(/none/i)).toBeNull();
  });

  it("says none of the 14 only when everything was checked, and shows no list of gaps", () => {
    render(<Labels labels={view()} per="portion" />);
    expect(screen.getByText("None of the 14")).toBeTruthy();
    expect(screen.queryByText("Ingredients with gaps")).toBeNull();
  });

  it("shows each ingredient once, with a tag for each kind of gap, and links to fix it", () => {
    const go = vi.fn();
    const incomplete = [
      row("i1", "Salt", true, "density"),
      row("i2", "Ginger", false, "piece"),
      row("i3", "Egg", true, null),
      row("i4", "Oil", false, "data"),
    ];
    render(<Labels labels={view({ notChecked: ["Salt", "Egg"] }, incomplete)} per="portion" go={go} />);
    expect(screen.getAllByRole("listitem")).toHaveLength(4);
    const salt = within(screen.getByRole("link", { name: "Fix Salt" }).closest("li")!);
    expect(salt.getByText("⚠ Allergens not checked")).toBeTruthy();
    expect(salt.getByText("▤ Nutrition missing: Needs grams per ml")).toBeTruthy();
    const ginger = within(screen.getByRole("link", { name: "Fix Ginger" }).closest("li")!);
    expect(ginger.queryByText(/Allergens not checked/)).toBeNull();
    expect(ginger.getByText("▤ Nutrition missing: Needs grams per piece")).toBeTruthy();
    const egg = within(screen.getByRole("link", { name: "Fix Egg" }).closest("li")!);
    expect(egg.queryByText(/Nutrition missing/)).toBeNull();
    expect(screen.getByText("▤ Nutrition missing: No nutrition data")).toBeTruthy();
    fireEvent.click(screen.getByRole("link", { name: "Fix Ginger" }));
    expect(go).toHaveBeenCalledWith("prices/i2");
  });
});
