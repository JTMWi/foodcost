import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecipeDetail } from "../src/screens/Recipes.tsx";
import { MenuDetail } from "../src/screens/Menu.tsx";
import { fakeServer } from "./server.ts";

/* Ticks on a recipe's lines and steps stay on this phone; "Keep screen on" asks the browser for a wake lock. */
const soup = {
  id: "soup",
  name: "Soup",
  servings: 4,
  yield: null,
  steps: [{ text: "Simmer for an hour" }],
  photos: [],
  labels: {
    allergens: { contains: [], mayContain: [], notChecked: [], diet: { vegan: null, vegetarian: null } },
    nutrition: null,
    incomplete: [],
  },
  totals: null,
  lines: [
    { id: "a", name: "Carrot", qty: 600, unit: "g", ingredientId: "c", groupId: null, subRecipeId: null, yieldPercent: null, note: null },
  ],
};

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("cooking on the recipe page", () => {
  it("ticks a line and remembers it", async () => {
    fakeServer({ "GET /kitchen/recipes/soup": { body: soup } });
    const first = render(<RecipeDetail id="soup" currency="EUR" role="owner" go={() => {}} />);
    const box = await screen.findByRole("checkbox", { name: /Carrot/, hidden: true });
    fireEvent.click(box);
    expect((screen.getByRole("checkbox", { name: /Carrot/, hidden: true }) as HTMLInputElement).checked).toBe(true);
    first.unmount();
    render(<RecipeDetail id="soup" currency="EUR" role="owner" go={() => {}} />);
    expect(((await screen.findByRole("checkbox", { name: /Carrot/, hidden: true })) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear ticks" }));
    expect((screen.getByRole("checkbox", { name: /Carrot/, hidden: true }) as HTMLInputElement).checked).toBe(false);
  });

  it("asks for a wake lock and lets it go", async () => {
    const release = vi.fn(() => Promise.resolve());
    const request = vi.fn(() => Promise.resolve({ release }));
    vi.stubGlobal("navigator", { ...navigator, wakeLock: { request } });
    fakeServer({ "GET /kitchen/recipes/soup": { body: soup } });
    const view = render(<RecipeDetail id="soup" currency="EUR" role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Keep screen on" }));
    await waitFor(() => expect(request).toHaveBeenCalledWith("screen"));
    fireEvent.click(screen.getByRole("button", { name: "Screen stays on" }));
    await waitFor(() => expect(release).toHaveBeenCalled());
    view.unmount();
  });

  it("shows no switch where the browser cannot do it", async () => {
    fakeServer({ "GET /kitchen/recipes/soup": { body: soup } });
    render(<RecipeDetail id="soup" currency="EUR" role="owner" go={() => {}} />);
    await screen.findByText("Soup");
    expect(screen.queryByRole("button", { name: "Keep screen on" })).toBeNull();
  });

  it("ticks the parts of a dish and remembers them", async () => {
    const labels = { allergens: { contains: [], mayContain: [], notChecked: [], diet: {} }, incomplete: [], nutrition: null };
    const dish = {
      id: "m1",
      name: "Stew plate",
      category: "Mains",
      stationId: null,
      hidden: false,
      soldOut: false,
      ownTargetPercent: null,
      targetPercent: 30,
      components: [{ id: "c1", recipeId: null, ingredientId: "bread", name: "Bread", qty: 2, unit: "g" }],
      labels,
    };
    fakeServer({ "GET /kitchen/menu/m1": { body: dish } });
    const first = render(<MenuDetail id="m1" currency="EUR" role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: /Bread/, hidden: true }));
    first.unmount();
    render(<MenuDetail id="m1" currency="EUR" role="owner" go={() => {}} />);
    expect(((await screen.findByRole("checkbox", { name: /Bread/, hidden: true })) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Clear ticks" }));
    expect((screen.getByRole("checkbox", { name: /Bread/, hidden: true }) as HTMLInputElement).checked).toBe(false);
  });
});
