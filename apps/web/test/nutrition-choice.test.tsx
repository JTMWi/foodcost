import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Labels, type LabelView } from "../src/screens/Labels.tsx";
import { NutritionChoice } from "../src/personal.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* ADR 0028: each person decides for themselves whether nutrition is drawn; allergens are never part of that choice. */
const labels: LabelView = {
  allergens: { contains: ["milk"], mayContain: [], notChecked: [], diet: { vegetarian: null, vegan: null } },
  incomplete: [
    { id: "i1", name: "Salt", recipe: false, allergens: true, nutrition: "data" },
    { id: "i2", name: "Oil", recipe: false, allergens: false, nutrition: "data" },
  ],
  nutrition: { values: { energyKcal: 120 }, partial: [], grams: 200 },
};
const NUTRITION = /Nutrition per serving/;

describe("nutrition on a recipe", () => {
  it("is drawn as before while the choice is not offered", async () => {
    fakeServer({ "GET /kitchen/person-settings": { body: { canChoose: false, showNutrition: null, effective: true } } });
    render(<Labels labels={labels} per="serving" />);
    expect(await screen.findByText(NUTRITION)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /nutrition/i })).toBeNull();
  });

  it("is left out for a cook who has not chosen, with its gaps, and the allergens stay", async () => {
    fakeServer({ "GET /kitchen/person-settings": { body: { canChoose: true, showNutrition: null, effective: false } } });
    render(<Labels labels={labels} per="serving" />);
    expect(await screen.findByRole("button", { name: "Show nutrition" })).toBeTruthy();
    expect(screen.queryByText(NUTRITION)).toBeNull();
    expect(screen.getByText("Milk")).toBeTruthy();
    // Only the allergen gap is left, without its nutrition tag; the ingredient that lacks only nutrition is not listed.
    expect(screen.getByText("⚠ Allergens not checked")).toBeTruthy();
    expect(screen.queryByText(/Nutrition missing:/)).toBeNull();
    expect(screen.queryByText("Oil")).toBeNull();
  });

  it("shows it after one tap, remembers the choice on the server, and can hide it again", async () => {
    const server = fakeServer({
      "GET /kitchen/person-settings": { body: { canChoose: true, showNutrition: null, effective: false } },
      "PUT /kitchen/person-settings": (call) => {
        const v = (call.body as { showNutrition: boolean }).showNutrition;
        return { body: { canChoose: true, showNutrition: v, effective: v } };
      },
    });
    render(<Labels labels={labels} per="serving" />);
    fireEvent.click(await screen.findByRole("button", { name: "Show nutrition" }));
    expect(await screen.findByText(NUTRITION)).toBeTruthy();
    expect(server.sent("/kitchen/person-settings").at(-1)!.body).toEqual({ showNutrition: true });
    fireEvent.click(screen.getByRole("button", { name: "Hide nutrition" }));
    await screen.findByRole("button", { name: "Show nutrition" });
    expect(screen.queryByText(NUTRITION)).toBeNull();
    expect(server.sent("/kitchen/person-settings").at(-1)!.body).toEqual({ showNutrition: false });
  });
});

describe("the choice among personal settings", () => {
  it("is not there while the choice is not offered", async () => {
    fakeServer({ "GET /kitchen/person-settings": { body: { canChoose: false, showNutrition: null, effective: true } } });
    render(<NutritionChoice />);
    await Promise.resolve();
    expect(screen.queryByLabelText("Nutrition")).toBeNull();
  });

  it("offers the role's usual, always, or never, and sends null for the usual", async () => {
    const server = fakeServer({
      "GET /kitchen/person-settings": { body: { canChoose: true, showNutrition: true, effective: true } },
      "PUT /kitchen/person-settings": (call) => {
        const v = (call.body as { showNutrition: boolean | null }).showNutrition;
        return { body: { canChoose: true, showNutrition: v, effective: v ?? false } };
      },
    });
    render(<NutritionChoice />);
    const select = (await screen.findByLabelText("Nutrition")) as HTMLSelectElement;
    expect(select.value).toBe("show");
    fireEvent.change(select, { target: { value: "usual" } });
    await screen.findByText("As usual for my role");
    expect(server.sent("/kitchen/person-settings").at(-1)!.body).toEqual({ showNutrition: null });
    fireEvent.change(select, { target: { value: "hide" } });
    await vi.waitFor(() => expect(server.sent("/kitchen/person-settings").at(-1)!.body).toEqual({ showNutrition: false }));
    expect(screen.getByText(/Allergens are always shown/)).toBeTruthy();
  });
});
