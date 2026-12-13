import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ImportScreen } from "../src/screens/Import.tsx";
import { fakeServer } from "./server.ts";

/* Importing a recipe: the waiting read from its steps is shown to be checked, and only what the person leaves is saved. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const draft = {
  source: { type: "url", ref: "https://x.test/f", url: "https://x.test/f" },
  name: "Focaccia",
  servings: 8,
  lines: [
    {
      text: "500 g flour",
      qty: 500,
      unit: "g",
      use: { id: "flour", name: "Flour", kind: "ingredient" },
      newName: "",
      from: "flour",
      match: "exact",
      candidates: [],
      note: "",
      approx: false,
    },
  ],
  steps: ["Mix the dough.", "Cover and let rest for 90 minutes.", "Bake for 25 minutes."],
  stepWaits: [null, { restMin: 90, phrase: "let rest for 90 minutes" }, { restMin: 25, phrase: "Bake for 25 minutes" }],
  times: { prepMin: 20, cookMin: 25, totalMin: 180, waitingMin: 135 },
  nutrition: null,
  description: "",
  alreadyImported: null,
};

describe("times when importing a recipe", () => {
  it("fills in the guesses with their words, says what the page states, and sends what is left after the person's changes", async () => {
    const server = fakeServer({
      "GET /kitchen/import/settings": { body: { mealie: { url: "", tokenSet: false, configured: false }, learned: 0, editable: false } },
      "GET /kitchen/ingredients": { body: [{ id: "flour", name: "Flour" }] },
      "POST /kitchen/import/preview": { body: { drafts: [draft], errors: [] } },
      "POST /kitchen/import/commit": { body: { recipes: [{ id: "r1", name: "Focaccia" }], newIngredients: [], batchId: "b1" } },
    });
    render(<ImportScreen go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText(/Web addresses of recipe pages/), { target: { value: "https://x.test/f" } });
    fireEvent.click(screen.getByRole("button", { name: "Read recipes" }));
    expect(
      await screen.findByText("The page says: 20 min to prepare, 25 min to cook, 180 min in all. That leaves about 135 min of waiting."),
    ).toBeTruthy();
    // The guesses are in the boxes, with the words they came from.
    expect((screen.getByLabelText("Then waits (minutes), step 2") as HTMLInputElement).value).toBe("90");
    expect((screen.getByLabelText("Then waits (minutes), step 3") as HTMLInputElement).value).toBe("25");
    expect((screen.getByLabelText("Then waits (minutes), step 1") as HTMLInputElement).value).toBe("");
    expect(screen.getByText("Guessed from “let rest for 90 minutes”. Change or clear it.")).toBeTruthy();
    // The person types the hands-on time of step 1, corrects step 2 and clears the baking guess.
    fireEvent.change(screen.getByLabelText("Hands-on minutes, step 1"), { target: { value: "15" } });
    fireEvent.change(screen.getByLabelText("Then waits (minutes), step 2"), { target: { value: "60" } });
    fireEvent.change(screen.getByLabelText("Then waits (minutes), step 3"), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 1 recipe" }));
    await waitFor(() => expect(server.sent("/kitchen/import/commit")).toHaveLength(1));
    const sent = server.sent("/kitchen/import/commit")[0]!.body as { drafts: { stepTimes: unknown[] }[] };
    expect(sent.drafts[0]!.stepTimes).toEqual([{ handsOnMin: 15 }, { restMin: 60 }, {}]);
  });
});

describe("reading recipes from Mealie", () => {
  it("checks the connection first, shows how many recipes are read, and goes on to the check screen at 100%", async () => {
    const server = fakeServer({
      "GET /kitchen/import/settings": {
        body: { mealie: { url: "http://m.test", tokenSet: true, configured: true }, learned: 0, editable: true },
      },
      "GET /kitchen/ingredients": { body: [{ id: "flour", name: "Flour" }] },
      "GET /kitchen/import/mealie/recipes": {
        body: [
          { id: "a", slug: "focaccia", name: "Focaccia", tags: [], imported: false },
          { id: "b", slug: "bread", name: "Bread", tags: [], imported: false },
        ],
      },
      "POST /kitchen/import/mealie/test": { body: { ok: true, version: "2.1", user: "john", ms: 5 } },
      "POST /kitchen/import/preview": { body: { drafts: [draft], errors: [] } },
    });
    render(<ImportScreen go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show my Mealie recipes" }));
    fireEvent.click(await screen.findByLabelText("Focaccia"));
    fireEvent.click(screen.getByLabelText("Bread"));
    fireEvent.click(screen.getByRole("button", { name: "Read recipes" }));
    await waitFor(() => expect(server.sent("/kitchen/import/preview")).toHaveLength(2));
    expect(server.sent("/kitchen/import/preview").map((s) => (s.body as { mealie: string[] }).mealie)).toEqual(
      expect.arrayContaining([["focaccia"], ["bread"]]),
    );
    expect(server.sent("/kitchen/import/mealie/test")).toHaveLength(1);
    // At 100% the screen moves on to checking the recipes.
    expect(await screen.findByRole("button", { name: "Save 2 recipes" })).toBeTruthy();
  });

  it("stops with the reason when Mealie can't be reached, and the button works again", async () => {
    const server = fakeServer({
      "GET /kitchen/import/settings": {
        body: { mealie: { url: "http://m.test", tokenSet: true, configured: true }, learned: 0, editable: true },
      },
      "GET /kitchen/ingredients": { body: [] },
      "GET /kitchen/import/mealie/recipes": { body: [{ id: "a", slug: "focaccia", name: "Focaccia", tags: [], imported: false }] },
      "POST /kitchen/import/mealie/test": { body: { ok: false, error: "Mealie refused the API token.", ms: 5 } },
    });
    render(<ImportScreen go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show my Mealie recipes" }));
    fireEvent.click(await screen.findByLabelText("Focaccia"));
    fireEvent.click(screen.getByRole("button", { name: "Read recipes" }));
    expect(await screen.findByText("Mealie refused the API token.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Read recipes" }) as HTMLButtonElement).disabled).toBe(false);
    expect(server.sent("/kitchen/import/preview")).toHaveLength(0);
  });
});

describe("saving imported recipes", () => {
  it("with five Mealie recipes, two without servings: says what is missing beside Save, marks those two and sends nothing until they are filled", async () => {
    const five = ["a", "b", "c", "d", "e"].map((k, i) => ({
      ...draft,
      source: { type: "mealie", ref: k, url: `http://m.test/g/home/r/${k}` },
      name: `Recipe ${k}`,
      servings: i === 1 || i === 3 ? null : 4,
    }));
    const server = fakeServer({
      "GET /kitchen/import/settings": {
        body: { mealie: { url: "http://m.test", tokenSet: true, configured: true }, learned: 0, editable: true },
      },
      "GET /kitchen/ingredients": { body: [{ id: "flour", name: "Flour" }] },
      "GET /kitchen/import/mealie/recipes": {
        body: five.map((d) => ({ id: d.source.ref, slug: d.source.ref, name: d.name, tags: [], imported: false })),
      },
      "POST /kitchen/import/mealie/test": { body: { ok: true, version: "2.1", user: "john", ms: 5 } },
      // Each read answers with the recipe asked for, as the server does.
      "POST /kitchen/import/preview": (call) => ({
        body: { drafts: five.filter((d) => (call.body as { mealie: string[] }).mealie.includes(d.source.ref)), errors: [] },
      }),
      "POST /kitchen/import/commit": { body: { recipes: [], newIngredients: [], batchId: "b1" } },
    });
    render(<ImportScreen go={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Show my Mealie recipes" }));
    for (const d of five) fireEvent.click(await screen.findByLabelText(d.name));
    fireEvent.click(screen.getByRole("button", { name: "Read recipes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save 5 recipes" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/servings/i);
    expect(screen.getAllByText("Enter how many servings this makes.")).toHaveLength(2);
    expect(server.sent("/kitchen/import/commit")).toHaveLength(0);
  });
});

describe("after saving imported recipes", () => {
  it("lists the new ingredients in blocks of five with a tick or a cross for nutrition, and keeps where it came from", async () => {
    const names = ["Rice vinegar", "Bologna", "Salt", "Pepper", "Oil", "Sugar", "Basil"];
    const server = fakeServer({
      "GET /kitchen/import/settings": { body: { mealie: { url: "", tokenSet: false, configured: false }, learned: 0, editable: false } },
      "GET /kitchen/ingredients": { body: [] },
      "POST /kitchen/import/preview": { body: { drafts: [draft], errors: [] } },
      "POST /kitchen/import/commit": {
        body: {
          recipes: [{ id: "r1", name: "Focaccia" }],
          newIngredients: names,
          batchId: "b1",
          nutritionFilled: [
            { ingredient: "Rice vinegar", from: "Rice Vinegar", database: "Open Food Facts" },
            { ingredient: "Bologna", from: "Bologna, beef", database: "USDA" },
          ],
          nutritionMissing: names.slice(2),
        },
      },
    });
    render(<ImportScreen go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText(/Web addresses of recipe pages/), { target: { value: "https://x.test/f" } });
    fireEvent.click(screen.getByRole("button", { name: "Read recipes" }));
    fireEvent.click(await screen.findByRole("button", { name: "Save 1 recipe" }));
    expect(await screen.findByText("Saved 1 recipe.")).toBeTruthy();
    expect(server.sent("/kitchen/import/commit")).toHaveLength(1);
    // Seven ingredients: a block of five and a block of two.
    const tables = screen.getAllByRole("table");
    expect(tables.map((x) => x.querySelectorAll("tbody tr").length)).toEqual([5, 2]);
    expect(screen.getByRole("img", { name: "Nutrition filled in from Rice Vinegar, Open Food Facts" })).toBeTruthy();
    expect(screen.getByRole("img", { name: "Nutrition filled in from Bologna, beef, USDA" })).toBeTruthy();
    expect(screen.getAllByRole("img", { name: "No nutrition" })).toHaveLength(5);
  });
});
