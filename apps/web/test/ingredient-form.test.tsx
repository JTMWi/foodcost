import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { IngredientForm } from "../src/screens/Prices.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

const flour = {
  id: "flour",
  name: "Flour",
  category: null,
  groupId: null,
  kind: "food",
  pack: { priceCents: 3000, qty: 25, unit: "kg" },
  allergens: null,
  nutrition: null,
};

describe("the ingredient form", () => {
  it("asks before the page is closed once something was typed, and not before", async () => {
    fakeServer({ "GET /kitchen/vendors": { body: [] } });
    render(<IngredientForm id={null} currency="EUR" role="owner" go={() => {}} />);
    const field = await screen.findByLabelText(/^Name/);
    const close = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(close()).toBe(false);
    fireEvent.change(field, { target: { value: "Saffron" } });
    expect(close()).toBe(true);
  });

  it("saves a new ingredient with only a name", async () => {
    const server = fakeServer({ "GET /kitchen/vendors": { body: [] }, "POST /kitchen/ingredients": { body: { id: "x" } } });
    const went: string[] = [];
    render(<IngredientForm id={null} currency="EUR" role="owner" go={(p) => went.push(p)} />);
    expect(screen.getByText(/Only the name is needed/)).toBeTruthy();
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Saffron" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices"]));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(server.sent("/kitchen/ingredients")[0]!.body).toEqual({
      name: "Saffron",
      category: null,
      vendorId: null,
      kind: "food",
      pack: { priceCents: null, qty: null, unit: null },
      allergens: null,
      nutrition: null,
    });
  });

  it("shows no Save button when the ingredient could not be loaded, and loads on Try again", async () => {
    let attempt = 0;
    fakeServer({
      "GET /kitchen/vendors": { body: [] },
      "GET /kitchen/ingredients": () => (attempt++ === 0 ? "no signal" : { body: [flour] }),
    });
    render(<IngredientForm id="flour" currency="EUR" role="owner" go={() => {}} />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/could not be loaded/);
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(((await screen.findByLabelText(/^Name/)) as HTMLInputElement).value).toBe("Flour");
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });
});
