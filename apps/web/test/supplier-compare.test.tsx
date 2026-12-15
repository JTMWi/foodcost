import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SupplierComparison } from "../src/screens/Invoices.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/* Supplier statistics, phase 2: the same product at two suppliers, as the server worked it out. */
const offer = (
  vendor: string,
  id: string,
  ingredient: string,
  unitCents: number,
  priceCents: number,
  packQty: number,
  cheapest: boolean,
  used: boolean,
) => ({
  vendorId: vendor,
  vendorName: vendor,
  ingredientId: id,
  ingredient,
  unitCents,
  priceCents,
  packQty,
  packUnit: "kg",
  cheapest,
  used,
});
const tomato = {
  groupId: "g1",
  group: "Tomato",
  per: "kg",
  spreadPercent: 20, // (300 - 250) / 250
  leftOut: 2,
  saving: { spentCents: 65000, savingCents: 10000, vendorName: "Bio" },
  offers: [
    offer("Bio", "t2", "Tomato Bio crate", 250, 1250, 5, true, false),
    offer("Metro", "t1", "Tomato Metro", 300, 300, 1, false, true),
  ],
};
const ingredients = [
  { id: "a", name: "Butter Metro", groupId: null, kind: "food" },
  { id: "b", name: "Butter Bio", groupId: null, kind: "food" },
  { id: "t1", name: "Tomato Metro", groupId: "g1", kind: "food" },
];

describe("compare suppliers", () => {
  it("shows a group's suppliers with the cheapest first and says what was left out", async () => {
    fakeServer({
      "GET /kitchen/reports/suppliers/compare": { body: { groups: [tomato], invoices: 0, data: [] } },
    });
    const go = vi.fn();
    render(<SupplierComparison currency="EUR" role="viewer" go={go} />);
    const g = await screen.findByRole("region", { name: "Tomato" });
    expect(within(g).getByText(/20% between cheapest and dearest/)).toBeTruthy();
    const links = within(g).getAllByRole("link");
    expect(links[0]!.textContent).toMatch(/Bio.*cheapest/i);
    expect(links[0]!.textContent).toMatch(/2\.50.*\/ kg/);
    expect(links[0]!.textContent).toMatch(/Tomato Bio crate: .*12\.50 for 5 kg/);
    expect(links[1]!.textContent).toMatch(/Metro · used in recipes/);
    expect(links[1]!.textContent).toMatch(/3\.00.*\/ kg/);
    expect(within(g).getByText(/2 ingredients of this group are left out/)).toBeTruthy();
    expect(
      within(g).getByText(
        /Buying all of it from Bio would save about €\s?100\.00 a year\. You bought for €\s?650\.00 in the last 12 months\./,
      ),
    ).toBeTruthy();
    expect(screen.getByText(/at its cheapest supplier would save about €\s?100\.00 a year/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Download as a spreadsheet/ }).getAttribute("href")).toContain(
      "/api/kitchen/reports/suppliers/compare?format=csv",
    );
    // Someone who only reads reports gets no form to change the price list.
    expect(screen.queryByRole("form", { name: "Compare two ingredients" })).toBeNull();
  });

  it("lets someone who edits prices say that two ingredients are the same product", async () => {
    const server = fakeServer({
      "GET /kitchen/reports/suppliers/compare": { body: { groups: [], invoices: 0, data: [] } },
      "GET /kitchen/ingredients": { body: ingredients },
      "POST /kitchen/groups": { status: 201, body: { id: "g2", batchId: "x" } },
    });
    render(<SupplierComparison currency="EUR" role="owner" go={vi.fn()} />);
    const form = await screen.findByRole("form", { name: "Compare two ingredients" });
    // An ingredient that is in a group already is not offered.
    expect(within(form).queryByRole("option", { name: "Tomato Metro" })).toBeNull();
    fireEvent.click(within(form).getByRole("button", { name: "Compare these" }));
    expect(await within(form).findByText("Give the product a name.")).toBeTruthy();
    expect(server.calls.filter((c) => c.method === "POST")).toHaveLength(0);
    fireEvent.change(within(form).getByLabelText(/What is the product/), { target: { value: "Butter" } });
    fireEvent.change(within(form).getByLabelText("First ingredient"), { target: { value: "a" } });
    fireEvent.change(within(form).getByLabelText("Second ingredient"), { target: { value: "b" } });
    fireEvent.click(within(form).getByRole("button", { name: "Compare these" }));
    await waitFor(() => expect(server.calls.find((c) => c.method === "POST")?.body).toEqual({ name: "Butter", ingredientIds: ["a", "b"] }));
    expect(await screen.findByText(/Butter is now compared above/)).toBeTruthy();
  });
});
