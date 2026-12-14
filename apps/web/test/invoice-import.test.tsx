import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { InvoiceImport } from "../src/screens/Invoices.tsx";
import { fakeServer } from "./server.ts";

/* Importing an invoice: read the file, check the lines, see the effect, update the prices, undo. */
const settings = {
  ocr: { enabled: false, fromEnvironment: false },
  ai: { provider: "", model: "", keySet: false, keyHint: "", providers: [] },
  readers: [
    { id: "builtin", name: "Built-in reader", available: true, note: "" },
    { id: "tesseract", name: "Tesseract", available: true, note: "" },
    { id: "ai", name: "AI reader", available: false, note: "No key set" },
  ],
  editable: true,
};
const ingredients = [
  { id: "flour", name: "Flour", category: null, archived: false },
  { id: "butter", name: "Butter", category: null, archived: false },
];
const preview = {
  id: "inv1",
  file: { name: "metro.pdf", size: 1234 },
  reader: "builtin",
  vendor: { id: null, name: "Metro" },
  date: "2026-12-01",
  number: "INV-42",
  warnings: [],
  duplicates: [],
  lines: [
    {
      i: 0,
      raw: "FLR-25 Plain flour 25 kg 2 34.50 69.00",
      description: "Plain flour 25 kg",
      sku: "FLR-25",
      quantity: 2,
      quantityUnit: "",
      invoiceUnitPriceCents: 3450,
      invoiceListPriceCents: 3630,
      invoiceTotalCents: 6900,
      match: { via: "sku", ingredientId: "flour", ingredient: "Flour", score: 1, candidates: [] },
      suggestedName: "Plain flour",
      create: false,
      old: { priceCents: 3000, packQty: 25, packUnit: "kg", unitPrice: { cents: 120, per: "kg" } },
      new: { priceCents: 3450, packQty: 25, packUnit: "kg", from: "description", assumed: false },
    },
    {
      i: 1,
      raw: "Sea salt 1 kg 4 1.20 4.80",
      description: "Sea salt 1 kg",
      sku: "",
      quantity: 4,
      quantityUnit: "",
      invoiceUnitPriceCents: 120,
      invoiceTotalCents: 480,
      match: { via: "none", ingredientId: null, ingredient: "", score: 0, candidates: [] },
      suggestedName: "Sea salt",
      create: true,
      old: null,
      new: { priceCents: 120, packQty: 1, packUnit: "kg", from: "description", assumed: false },
    },
  ],
};
const impact = (dryRun: boolean, prices: number) => ({
  summary: {
    ingredients: prices,
    newIngredients: prices - 1,
    recipes: 1,
    menuItems: 0,
    recipesCostUp: 1,
    recipesCostDown: 0,
    menuItemsMarginDown: 0,
    menuItemsMarginUp: 0,
  },
  ingredients: [],
  recipes: [],
  menuItems: [],
  dryRun,
  batchId: dryRun ? null : "batch1",
});
const routes = {
  "GET /kitchen/invoices/settings": { body: settings },
  "GET /kitchen/vendors": {
    body: [
      { id: "v1", name: "Bakker Jan", archived: false },
      { id: "v2", name: "Closed down", archived: true },
    ],
  },
  "GET /kitchen/ingredients": { body: ingredients },
  "POST /kitchen/invoices/preview": { body: preview },
};

const fill = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const lineItem = (n: number) => within(screen.getAllByRole("listitem").filter((li) => li.className.includes("fc-invoice__line"))[n - 1]!);
async function readInvoice(file = new File(["%PDF-1.4"], "metro.pdf", { type: "application/pdf" })) {
  const { container } = render(<InvoiceImport currency="EUR" role="owner" go={go} />);
  await screen.findByRole("button", { name: "Read the invoice" });
  fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } });
  fireEvent.click(screen.getByRole("button", { name: "Read the invoice" }));
  await screen.findByRole("heading", { name: "Check the lines" });
}
const go = vi.fn();

// Most of these read the fields of every line, so they start in the roomy size; compact is what a new device gets.
beforeEach(() => localStorage.setItem("foodcost.invoiceRows", "comfortable"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  go.mockReset();
});

