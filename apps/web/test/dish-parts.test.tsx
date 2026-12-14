import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { MenuDetail, MenuEditor } from "../src/screens/Menu.tsx";
import { fakeServer } from "./server.ts";

/* A part of a dish takes servings of a recipe, or a weight or volume of what the recipe makes. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const labels = { allergens: { contains: [], mayContain: [], notChecked: [], diet: {} }, incomplete: [], nutrition: null };
const settings = { targetPercent: 30, vat: { dine_in: 12, takeaway: 6, delivery: 6 }, pricesIncludeTax: true };
const recipes = [
  { id: "stew", name: "Bean stew", servings: 8, yield: { qty: 2, unit: "kg" }, photo: null },
  { id: "base", name: "Pizza base", servings: 4, yield: null, photo: null },
];
const unitsOffered = () => [...(screen.getByLabelText("Unit") as HTMLSelectElement).options].map((o) => o.textContent);

describe("a dish's part: servings or an amount of a recipe", () => {
  it("offers servings and the units of what the recipe makes, and sends the amount with its unit", async () => {
    rememberAccess("manager", ["menu.read", "menu.write"]);
    const server = fakeServer({
      "GET /kitchen/menu-settings": { body: settings },
      "GET /kitchen/ingredients": { body: [{ id: "salt", name: "Salt", kind: "food" }] },
      "GET /kitchen/recipes": { body: recipes },
      "POST /kitchen/menu": { status: 201, body: { id: "new" } },
    });
    render(<MenuEditor id={null} go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Stew, small" } });
    await screen.findByRole("option", { name: "Recipe: Bean stew" });

    // A recipe starts in servings. "Makes 2 kg": weights are offered, volumes and pieces are not.
    fireEvent.change(screen.getByLabelText("Recipe or ingredient"), { target: { value: "r:stew" } });
    expect(screen.getByLabelText("Servings")).toBeTruthy();
    expect(unitsOffered()).toEqual(["servings", "g", "kg", "oz", "lb"]);
    fireEvent.change(screen.getByLabelText("Unit"), { target: { value: "g" } });
    fireEvent.change(screen.getByLabelText("Amount"), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save dish" }));
    await waitFor(() => expect(server.sent("/kitchen/menu")).toHaveLength(1));
    expect(server.sent("/kitchen/menu")[0]!.body).toMatchObject({ components: [{ recipeId: "stew", qty: 150, unit: "g" }] });
  });

  it("offers only servings for a recipe that does not say how much it makes, says why, and sends servings without a unit", async () => {
    rememberAccess("manager", ["menu.read", "menu.write"]);
    const server = fakeServer({
      "GET /kitchen/menu-settings": { body: settings },
      "GET /kitchen/ingredients": { body: [{ id: "salt", name: "Salt", kind: "food" }] },
      "GET /kitchen/recipes": { body: recipes },
      "POST /kitchen/menu": { status: 201, body: { id: "new" } },
    });
    render(<MenuEditor id={null} go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Plain base" } });
    await screen.findByRole("option", { name: "Recipe: Pizza base" });
    fireEvent.change(screen.getByLabelText("Recipe or ingredient"), { target: { value: "r:base" } });
    expect(unitsOffered()).toEqual(["servings"]);
    expect(screen.getByText(/first say on the recipe how much it makes/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Servings"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Save dish" }));
    await waitFor(() => expect(server.sent("/kitchen/menu")).toHaveLength(1));
    expect(server.sent("/kitchen/menu")[0]!.body).toMatchObject({ components: [{ recipeId: "base", qty: 2 }] });
    expect((server.sent("/kitchen/menu")[0]!.body as { components: object[] }).components[0]).not.toHaveProperty("unit");
    // Back to an ingredient: grams again, with every unit.
    fireEvent.change(screen.getByLabelText("Recipe or ingredient"), { target: { value: "i:salt" } });
    expect((screen.getByLabelText("Unit") as HTMLSelectElement).value).toBe("g");
    expect(unitsOffered().length).toBeGreaterThan(10);
  });

  it("opens a saved dish with its amount and unit, and the dish's page says how many servings that is", async () => {
    rememberAccess("manager", ["menu.read", "menu.write"]);
    const dish = {
      id: "m1",
      name: "Stew, small",
      category: null,
      stationId: null,
      customerDescription: null,
      hidden: false,
      soldOut: false,
      ownTargetPercent: null,
      targetPercent: 30,
      components: [
        { id: "c1", recipeId: "stew", ingredientId: null, name: "Bean stew", qty: 150, unit: "g", servings: 0.6 },
        { id: "c2", recipeId: "base", ingredientId: null, name: "Pizza base", qty: 1, unit: "serving" },
      ],
      labels,
    };
    fakeServer({
      "GET /kitchen/menu-settings": { body: settings },
      "GET /kitchen/menu/m1": { body: dish },
      "GET /kitchen/ingredients": { body: [] },
      "GET /kitchen/recipes": { body: recipes },
    });
    render(<MenuDetail id="m1" currency="EUR" role="manager" go={() => {}} />);
    const line = (await screen.findByText("150 g Bean stew")).closest(".fc-line")!;
    expect(line.textContent).toContain("That is 0.6 servings");
    expect(screen.getByText("1 serving Pizza base")).toBeTruthy();
    cleanup();

    render(<MenuEditor id="m1" go={() => {}} />);
    const amount = (await screen.findByLabelText("Amount")) as HTMLInputElement;
    expect(amount.value).toBe("150");
    expect((screen.getAllByLabelText("Unit")[0] as HTMLSelectElement).value).toBe("g");
    expect((screen.getAllByLabelText("Unit")[1] as HTMLSelectElement).value).toBe("serving");
  });
});
