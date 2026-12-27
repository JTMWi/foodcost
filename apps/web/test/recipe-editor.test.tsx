import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RecipeEditor } from "../src/screens/Recipes.tsx";
import { fakeServer } from "./server.ts";

/* The recipe form: what it asks before saving, what it sends, and where it puts what the server refuses. */
const ingredients = [
  { id: "flour", name: "Flour", category: null, archived: false },
  { id: "onion", name: "Onion", category: null, archived: false },
];
const recipes = [
  { id: "stock", name: "Stock", servings: 10, yield: { qty: 2.5, unit: "l" }, photo: null },
  { id: "roux", name: "Roux", servings: 1, yield: null, photo: null },
  { id: "soup", name: "Soup", servings: 2, yield: null, photo: null },
];
const soup = {
  id: "soup",
  name: "Soup",
  servings: 2,
  yield: { qty: 1.2, unit: "l" },
  steps: [{ text: "Simmer." }],
  photos: [],
  lines: [
    {
      id: "l1",
      name: "Stock",
      qty: 200,
      unit: "ml",
      ingredientId: null,
      groupId: null,
      subRecipeId: "stock",
      yieldPercent: null,
      note: null,
    },
    {
      id: "l2",
      name: "Onion",
      qty: 3,
      unit: "each",
      ingredientId: "onion",
      groupId: null,
      subRecipeId: null,
      yieldPercent: 90,
      note: null,
    },
  ],
};
const lists = {
  "GET /kitchen/ingredients": { body: ingredients },
  "GET /kitchen/recipes": { body: recipes },
  "GET /kitchen/recipes/soup": { body: soup },
};

