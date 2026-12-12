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
