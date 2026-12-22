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
      shelfLifeDays: null,
      yieldPercent: null,
      kind: "food",
      pack: { priceCents: null, qty: null, unit: null },
      allergens: null,
      nutrition: null,
    });
  });

  it("takes a barcode on a new ingredient, fills the name from the lookup and saves both in one go", async () => {
    const server = fakeServer({
      "GET /kitchen/vendors": { body: [] },
      "GET /kitchen/barcodes/lookup": {
        body: { code: "5412345678900", known: false, found: true, product: { name: "Olive oil", category: "Oils" } },
      },
      "POST /kitchen/barcodes": { body: { id: "b" } },
    });
    const went: string[] = [];
    render(<IngredientForm id={null} currency="EUR" role="owner" go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText("Barcode (optional)"), { target: { value: "5412345678900" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    await screen.findByText("Barcode 5412345678900 will be saved with this ingredient.");
    expect((screen.getByLabelText(/^Name/) as HTMLInputElement).value).toBe("Olive oil");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices"]));
    const sent = server.sent("/kitchen/barcodes")[0]!.body as { code: string; create: { name: string; category: string } };
    expect(sent.code).toBe("5412345678900");
    expect(sent.create.name).toBe("Olive oil");
    expect(sent.create.category).toBe("Oils");
  });

  it("refuses a barcode that already belongs to an ingredient", async () => {
    fakeServer({
      "GET /kitchen/vendors": { body: [] },
      "GET /kitchen/barcodes/lookup": { body: { code: "123", known: true, barcode: { ingredient: "Flour" } } },
    });
    render(<IngredientForm id={null} currency="EUR" role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Barcode (optional)"), { target: { value: "123" } });
    fireEvent.click(screen.getByRole("button", { name: "Find" }));
    await screen.findByText("That barcode already belongs to Flour.");
  });

  it("saves the usual yield of an ingredient and refuses one above 100", async () => {
    const server = fakeServer({ "GET /kitchen/vendors": { body: [] }, "POST /kitchen/ingredients": { body: { id: "x" } } });
    const went: string[] = [];
    render(<IngredientForm id={null} currency="EUR" role="owner" go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText(/^Name/), { target: { value: "Carrot" } });
    fireEvent.change(screen.getByLabelText(/^Usual yield/), { target: { value: "150" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give a percentage from 1 to 100, or leave it empty.")).toBeTruthy();
    expect(server.sent("/kitchen/ingredients")).toEqual([]);
    fireEvent.change(screen.getByLabelText(/^Usual yield/), { target: { value: "80" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(went).toEqual(["prices"]));
    expect(server.sent("/kitchen/ingredients")[0]!.body).toMatchObject({ name: "Carrot", yieldPercent: 80 });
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

describe("who checked the allergens (ADR 0028)", () => {
  const checked = { contains: ["gluten"], mayContain: [], diet: [] };
  const day = new Date(1_765_000_000_000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  const open = async (item: object) => {
    fakeServer({ "GET /kitchen/vendors": { body: [] }, "GET /kitchen/ingredients": { body: [{ ...flour, ...item }] } });
    render(<IngredientForm id="flour" currency="EUR" role="owner" go={() => {}} />);
    await screen.findByLabelText(/^Name/);
  };

  it("says who saved the list, when, and where it came from", async () => {
    await open({ allergens: checked, allergenCheck: { by: "Ann", at: 1_765_000_000_000, source: "typed by hand" } });
    expect(await screen.findByText(`Checked by Ann on ${day} (typed by hand).`)).toBeTruthy();
  });

  it("says plainly when a list was saved before that was recorded", async () => {
    await open({ allergens: checked, allergenCheck: { by: null, at: null, source: null } });
    expect(await screen.findByText("Checked earlier. Who checked it, and when, was not recorded.")).toBeTruthy();
  });

  it("says nothing of it while the display is off, or while the list is not checked", async () => {
    await open({ allergens: checked });
    expect(screen.queryByText(/Checked by|Checked earlier|Checked on/)).toBeNull();
    cleanup();
    await open({ allergens: null, allergenCheck: null });
    expect(screen.queryByText(/Checked by|Checked earlier|Checked on/)).toBeNull();
  });
});

describe("allergen suggestions from a barcode (ADR 0028)", () => {
  const checkedNone = { contains: [], mayContain: [], diet: [] };
  const listed = {
    code: "5412345000013",
    label: "Open Food Facts 5412345000013",
    found: true,
    name: "Flour 1 kg",
    contains: ["gluten"],
    mayContain: ["sesame"],
    diet: [],
    listed: true,
    fetchedAt: 1_765_000_000_000,
  };
  const open = async (item: object, suggestions: object[], extra: Record<string, unknown> = {}) => {
    const server = fakeServer({
      "GET /kitchen/vendors": { body: [] },
      "GET /kitchen/ingredients": { body: [{ ...flour, ...item }] },
      "GET /kitchen/ingredients/flour/allergen-suggestions": { body: { off: false, hasBarcode: true, suggestions, errors: [], ...extra } },
      "PATCH /kitchen/ingredients/flour": { body: { batchId: "b" } },
      "DELETE /kitchen/ingredients/flour/allergen-proposal": { body: { batchId: "b" } },
    });
    render(<IngredientForm id="flour" currency="EUR" role="owner" go={() => {}} />);
    await screen.findByLabelText(/^Name/);
    return server;
  };

  it("offers a look-up only while the display is on", async () => {
    fakeServer({ "GET /kitchen/vendors": { body: [] }, "GET /kitchen/ingredients": { body: [flour] } });
    render(<IngredientForm id="flour" currency="EUR" role="owner" go={() => {}} />);
    await screen.findByLabelText(/^Name/);
    expect(screen.queryByRole("button", { name: "Look up allergens by barcode" })).toBeNull();
  });

  it("shows what the database lists, fills the list only when the person says so, and saves where it came from", async () => {
    const server = await open({ allergens: null, allergenCheck: null }, [listed]);
    fireEvent.click(await screen.findByRole("button", { name: "Look up allergens by barcode" }));
    expect(await screen.findByText("Lists: Cereals containing gluten. Might contain: Sesame.")).toBeTruthy();
    expect(screen.getByText(/From Open Food Facts \(openfoodfacts.org\)/)).toBeTruthy();
    // Nothing is chosen until they accept.
    expect((screen.getByLabelText("Have you checked the label or the supplier's sheet?") as HTMLSelectElement).value).toBe("no");
    fireEvent.click(screen.getByRole("button", { name: "Use this list" }));
    expect((screen.getByLabelText("Have you checked the label or the supplier's sheet?") as HTMLSelectElement).value).toBe("yes");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/ingredients/flour").some((c) => c.method === "PATCH")).toBe(true));
    const body = server.sent("/kitchen/ingredients/flour").find((c) => c.method === "PATCH")!.body as Record<string, unknown>;
    expect(body.allergens).toEqual({ contains: ["gluten"], mayContain: ["sesame"], diet: [] });
    expect(body.allergenSource).toBe("Open Food Facts 5412345000013");
  });

  it("does not claim a source once the person changed the accepted list", async () => {
    const server = await open({ allergens: null, allergenCheck: null }, [listed]);
    fireEvent.click(await screen.findByRole("button", { name: "Look up allergens by barcode" }));
    fireEvent.click(await screen.findByRole("button", { name: "Use this list" }));
    fireEvent.click(screen.getAllByRole("button", { name: "Eggs" })[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/ingredients/flour").some((c) => c.method === "PATCH")).toBe(true));
    const body = server.sent("/kitchen/ingredients/flour").find((c) => c.method === "PATCH")!.body as Record<string, unknown>;
    expect(body).not.toHaveProperty("allergenSource");
  });

  it("says an empty record is not 'none', and offers nothing to apply", async () => {
    await open({ allergens: checkedNone, allergenCheck: { by: "Ann", at: 1_765_000_000_000, source: "typed by hand", recheckAt: null } }, [
      { ...listed, contains: [], mayContain: [], listed: false },
    ]);
    fireEvent.click(await screen.findByRole("button", { name: "Look up allergens by barcode" }));
    expect(await screen.findByText(/No allergens are listed there. That does not mean it has none/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Use this list" })).toBeNull();
  });

  it("says when there is no barcode to look up, and when the service could not be asked", async () => {
    await open({ allergens: null, allergenCheck: null }, [], { hasBarcode: false });
    fireEvent.click(await screen.findByRole("button", { name: "Look up allergens by barcode" }));
    expect(await screen.findByText(/no barcode of a product yet/)).toBeTruthy();
    cleanup();
    await open({ allergens: null, allergenCheck: null }, [], { errors: [{ code: "541", error: "Open Food Facts asked to slow down." }] });
    fireEvent.click(await screen.findByRole("button", { name: "Look up allergens by barcode" }));
    expect(await screen.findByText("Could not ask about 541: Open Food Facts asked to slow down.")).toBeTruthy();
  });

  it("shows the re-check mark, keeps the list as it is, and clears the mark when the person says they looked", async () => {
    const server = await open(
      {
        allergens: { contains: ["gluten"], mayContain: [], diet: [] },
        allergenCheck: { by: "Ann", at: 1_765_000_000_000, source: "typed by hand", recheckAt: 5 },
      },
      [],
    );
    expect(await screen.findByText(/now lists an allergen that is not on your list/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I checked it, keep my list" }));
    await waitFor(() => expect(screen.queryByText(/now lists an allergen/)).toBeNull());
    expect(server.sent("/kitchen/ingredients/flour").at(-1)!.body).toEqual({ allergenRecheckDone: true });
  });

  it("shows a note that someone says it contains none; a manager can turn it down, or confirm it with Save", async () => {
    const server = await open({ allergens: null, allergenCheck: null, proposal: { by: "Sam", at: 7 } }, []);
    expect(await screen.findByText(/Sam says this contains none of the 14 allergens/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I checked the label: it contains none" }));
    expect(screen.queryByText(/Sam says this contains none/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/ingredients/flour").some((c) => c.method === "PATCH")).toBe(true));
    expect((server.sent("/kitchen/ingredients/flour").find((c) => c.method === "PATCH")!.body as { allergens: unknown }).allergens).toEqual(
      {
        contains: [],
        mayContain: [],
        diet: [],
      },
    );
    cleanup();
    const again = await open({ allergens: null, allergenCheck: null, proposal: { by: "Sam", at: 7 } }, []);
    fireEvent.click(await screen.findByRole("button", { name: "Not confirmed, ignore the note" }));
    await waitFor(() => expect(again.sent("/kitchen/ingredients/flour/allergen-proposal")).toHaveLength(1));
    expect(again.sent("/kitchen/ingredients/flour/allergen-proposal")[0]!.method).toBe("DELETE");
    // The note goes once the answer is in, which is a moment after the request was sent.
    await waitFor(() => expect(screen.queryByText(/Sam says this contains none/)).toBeNull());
  });
  it("has a None button that confirms no allergens, and picking an allergen takes the confirmation back", async () => {
    const server = await open({ allergens: null, allergenCheck: null }, []);
    fireEvent.click(await screen.findByRole("button", { name: "✓ None of the 14 allergens" }));
    expect(screen.getByText(/Confirmed: this ingredient contains none/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/kitchen/ingredients/flour").some((c) => c.method === "PATCH")).toBe(true));
    expect((server.sent("/kitchen/ingredients/flour").find((c) => c.method === "PATCH")!.body as { allergens: unknown }).allergens).toEqual(
      { contains: [], mayContain: [], diet: [] },
    );
  });
});
