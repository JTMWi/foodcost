import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AllergenList } from "../src/screens/AllergenList.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ADR 0028, phase 4: the list of every ingredient with its allergen status. */
const ing = (id: string, name: string, allergens: unknown, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  category: null,
  groupId: null,
  kind: "food",
  allergens,
  nutrition: null,
  ...extra,
});
const list = [
  ing(
    "a",
    "Butter",
    { contains: ["milk"], mayContain: [], diet: { vegetarian: true, vegan: false } },
    {
      allergenCheck: { by: "Sam", at: Date.UTC(2026, 11, 1), source: "Open Food Facts, accepted", recheckAt: null },
      nutrition: { energyKcal: 717 },
    },
  ),
  ing(
    "b",
    "Rice",
    { contains: [], mayContain: [], diet: { vegetarian: null, vegan: null } },
    {
      allergenCheck: { by: "Sam", at: Date.UTC(2026, 11, 2), source: null, recheckAt: null },
    },
  ),
  ing("c", "Mystery sauce", null, { proposal: { by: "Sam", at: 7 } }),
  ing(
    "d",
    "Flour",
    { contains: ["gluten"], mayContain: [], diet: { vegetarian: null, vegan: null } },
    {
      allergenCheck: { by: null, at: null, source: null, recheckAt: 5 },
    },
  ),
];
const server = () =>
  fakeServer({
    "GET /kitchen/ingredients": { body: list },
    "GET /kitchen/person-settings": { body: { canChoose: true, showNutrition: null, effective: false } },
  });

describe("the allergen list", () => {
  it("says what each ingredient's status is, and never calls an unchecked one free", async () => {
    server();
    render(<AllergenList role="manager" go={() => {}} />);
    expect(await screen.findByText("Butter")).toBeTruthy();
    expect(screen.getByText("⚠ Milk")).toBeTruthy();
    expect(screen.getByText("✓ No allergens")).toBeTruthy();
    expect(screen.getByText("? Not checked", { selector: ".fc-line__value" })).toBeTruthy();
    expect(screen.getByText(/One ingredient has not been checked yet/)).toBeTruthy();
    expect(screen.getByText(/Based on the information that was entered/)).toBeTruthy();
    // Source of an accepted Open Food Facts list is credited.
    expect(screen.getByText(/openfoodfacts\.org/)).toBeTruthy();
  });

  it("shows a note that someone says an unchecked ingredient contains none, which stays not checked", async () => {
    server();
    render(<AllergenList role="manager" go={() => {}} />);
    await screen.findByText("Butter");
    expect(screen.getByText(/Sam says it contains none, not confirmed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "To confirm" }));
    expect(screen.getByText("Mystery sauce")).toBeTruthy();
    expect(screen.queryByText("Butter")).toBeNull();
    expect(screen.getByText("? Not checked", { selector: ".fc-line__value" })).toBeTruthy();
  });

  it("filters by status and by allergen; checked-without leaves out what nobody checked", async () => {
    server();
    render(<AllergenList role="manager" go={() => {}} />);
    await screen.findByText("Butter");
    fireEvent.click(screen.getByRole("button", { name: "Not checked" }));
    expect(screen.getByText("Mystery sauce")).toBeTruthy();
    expect(screen.queryByText("Rice")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Checked, without" }));
    fireEvent.change(screen.getByLabelText("Allergen"), { target: { value: "milk" } });
    expect(screen.getByText("Rice")).toBeTruthy();
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.queryByText("Butter")).toBeNull();
    expect(screen.queryByText("Mystery sauce")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "To re-check" }));
    expect(screen.getByText("Flour")).toBeTruthy();
    expect(screen.queryByText("Rice")).toBeNull();
  });

  it("shows nutrition only when the person's choice says so", async () => {
    server();
    const { unmount } = render(<AllergenList role="cook" go={() => {}} />);
    await screen.findByText("Butter");
    expect(screen.queryByText(/717/)).toBeNull();
    unmount();
    fakeServer({
      "GET /kitchen/ingredients": { body: list },
      "GET /kitchen/person-settings": { body: { canChoose: true, showNutrition: true, effective: true } },
    });
    render(<AllergenList role="cook" go={() => {}} />);
    expect(await screen.findByText(/717 kcal per 100 g/)).toBeTruthy();
  });

  it("offers editing and the file only to those who may", async () => {
    server();
    const { unmount } = render(<AllergenList role="manager" go={() => {}} />);
    await screen.findByText("Butter");
    expect(document.querySelector('a[href="#prices/a"]')).toBeTruthy();
    expect(document.querySelector('a[href^="/api/kitchen/reports/allergens"]')).toBeTruthy();
    unmount();
    server();
    render(<AllergenList role="cook" go={() => {}} />);
    await screen.findByText("Butter");
    expect(document.querySelector('a[href="#prices/a"]')).toBeNull();
    expect(document.querySelector('a[href^="/api/kitchen/reports/allergens"]')).toBeNull();
  });
});
