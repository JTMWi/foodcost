import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GapIcons, IngredientFold, Labels, type LabelView } from "../src/screens/Labels.tsx";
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

describe("when nothing is checked yet", () => {
  const three = [row("i1", "Salt", true, "data"), row("i2", "Egg", true, null), row("i3", "Oil", true, "data")];

  it("says so once, and lists the ingredients only after Check them now", () => {
    const go = vi.fn();
    render(<Labels labels={view({ notChecked: ["Salt", "Egg", "Oil"] }, three)} per="serving" go={go} count={3} />);
    expect(screen.getByText("None of the 3 ingredients has been checked for allergens.")).toBeTruthy();
    expect(screen.queryByRole("listitem")).toBeNull();
    expect(screen.queryByText("Ingredients with gaps")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Check them now" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(screen.queryByText(/None of the 3 ingredients/)).toBeNull();
    fireEvent.click(screen.getByRole("link", { name: "Fix Egg" }));
    expect(go).toHaveBeenCalledWith("prices/i2");
  });

  it("keeps the list as it was once some ingredient is checked", () => {
    // Four ingredients, three of them not checked: the list, folded, and no single line.
    render(<Labels labels={view({ notChecked: ["Salt", "Egg", "Oil"] }, three)} per="serving" count={4} />);
    expect(screen.queryByText(/has been checked for allergens/)).toBeNull();
    expect(screen.getByText("Ingredients with gaps")).toBeTruthy();
    // A gap in nutrition alone is not "not checked".
    cleanup();
    render(<Labels labels={view({}, [row("i1", "Salt", false, "data")])} per="serving" count={1} />);
    expect(screen.queryByText(/has not been checked/)).toBeNull();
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

describe("the folded ingredient list", () => {
  const lines = (showNutrition: boolean) => (
    <ul>
      <li>
        Salt <GapIcons gaps={{ allergens: true, nutrition: true }} nutrition={showNutrition} />
      </li>
      <li>
        Egg <GapIcons gaps={{ allergens: false, nutrition: false }} nutrition={showNutrition} />
      </li>
    </ul>
  );

  it("is folded, and highlighted with words while a line lacks information", () => {
    const { container } = render(
      <IngredientFold
        title="2 ingredients"
        gaps={[
          { allergens: true, nutrition: true },
          { allergens: false, nutrition: false },
        ]}
      >
        {lines}
      </IngredientFold>,
    );
    const fold = container.querySelector("details")!;
    expect(fold.open).toBe(false);
    expect(fold.className).toContain("fc-fold--gaps");
    expect(within(fold.querySelector("summary")!).getByText("⚠ Allergens not checked · ▤ Nutrition information missing")).toBeTruthy();
    // One icon per kind on the line that lacks both, none on the line that lacks nothing.
    expect(screen.getAllByRole("img").map((i) => i.getAttribute("aria-label"))).toEqual([
      "Allergens not checked",
      "Nutrition information missing",
    ]);
  });

  it("is plain when nothing is missing", () => {
    const { container } = render(
      <IngredientFold title="1 ingredient" gaps={[{ allergens: false, nutrition: false }, undefined]}>
        {() => <p>Egg</p>}
      </IngredientFold>,
    );
    const fold = container.querySelector("details")!;
    expect(fold.open).toBe(false);
    expect(fold.className).not.toContain("fc-fold--gaps");
    expect(screen.queryByText(/not checked|missing/)).toBeNull();
  });

  it("says nothing about nutrition to someone who chose not to see it", async () => {
    fakeServer({ "GET /kitchen/person-settings": { body: { canChoose: true, showNutrition: false, effective: false } } });
    const { container } = render(
      <IngredientFold title="2 ingredients" gaps={[{ allergens: false, nutrition: true }]}>
        {lines}
      </IngredientFold>,
    );
    // Before the answer the list is highlighted for the missing nutrition; once it is known, no more.
    expect(container.querySelector("details")!.className).toContain("fc-fold--gaps");
    await waitFor(() => expect(container.querySelector("details")!.className).not.toContain("fc-fold--gaps"));
    expect(screen.getAllByRole("img").map((i) => i.getAttribute("aria-label"))).toEqual(["Allergens not checked"]);
  });
});