describe("invoice import", () => {
  it("won't read without a file, and suggests a reader that can read a photo", async () => {
    const server = fakeServer(routes);
    const { container } = render(<InvoiceImport currency="EUR" role="owner" go={go} />);
    const read = await screen.findByRole("button", { name: "Read the invoice" });
    expect((read as HTMLButtonElement).disabled).toBe(true);
    // Archived vendors are not offered.
    const suppliers = within(screen.getByLabelText("Supplier"))
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(suppliers).toEqual(["Read it from the invoice", "Bakker Jan", "Another supplier…"]);
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["x"], "bon.jpg", { type: "image/jpeg" })] },
    });
    expect(screen.getByText("File: bon.jpg")).toBeTruthy();
    // The built-in reader can't read a picture: the first reader that can and is switched on is chosen.
    expect((screen.getByLabelText("Read it with") as HTMLSelectElement).value).toBe("tesseract");
    fireEvent.click(read);
    await screen.findByRole("heading", { name: "Check the lines" });
    expect(server.sent("/kitchen/invoices/preview")[0]!.path).toBe("/kitchen/invoices/preview?reader=tesseract&filename=bon.jpg");
  });

  it("shows what was read, matched and new, with the supplier from the invoice", async () => {
    fakeServer(routes);
    await readInvoice();
    expect(screen.getByText(/2 lines were read \(invoice date 2026-12-01\)/)).toBeTruthy();
    expect(screen.getByText(/Invoice INV-42/)).toBeTruthy();
    // A supplier we don't have yet: offered as a new one, by the name on the invoice.
    expect((screen.getByLabelText("Supplier") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Another supplier…");
    expect((screen.getByLabelText("Supplier name") as HTMLInputElement).value).toBe("Metro");

    expect(lineItem(1).getByText(/Article FLR-25 · 2 × .*34[.,]50.* · matched by article number/)).toBeTruthy();
    expect((lineItem(1).getByLabelText("Ingredient") as HTMLSelectElement).selectedOptions[0]!.textContent).toBe("Flour");
    expect((lineItem(1).getByLabelText("Pack size") as HTMLInputElement).value).toBe("25");
    expect(lineItem(1).getByText(/Now .*30[.,]00.* for 25 kg/)).toBeTruthy();
    expect(lineItem(2).getByText(/not in the price list/)).toBeTruthy();
    expect((lineItem(2).getByLabelText("Name of the new ingredient") as HTMLInputElement).value).toBe("Sea salt");
    expect(screen.getByRole("button", { name: "Update 2 prices" })).toBeTruthy();
  });

  it("shows one row per line in compact size, opens a line to edit it and remembers the size", async () => {
    localStorage.clear();
    fakeServer(routes);
    await readInvoice();
    // A device that never chose gets the compact rows: the fields are folded away, what is chosen stays readable,
    // with what one kilo costs behind the pack price (34.50 / 25 = 1.38; a pack of 1 kg is its own kilo price).
    expect(screen.getByRole("button", { name: "Compact" }).getAttribute("aria-pressed")).toBe("true");
    expect(lineItem(1).queryByLabelText("Pack size")).toBeNull();
    expect(lineItem(1).getByText(/Flour · .*34[.,]50.* per 25 kg \(.*1[.,]38.* \/ kg\)/)).toBeTruthy();
    expect(lineItem(2).getByText(/Sea salt · .*1[.,]20.* per 1 kg$/)).toBeTruthy();
    expect(lineItem(1).getByLabelText("Update price")).toBeTruthy();
    const edit = screen.getByRole("button", { name: "Edit Plain flour 25 kg" });
    expect(edit.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(edit);
    expect(lineItem(1).getByLabelText("Pack size")).toBeTruthy();
    expect(lineItem(1).getByText(/That is .*1[.,]38.* \/ kg\./)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close Plain flour 25 kg" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: "Update 2 prices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Comfortable" }));
    expect(localStorage.getItem("foodcost.invoiceRows")).toBe("comfortable");
    expect(lineItem(2).getByLabelText("Pack size")).toBeTruthy();
    cleanup();
    // Next time the size is the one chosen.
    await readInvoice();
    expect(lineItem(1).getByLabelText("Pack size")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Comfortable" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("selects or deselects every line at once, and keeps what was already selected", async () => {
    fakeServer(routes);
    await readInvoice();
    const box = (name: string) => screen.getByLabelText(name) as HTMLInputElement;
    // Everything starts selected.
    expect(box("Select all").checked).toBe(true);
    expect(box("Deselect all").checked).toBe(false);
    fireEvent.click(box("Deselect all"));
    expect((screen.getByRole("button", { name: "Update 0 prices" }) as HTMLButtonElement).disabled).toBe(true);
    expect(box("Select all").checked).toBe(false);
    expect(box("Deselect all").checked).toBe(true);
    expect((screen.getByRole("button", { name: "Undo selection" }) as HTMLButtonElement).disabled).toBe(true);
    // One of the two selected by hand: neither box is ticked, and "Select all" adds the other without touching this one.
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    expect(screen.getByRole("button", { name: "Update 1 price" })).toBeTruthy();
    expect(box("Select all").checked).toBe(false);
    expect(box("Deselect all").checked).toBe(false);
    fireEvent.click(box("Select all"));
    expect((lineItem(1).getByLabelText("Update price") as HTMLInputElement).checked).toBe(true);
    expect((lineItem(2).getByLabelText("Update price") as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Update 2 prices" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Undo selection" }));
    expect((lineItem(1).getByLabelText("Update price") as HTMLInputElement).checked).toBe(false);
    expect((lineItem(2).getByLabelText("Update price") as HTMLInputElement).checked).toBe(false);
    expect(box("Deselect all").checked).toBe(true);
  });

  it("hides the price before discount until it is asked for", async () => {
    fakeServer(routes);
    await readInvoice();
    expect(screen.queryByText(/· price before discount/)).toBeNull();
    fireEvent.click(screen.getByLabelText("Also show the printed price before discount"));
    expect(screen.getByText(/· price before discount/).textContent).toContain("36.30");
  });

  it("checks the lines before sending, shows the effect, updates the prices and can undo", async () => {
    const server = fakeServer({
      ...routes,
      "POST /kitchen/invoices/apply": (call) => ({
        body: impact(
          (call.body as { dryRun: boolean }).dryRun,
          (call.body as { lines: { skip?: boolean }[] }).lines.filter((l) => !l.skip).length,
        ),
      }),
      "POST /kitchen/history/batch1/undo": { body: {} },
    });
    await readInvoice();
    const applies = () => server.sent("/kitchen/invoices/apply");

    fill(lineItem(2).getByLabelText("Name of the new ingredient"), "  ");
    fireEvent.click(screen.getByRole("button", { name: "Update 2 prices" }));
    expect(screen.getByText("Line 2: name the new ingredient, or pick one from the list.")).toBeTruthy();
    fill(lineItem(1).getByLabelText("Price per pack"), "0");
    fireEvent.click(screen.getByRole("button", { name: "Show the effect first" }));
    expect(screen.getByText("Line 1: enter a price above 0.")).toBeTruthy();
    expect(applies()).toEqual([]);

    // A decimal comma, as a Belgian invoice has it.
    fill(lineItem(1).getByLabelText("Price per pack"), "34,50");
    fill(lineItem(2).getByLabelText("Name of the new ingredient"), "Sea salt fine");
    fireEvent.click(screen.getByRole("button", { name: "Show the effect first" }));
    expect(await screen.findByText("This would change 2 prices (1 new ingredient), 1 recipe costs more.")).toBeTruthy();
    expect(applies()[0]!.body).toEqual({
      id: "inv1",
      vendorName: "Metro",
      lines: [
        { ingredientId: "flour", priceCents: 3450, packQty: 25, packUnit: "kg", sku: "FLR-25", description: "Plain flour 25 kg" },
        { name: "Sea salt fine", create: true, priceCents: 120, packQty: 1, packUnit: "kg", sku: "", description: "Sea salt 1 kg" },
      ],
      dryRun: true,
      toStock: false,
      again: false,
    });

    // Changing a line makes the shown effect out of date: it goes away.
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    expect(screen.queryByText(/This would change/)).toBeNull();
    expect(lineItem(2).queryByLabelText("Ingredient")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Update 1 price" }));
    await screen.findByRole("heading", { name: "Prices updated" });
    expect(applies()[1]!.body).toMatchObject({ dryRun: false, lines: [{ ingredientId: "flour", priceCents: 3450 }, { skip: true }] });
    expect(screen.getByText("Changed 1 price, 1 recipe costs more.")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Undo these price changes" }));
    expect(await screen.findByText(/The price changes were undone/)).toBeTruthy();
    expect(server.sent("/kitchen/history/batch1/undo")).toHaveLength(1);
  });

  it("puts what came in into stock only when asked, and only for someone who counts stock", async () => {
    const server = fakeServer({ ...routes, "POST /kitchen/invoices/apply": { body: impact(false, 2) } });
    await readInvoice();
    expect(lineItem(1).queryByLabelText("Add to stock")).toBeNull();
    fireEvent.click(screen.getByLabelText("Add selected items to stock"));
    fill(lineItem(1).getByLabelText("Came in"), "abc");
    fireEvent.click(screen.getByRole("button", { name: "Update 2 prices" }));
    expect(screen.getByText("Line 1: enter how much came in, or leave it empty to keep it out of stock.")).toBeTruthy();
    fill(lineItem(1).getByLabelText("Came in"), "50");
    fill(lineItem(2).getByLabelText("Came in"), "");
    fireEvent.click(screen.getByRole("button", { name: "Update 2 prices" }));
    await waitFor(() => expect(server.sent("/kitchen/invoices/apply")).toHaveLength(1));
    const sent = server.sent("/kitchen/invoices/apply")[0]!.body as { toStock: boolean; lines: { received?: unknown }[] };
    expect(sent.toStock).toBe(true);
    expect(sent.lines[0]!.received).toEqual({ qty: 50, unit: "kg" });
    expect(sent.lines[1]!.received).toBeUndefined();
  });

  it("lets each line choose its price, the stock, both or neither", async () => {
    const stock = { received: [{ ingredientId: "flour", name: "Flour", qty: 50, unit: "kg" }], skipped: [] };
    const server = fakeServer({
      ...routes,
      "POST /kitchen/invoices/apply": (call) => {
        const lines = (call.body as { lines: { priceCents?: number }[] }).lines;
        return { body: { ...impact(false, lines.filter((l) => l.priceCents != null).length), stock } };
      },
    });
    await readInvoice();
    // Line 2 was deselected before the stock switch: it stays out of stock, line 1 is in.
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    fireEvent.click(screen.getByLabelText("Add selected items to stock"));
    expect((lineItem(1).getByLabelText("Add to stock") as HTMLInputElement).checked).toBe(true);
    expect((lineItem(2).getByLabelText("Add to stock") as HTMLInputElement).checked).toBe(false);
    // Flour: into stock (2 packs of 25 kg = 50 kg), its price left alone. Salt: the price only.
    fireEvent.click(lineItem(1).getByLabelText("Update price"));
    expect(lineItem(1).queryByLabelText("Price per pack")).toBeNull();
    expect((lineItem(1).getByLabelText("Came in") as HTMLInputElement).value).toBe("50");
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    expect(lineItem(2).queryByLabelText("Came in")).toBeNull();
    // A new ingredient can't come in without a price.
    fireEvent.click(lineItem(2).getByLabelText("Add to stock"));
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    fireEvent.click(screen.getByRole("button", { name: "Add 2 items to stock" }));
    expect(
      screen.getByText('Line 2: a new ingredient needs its price. Tick "Update price", or pick an ingredient from the list.'),
    ).toBeTruthy();
    fireEvent.click(lineItem(2).getByLabelText("Add to stock"));
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    fireEvent.click(screen.getByRole("button", { name: "Update 1 price" }));
    await screen.findByRole("heading", { name: "Prices updated" });
    expect(server.sent("/kitchen/invoices/apply")[0]!.body).toMatchObject({
      toStock: true,
      lines: [
        { ingredientId: "flour", keepPrice: true, sku: "FLR-25", description: "Plain flour 25 kg", received: { qty: 50, unit: "kg" } },
        { name: "Sea salt", create: true, priceCents: 120, packQty: 1, packUnit: "kg", sku: "", description: "Sea salt 1 kg" },
      ],
    });
    const flour = (server.sent("/kitchen/invoices/apply")[0]!.body as { lines: object[] }).lines[0]!;
    expect("priceCents" in flour).toBe(false);
    expect(screen.getByText("+50 kg")).toBeTruthy();
  });

  it("can put a delivery into stock without changing a price", async () => {
    const stock = { received: [{ ingredientId: "flour", name: "Flour", qty: 50, unit: "kg" }], skipped: [] };
    const server = fakeServer({ ...routes, "POST /kitchen/invoices/apply": { body: { ...impact(false, 0), batchId: "b", stock } } });
    await readInvoice();
    fireEvent.click(screen.getByLabelText("Add selected items to stock"));
    fireEvent.click(lineItem(1).getByLabelText("Update price"));
    fireEvent.click(lineItem(2).getByLabelText("Update price"));
    fireEvent.click(lineItem(2).getByLabelText("Add to stock"));
    expect((screen.getByRole("button", { name: "Show the effect first" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Add 1 item to stock" }));
    await screen.findByRole("heading", { name: "Added to stock" });
    expect(server.sent("/kitchen/invoices/apply")[0]!.body).toMatchObject({ lines: [{ keepPrice: true }, { skip: true }] });
    expect(screen.queryByRole("button", { name: "Undo these price changes" })).toBeNull();
    expect(screen.queryByText(/Changed 0 prices/)).toBeNull();
  });

  it("says when an invoice like this was already applied, and sends the yes with the update", async () => {
    const server = fakeServer({
      ...routes,
      "POST /kitchen/invoices/preview": { body: { ...preview, earlier: { id: "old", appliedAt: Date.UTC(2026, 10, 20) } } },
      "POST /kitchen/invoices/apply": (call: { body: unknown }) =>
        (call.body as { again: boolean }).again
          ? { body: impact(false, 2) }
          : { status: 409, body: { error: "An invoice like this one was already applied on 2026-11-20." } },
    });
    await readInvoice();
    expect(screen.getByText(/Applying it again would count it twice/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update 2 prices" }));
    await waitFor(() => expect(server.sent("/kitchen/invoices/apply")).toHaveLength(1));
    expect((server.sent("/kitchen/invoices/apply")[0]!.body as { again: boolean }).again).toBe(false);
    fireEvent.click(screen.getByLabelText("This is a different delivery, apply it anyway"));
    fireEvent.click(screen.getByRole("button", { name: "Update 2 prices" }));
    await waitFor(() => expect(server.sent("/kitchen/invoices/apply")).toHaveLength(2));
    expect((server.sent("/kitchen/invoices/apply")[1]!.body as { again: boolean }).again).toBe(true);
  });

  it("says what the server says when the file can't be read", async () => {
    fakeServer({
      ...routes,
      "POST /kitchen/invoices/preview": {
        status: 422,
        body: { error: "This PDF is locked with a password. Save a copy without the password and try again." },
      },
    });
    const { container } = render(<InvoiceImport currency="EUR" role="owner" go={go} />);
    await screen.findByRole("button", { name: "Read the invoice" });
    fireEvent.change(container.querySelector('input[type="file"]')!, {
      target: { files: [new File(["x"], "locked.pdf", { type: "application/pdf" })] },
    });
    fireEvent.click(screen.getByRole("button", { name: "Read the invoice" }));
    expect((await screen.findByRole("alert")).textContent).toContain("locked with a password");
    expect(screen.getByRole("button", { name: "Read the invoice" })).toBeTruthy();
  });
});
