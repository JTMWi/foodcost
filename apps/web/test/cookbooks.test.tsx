import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RecipeList } from "../src/screens/Recipes.tsx";
import { ManageCookbooks, RecipeCookbooks } from "../src/screens/Cookbooks.tsx";
import { fakeServer } from "./server.ts";

/* Cookbooks: chips filter the Recipes list, a recipe is put on them from its page, and they are managed on their own page. */
afterEach(cleanup);

const recipes = [
  { id: "stew", name: "Beef stew", servings: 4, yield: null, photo: null },
  { id: "soup", name: "Leek soup", servings: 4, yield: null, photo: null },
  { id: "tart", name: "Apple tart", servings: 8, yield: null, photo: null },
];
const books = [
  { id: "beef", name: "Beef", recipeIds: ["stew"] },
  { id: "soups", name: "Soups", recipeIds: ["soup"] },
];

describe("cookbook chips on the Recipes list", () => {
  it("filters by a cookbook, and by none", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: recipes }, "GET /kitchen/cookbooks": { body: books } });
    render(<RecipeList currency="EUR" role="manager" go={() => {}} />);
    await screen.findByText("Beef stew");
    fireEvent.click(await screen.findByRole("button", { name: "Soups" }));
    expect(screen.queryByText("Beef stew")).toBeNull();
    expect(screen.getByText("Leek soup")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "No cookbook" }));
    expect(screen.getByText("Apple tart")).toBeTruthy();
    expect(screen.queryByText("Leek soup")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    expect(screen.getByText("Leek soup")).toBeTruthy();
  });

  it("shows no chips while there are no cookbooks", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: recipes }, "GET /kitchen/cookbooks": { body: [] } });
    render(<RecipeList currency="EUR" role="manager" go={() => {}} />);
    await screen.findByText("Beef stew");
    expect(screen.queryByRole("button", { name: "No cookbook" })).toBeNull();
  });
});

describe("a recipe's cookbooks", () => {
  it("puts the recipe on a cookbook with one tap and sends the whole list", async () => {
    const server = fakeServer({
      "GET /kitchen/cookbooks": { body: books },
      "PUT /kitchen/recipes/stew/cookbooks": { body: { batchId: "b1" } },
    });
    render(<RecipeCookbooks recipeId="stew" role="owner" />);
    fireEvent.click(await screen.findByRole("button", { name: "Soups" }));
    await waitFor(() => expect(server.sent("/kitchen/recipes/stew/cookbooks")).toHaveLength(1));
    expect(server.sent("/kitchen/recipes/stew/cookbooks")[0]!.body).toEqual({ cookbookIds: ["beef", "soups"] });
  });
});

describe("managing cookbooks", () => {
  it("moves a cookbook down by sending the new order", async () => {
    const server = fakeServer({ "GET /kitchen/cookbooks": { body: books }, "PUT /kitchen/cookbooks/order": { body: { batchId: "b2" } } });
    render(<ManageCookbooks role="owner" go={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Move Beef down" }));
    await waitFor(() => expect(server.sent("/kitchen/cookbooks/order")).toHaveLength(1));
    expect(server.sent("/kitchen/cookbooks/order")[0]!.body).toEqual({ ids: ["soups", "beef"] });
  });
});

describe("cookbooks for a cook", () => {
  it("shows the chips but no way to manage them or to put a recipe on one", async () => {
    fakeServer({ "GET /kitchen/recipes": { body: recipes }, "GET /kitchen/cookbooks": { body: books } });
    render(<RecipeList currency="EUR" role="cook" go={() => {}} />);
    await screen.findByText("Beef stew");
    expect(await screen.findByRole("button", { name: "Soups" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Manage cookbooks" })).toBeNull();
  });

  it("shows a cook only the cookbooks a recipe is on, as words", async () => {
    fakeServer({ "GET /kitchen/cookbooks": { body: books } });
    render(<RecipeCookbooks recipeId="stew" role="cook" />);
    expect(await screen.findByText("In: Beef")).toBeTruthy();
    expect(screen.queryByLabelText("New cookbook")).toBeNull();
  });
});
