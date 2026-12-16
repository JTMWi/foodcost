import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { BooksScreen } from "../src/screens/Books.tsx";
import { fakeServer } from "./server.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const year = { id: "y1", start: "2031-01-01", end: "2031-12-31", closed: false };
const journals = [{ id: "j1", code: "MISC", name: "Miscellaneous operations" }];
const accounts = [
  { id: "a1", code: "550000", name: "Bank", kind: "asset", archived: false },
  { id: "a2", code: "700000", name: "Sales", kind: "income", archived: false },
];

describe("the Books screen", () => {
  it("sets the books up for an owner when they do not exist yet", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      "GET /kitchen/books": { body: { set: false, years: [], journals: [], may: { write: true, close: true } } },
      "POST /kitchen/books/setup": { status: 201, body: year },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText("First day of the financial year"), { target: { value: "2031-01-01" } });
    fireEvent.change(screen.getByLabelText("Last day of the financial year"), { target: { value: "2031-12-31" } });
    fireEvent.click(screen.getByRole("button", { name: "Set up the books" }));
    await waitFor(() => expect(server.sent("/kitchen/books/setup")).toHaveLength(1));
    expect(server.sent("/kitchen/books/setup")[0]!.body).toEqual({ start: "2031-01-01", end: "2031-12-31" });
  });

  it("sends an entry in whole cents and says when it does not balance", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      "GET /kitchen/books": { body: { set: true, years: [year], journals, may: { write: true, close: true } } },
      "GET /kitchen/books/entries": { body: { entries: [], more: false } },
      "GET /kitchen/books/accounts": { body: { accounts } },
      "POST /kitchen/books/entries": { status: 201, body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    expect(await screen.findByText("No entries in this year yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "New entry" }));
    fireEvent.change(await screen.findByLabelText("Words"), { target: { value: "Takings" } });
    fireEvent.change(screen.getByLabelText("Account of line 1"), { target: { value: "a1" } });
    fireEvent.change(screen.getByLabelText("Debit of line 1"), { target: { value: "12,50" } });
    fireEvent.change(screen.getByLabelText("Account of line 2"), { target: { value: "a2" } });
    expect(screen.getByText("Difference: 12.50")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Credit of line 2"), { target: { value: "12.50" } });
    expect(screen.getByText("The entry balances.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save as a draft" }));
    await waitFor(() => expect(server.sent("/kitchen/books/entries").filter((c) => c.method === "POST")).toHaveLength(1));
    const body = server.sent("/kitchen/books/entries").find((c) => c.method === "POST")!.body as { lines: unknown[] };
    expect(body.lines).toEqual([
      { accountId: "a1", debitCents: 1250, creditCents: 0 },
      { accountId: "a2", debitCents: 0, creditCents: 1250 },
    ]);
  });

  it("offers nothing to change to someone who may only read", async () => {
    rememberAccess("viewer", ["books.read"]);
    fakeServer({
      "GET /kitchen/books": { body: { set: true, years: [year], journals, may: { write: false, close: false } } },
      "GET /kitchen/books/entries": {
        body: {
          entries: [
            {
              id: "e1",
              ref: "MISC draft",
              status: "draft",
              date: "2031-02-01",
              description: "Test",
              totalCents: 500,
              reversesId: null,
              reversedById: null,
            },
          ],
          more: false,
        },
      },
    });
    render(<BooksScreen role="viewer" go={() => {}} />);
    expect(await screen.findByText(/MISC draft/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New entry" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Post MISC draft/ })).toBeNull();
    expect(screen.getByText("You can read the books but not change them.")).toBeTruthy();
  });

  it("books a bill in whole cents and marks one paid", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const bill = {
      id: "b1",
      vendorName: "Metro",
      number: "F-1",
      date: "2031-01-05",
      dueDate: "2031-02-04",
      kind: "invoice",
      totalCents: 12100,
      openCents: 12100,
    };
    const server = fakeServer({
      "GET /kitchen/books": {
        body: {
          set: true,
          years: [year],
          journals,
          vatRates: [
            { code: "A", percent: 21 },
            { code: "C", percent: 6 },
          ],
          may: { write: true, close: true },
        },
      },
      "GET /kitchen/books/entries": { body: { entries: [], more: false } },
      "GET /kitchen/books/bills": { body: { bills: [bill] } },
      "GET /kitchen/books/payables": { body: { rows: [{ vendorName: "Metro", openCents: 12100 }], totals: { openCents: 12100 } } },
      "GET /kitchen/books/accounts": {
        body: { accounts: [...accounts, { id: "a3", code: "601", name: "Purchases", kind: "expense", archived: false }] },
      },
      "POST /kitchen/books/bills": { status: 201, body: { number: "F-2" } },
      "POST /kitchen/books/bills/b1/pay": { body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Bills" }));
    expect(await screen.findByText("Metro · F-1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark F-1 as paid today" }));
    await waitFor(() => expect(server.sent("/kitchen/books/bills/b1/pay")).toHaveLength(1));
    fireEvent.change(await screen.findByLabelText("Supplier"), { target: { value: "Bakker" } });
    fireEvent.change(screen.getByLabelText("Invoice number"), { target: { value: "F-2" } });
    fireEvent.change(screen.getByLabelText("Cost account"), { target: { value: "a3" } });
    fireEvent.change(screen.getByLabelText("Amount before VAT"), { target: { value: "50,00" } });
    fireEvent.change(screen.getByLabelText("VAT"), { target: { value: "C" } });
    fireEvent.click(screen.getByRole("button", { name: "Book the bill" }));
    await waitFor(() => expect(server.sent("/kitchen/books/bills").filter((c) => c.method === "POST")).toHaveLength(1));
    const sent = server.sent("/kitchen/books/bills").find((c) => c.method === "POST")!.body as { lines: unknown[]; vendorName: string };
    expect(sent.vendorName).toBe("Bakker");
    expect(sent.lines).toEqual([{ accountId: "a3", netCents: 5000, vatCode: "C" }]);
  });
});
