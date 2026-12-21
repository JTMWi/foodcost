import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { checkRows, readPasted } from "../src/add-several.ts";
import { AddSeveral } from "../src/screens/AddSeveral.tsx";
import { fakeServer } from "./server.ts";

afterEach(cleanup);

describe("reading pasted lines", () => {
  it("reads a name alone, a pack with a price, a spreadsheet row and a heading", () => {
    const rows = readPasted(
      [
        "Name\tPack\tUnit\tPrice\tSupplier",
        "Saffron",
        "Olive oil, 5 l, 32.50, Metro",
        "Flour\t25\tkg\t30,00\tMetro",
        "Salt; 1,20",
        "",
        "Eggs; 30 pieces; 9",
      ].join("\n"),
    );
    expect(rows.map((r) => [r.name, r.qty, r.unit, r.priceCents, r.supplier, r.problems])).toEqual([
      ["Saffron", null, null, null, null, []],
      ["Olive oil", 5, "l", 3250, "Metro", []],
      ["Flour", 25, "kg", 3000, "Metro", []],
      ["Salt", null, null, 120, null, []],
      ["Eggs", 30, "each", 900, null, []],
    ]);
  });

  it("marks an unknown unit, a bad price and a missing name", () => {
    const rows = readPasted("Rice, 5 boxes, 3\n, 1 kg\nTea, 1 kg, €abc");
    expect(rows[0]!.problems).toEqual(["unit"]);
    expect(rows[1]!.problems).toEqual(["noName"]);
    expect(rows[2]!.problems).toEqual(["price"]);
  });

  it("marks a name that exists, one that repeats, and a supplier that is not there", () => {
    const rows = checkRows(readPasted("flour\nSaffron\nsaffron\nTea, 1 kg, 4, Nobody"), { names: ["Flour"], suppliers: ["Metro"] });
    expect(rows.map((r) => r.problems)).toEqual([["duplicate"], [], ["repeated"], ["supplier"]]);
  });
});

describe("Add several", () => {
  it("checks the pasted list and adds all lines in one save", async () => {
    const server = fakeServer({
      "GET /kitchen/ingredients": { body: [{ id: "f", name: "Flour", kind: "food" }] },
      "GET /kitchen/vendors": { body: [{ id: "m", name: "Metro" }] },
      "POST /kitchen/ingredients/bulk": { body: { ids: ["a", "b"], batchId: "batch1" } },
    });
    const went: string[] = [];
    render(<AddSeveral currency="EUR" go={(p) => went.push(p)} />);
    fireEvent.change(await screen.findByLabelText("Ingredients"), { target: { value: "Saffron\nOlive oil, 5 l, 32.50, Metro" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    await screen.findByText("2 ingredients are ready to add.");
    fireEvent.click(screen.getByRole("button", { name: "Add 2 ingredients" }));
    await waitFor(() => expect(went).toEqual(["prices"]));
    expect(server.sent("/kitchen/ingredients/bulk")[0]!.body).toEqual({
      items: [{ name: "Saffron" }, { name: "Olive oil", pack: { priceCents: 3250, qty: 5, unit: "l" }, vendorId: "m" }],
    });
  });

  it("will not add while a line has a problem, and lets that line be removed", async () => {
    fakeServer({ "GET /kitchen/ingredients": { body: [{ id: "f", name: "Flour", kind: "food" }] }, "GET /kitchen/vendors": { body: [] } });
    render(<AddSeveral currency="EUR" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("Ingredients"), { target: { value: "Flour\nSaffron" } });
    fireEvent.click(screen.getByRole("button", { name: "Check" }));
    await screen.findByText("1 line needs a look. Remove it or edit the list and check again.");
    expect(screen.getByText("An ingredient with this name already exists.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Add 2 ingredients" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Remove line 1" }));
    await screen.findByText("1 ingredient is ready to add.");
    expect((screen.getByRole("button", { name: "Add 1 ingredient" }) as HTMLButtonElement).disabled).toBe(false);
  });
});
