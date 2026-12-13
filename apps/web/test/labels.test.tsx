import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Labels, type LabelView } from "../src/screens/Labels.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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
    expect(screen.getByText("No allergens")).toBeTruthy();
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

describe("saying an unchecked ingredient contains none (ADR 0028)", () => {
  const detail = { contains: [], mayContain: [], none: [], notChecked: ["Pepper", "Salt"] };
  const labels = view({ notChecked: ["Pepper", "Salt"], detail }, [row("i1", "Pepper", true, null), row("i2", "Salt", true, null)]);

  it("offers it for an ingredient nobody proposed, sends only the note, and then says it waits", async () => {
    const server = fakeServer({
      "GET /kitchen/person-settings": { body: { canChoose: false, showNutrition: null, effective: true } },
      "GET /kitchen/ingredients": {
        body: [
          { id: "i2", proposal: { by: "Sam", at: 1 } },
          { id: "i1", proposal: null },
        ],
      },
      "POST /kitchen/ingredients/i1/allergen-proposal": { status: 201, body: {} },
    });
    render(<Labels labels={labels} per="portion" role="cook" />);
    // Salt was proposed before: it says so and has no button.
    await screen.findByRole("button", { name: "I checked the label: Pepper contains none" });
    expect(screen.queryByRole("button", { name: /Salt contains none/ })).toBeNull();
    expect(screen.getAllByText("Waiting for a manager to confirm")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "I checked the label: Pepper contains none" }));
    await waitFor(() => expect(screen.getAllByText("Waiting for a manager to confirm")).toHaveLength(2));
    expect(server.sent("/kitchen/ingredients/i1/allergen-proposal")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Pepper contains none/ })).toBeNull();
  });

  it("offers nothing while the display is off, or to someone who may not write recipes", () => {
    fakeServer({ "GET /kitchen/person-settings": { body: { canChoose: false, showNutrition: null, effective: true } } });
    render(<Labels labels={view({ notChecked: ["Pepper"] }, [row("i1", "Pepper", true, null)])} per="portion" role="cook" />);
    expect(screen.queryByRole("button", { name: /contains none/ })).toBeNull();
    cleanup();
    render(<Labels labels={labels} per="portion" role="viewer" />);
    expect(screen.queryByRole("button", { name: /contains none/ })).toBeNull();
  });
});