const line = (n: number) => within(screen.getByRole("group", { name: `Line ${n}` }));
const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const choose = (select: HTMLElement, label: string) => {
  const option = within(select).getByRole("option", { name: label }) as HTMLOptionElement;
  fireEvent.change(select, { target: { value: option.value } });
};
const options = (select: HTMLElement) =>
  within(select)
    .getAllByRole("option")
    .map((o) => o.textContent);
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save recipe" }));
async function openEditor(id: string | null, go = vi.fn()) {
  render(<RecipeEditor id={id} go={go} />);
  // The lists of ingredients and recipes have arrived.
  await waitFor(() =>
    expect(within(line(1).getByLabelText("Ingredient or recipe")).queryByRole("option", { name: "Flour" })).not.toBeNull(),
  );
  return go;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("recipe form", () => {
  it("asks for what is missing and sends nothing", async () => {
    const server = fakeServer(lists);
    await openEditor(null);
    fill(screen.getByLabelText("Servings"), "0");
    fill(screen.getByLabelText("Makes in all (optional)"), "2.5");
    fill(line(1).getByLabelText("Quantity"), "500");
    save();
    expect(screen.getByText("Give the recipe a name.")).toBeTruthy();
    expect(screen.getByText("Enter how many servings it makes.")).toBeTruthy();
    expect(screen.getByText("Choose the unit for how much it makes.")).toBeTruthy();
    expect(line(1).getByText("Choose an ingredient or recipe.")).toBeTruthy();
    expect(server.calls.filter((c) => c.method !== "GET")).toEqual([]);

    // An ingredient without an amount.
    choose(line(1).getByLabelText("Ingredient or recipe"), "Flour");
    fill(line(1).getByLabelText("Quantity"), "");
    save();
    expect(line(1).getByText("Enter a quantity.")).toBeTruthy();
  });

  it("says an empty yield uses the ingredient's own, and sends no yield of its own then", async () => {
    const server = fakeServer({
      ...lists,
      "GET /kitchen/ingredients": {
        body: [...ingredients.slice(0, 1), { id: "onion", name: "Onion", category: null, archived: false, yieldPercent: 80 }],
      },
      "POST /kitchen/recipes": { status: 201, body: { id: "new1" } },
    });
    await openEditor(null);
    fill(screen.getByLabelText("Name"), "Rings");
    fill(screen.getByLabelText("Servings"), "2");
    choose(line(1).getByLabelText("Ingredient or recipe"), "Onion");
    fill(line(1).getByLabelText("Quantity"), "2");
    expect(
      line(1).getByText("Left empty, this line uses the ingredient's yield of 80%. Type a number to use another one here."),
    ).toBeTruthy();
    save();
    await waitFor(() => expect(server.sent("/kitchen/recipes").some((c) => c.method === "POST")).toBe(true));
    expect(server.sent("/kitchen/recipes").find((c) => c.method === "POST")!.body).toMatchObject({
      lines: [{ ingredientId: "onion", yieldPercent: null }],
    });
  });

  it("sends ingredients, a recipe by servings and a recipe by amount, and opens the saved recipe", async () => {
    const server = fakeServer({ ...lists, "POST /kitchen/recipes": { status: 201, body: { id: "new1" } } });
    const go = await openEditor(null);
    fill(screen.getByLabelText("Name"), "Onion soup");
    fill(screen.getByLabelText("Servings"), "6");
    fill(screen.getByLabelText("Makes in all (optional)"), "1,5");
    choose(screen.getByLabelText("Unit of what it makes"), "l");

    choose(line(1).getByLabelText("Ingredient or recipe"), "Onion");
    fill(line(1).getByLabelText("Quantity"), "3");
    choose(line(1).getByLabelText("Unit"), "pc.");
    fill(line(1).getByLabelText("Yield, % (optional)"), "90");

    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    choose(line(2).getByLabelText("Ingredient or recipe"), "Recipe: Stock");
    // Stock says it makes litres: servings, or any unit of volume. Never grams.
    expect(options(line(2).getByLabelText("Unit"))).toEqual([
      "servings",
      "ml",
      "cl",
      "dl",
      "l",
      "tsp",
      "tbsp",
      "cup",
      "fl oz",
      "pt",
      "qt",
      "gal",
    ]);
    expect(line(2).queryByLabelText("Yield, % (optional)")).toBeNull();
    choose(line(2).getByLabelText("Unit"), "ml");
    fill(line(2).getByLabelText("Quantity"), "200");

    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    choose(line(3).getByLabelText("Ingredient or recipe"), "Recipe: Roux");
    // Roux doesn't say how much it makes: servings only, so no unit to choose.
    expect(line(3).queryByLabelText("Unit")).toBeNull();
    fill(line(3).getByLabelText("Servings"), "2");

    // A line left empty is not sent.
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    save();
    await waitFor(() => expect(go).toHaveBeenCalledWith("recipes/new1"));
    expect(server.sent("/kitchen/recipes").find((c) => c.method === "POST")!.body).toEqual({
      name: "Onion soup",
      servings: 6,
      yield: { qty: 1.5, unit: "l" },
      lines: [
        { ingredientId: "onion", qty: 3, unit: "each", yieldPercent: 90 },
        { subRecipeId: "stock", qty: 200, unit: "ml" },
        { subRecipeId: "roux", qty: 2 },
      ],
      photos: [],
      steps: [],
    });
  });

  it("opens a recipe as it was saved, and goes back to grams when a recipe line becomes an ingredient", async () => {
    const server = fakeServer({ ...lists, "PUT /kitchen/recipes/soup": { body: {} } });
    const go = await openEditor("soup");
    await waitFor(() => expect((screen.getByLabelText("Name") as HTMLInputElement).value).toBe("Soup"));
    expect((screen.getByLabelText("Makes in all (optional)") as HTMLInputElement).value).toBe("1.2");
    expect((screen.getByLabelText("Unit of what it makes") as HTMLSelectElement).value).toBe("l");
    expect((line(1).getByLabelText("Unit") as HTMLSelectElement).value).toBe("ml");
    expect((line(1).getByLabelText("Quantity") as HTMLInputElement).value).toBe("200");
    expect((line(2).getByLabelText("Yield, % (optional)") as HTMLInputElement).value).toBe("90");
    // A recipe can't be put inside itself.
    expect(options(line(1).getByLabelText("Ingredient or recipe"))).not.toContain("Recipe: Soup");

    choose(line(1).getByLabelText("Ingredient or recipe"), "Flour");
    expect((line(1).getByLabelText("Unit") as HTMLSelectElement).value).toBe("g");
    // And clearing what it makes sends "not said".
    fill(screen.getByLabelText("Makes in all (optional)"), "");
    choose(screen.getByLabelText("Unit of what it makes"), "Not said");
    save();
    await waitFor(() => expect(go).toHaveBeenCalledWith("recipes/soup"));
    expect(server.sent("/kitchen/recipes/soup").find((c) => c.method === "PUT")!.body).toMatchObject({
      yield: null,
      lines: [
        { ingredientId: "flour", qty: 200, unit: "g", yieldPercent: null },
        { ingredientId: "onion", qty: 3, unit: "each", yieldPercent: 90 },
      ],
      steps: [{ text: "Simmer." }],
    });
  });

  it("keeps the hands-on and resting minutes of a step, and sends nothing for a step that has none", async () => {
    const server = fakeServer({ ...lists, "POST /kitchen/recipes": { status: 201, body: { id: "bread" } } });
    const go = await openEditor(null);
    fill(screen.getByLabelText("Name"), "Bread");
    choose(line(1).getByLabelText("Ingredient or recipe"), "Flour");
    fill(line(1).getByLabelText("Quantity"), "500");
    fireEvent.click(screen.getByRole("button", { name: "Add a step" }));
    fill(screen.getByLabelText("Step 1"), "Knead.");
    fill(screen.getByLabelText("Hands-on minutes, step 1"), "12");
    fill(screen.getByLabelText("Then rests (minutes), step 1"), "90");
    fireEvent.click(screen.getByRole("button", { name: "Add a step" }));
    fill(screen.getByLabelText("Step 2"), "Bake.");
    save();
    await waitFor(() => expect(go).toHaveBeenCalledWith("recipes/bread"));
    expect((server.sent("/kitchen/recipes").find((c) => c.method === "POST")!.body as { steps: unknown[] }).steps).toEqual([
      { text: "Knead.", handsOnMin: 12, restMin: 90 },
      { text: "Bake." },
    ]);
  });

  it("puts what the server refuses on the line or field it is about, counting the blank lines on screen", async () => {
    let refusal = { error: "Stock makes 2.5 l: choose a unit of that kind.", field: "lines.1.unit" };
    fakeServer({ ...lists, "POST /kitchen/recipes": () => ({ status: 400, body: refusal }) });
    const go = await openEditor(null);
    fill(screen.getByLabelText("Name"), "Soup two");
    choose(line(1).getByLabelText("Ingredient or recipe"), "Flour");
    fill(line(1).getByLabelText("Quantity"), "10");
    // Line 2 stays blank; the second line that is sent is line 3 on screen.
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    fireEvent.click(screen.getByRole("button", { name: "Add a line" }));
    choose(line(3).getByLabelText("Ingredient or recipe"), "Recipe: Stock");
    fill(line(3).getByLabelText("Servings"), "1");
    save();
    expect(await line(3).findByText("Stock makes 2.5 l: choose a unit of that kind.")).toBeTruthy();
    expect(go).not.toHaveBeenCalled();
    // The button works again after a refusal.
    expect(screen.getByRole("button", { name: "Save recipe" })).toBeTruthy();

    refusal = {
      error: "Soup uses this recipe by quantity (ml). Keep how much it makes in that kind of unit, or change it there first.",
      field: "yield.unit",
    };
    save();
    await screen.findByText(/Soup uses this recipe by quantity/);
    expect(screen.getByLabelText("Makes in all (optional)").getAttribute("aria-invalid")).toBe("true");

    refusal = { error: "You can't change recipes.", field: null as unknown as string };
    save();
    expect((await screen.findByRole("alert")).textContent).toContain("You can't change recipes.");
  });

  it("adds an ingredient by name from a line, with no price, and saves the recipe with it", async () => {
    const server = fakeServer({
      ...lists,
      "POST /kitchen/ingredients": { status: 201, body: { id: "saffron", batchId: "b1" } },
      "POST /kitchen/recipes": { status: 201, body: { id: "new2" } },
    });
    await openEditor(null);
    fill(screen.getByLabelText("Name"), "Paella");
    fireEvent.click(line(1).getByRole("button", { name: "Add a new ingredient" }));
    fill(line(1).getByLabelText("Name of the new ingredient"), "Saffron");
    fireEvent.click(line(1).getByRole("button", { name: "Add ingredient" }));
    await waitFor(() => expect((line(1).getByLabelText("Ingredient or recipe") as HTMLSelectElement).value).toBe("i:saffron"));
    expect(server.sent("/kitchen/ingredients").find((c) => c.method === "POST")!.body).toEqual({ name: "Saffron", kind: "food" });
    fill(line(1).getByLabelText("Quantity"), "1");
    save();
    await waitFor(() => expect(server.sent("/kitchen/recipes").filter((c) => c.method === "POST")).toHaveLength(1));
    const lines = (server.sent("/kitchen/recipes").find((c) => c.method === "POST")!.body as { lines: { ingredientId: string }[] }).lines;
    expect(lines[0]!.ingredientId).toBe("saffron");
  });

  it("shows no form and no Save button when the recipe could not be loaded, then loads on Try again", async () => {
    let attempt = 0;
    fakeServer({ ...lists, "GET /kitchen/recipes/soup": () => (attempt++ === 0 ? "no signal" : { body: soup }) });
    render(<RecipeEditor id="soup" go={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
    expect(screen.queryByRole("button", { name: "Save recipe" })).toBeNull();
    expect(screen.queryByLabelText("Name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(((await screen.findByLabelText("Name")) as HTMLInputElement).value).toBe("Soup");
    expect(screen.getByRole("button", { name: "Save recipe" })).toBeTruthy();
  });
});
