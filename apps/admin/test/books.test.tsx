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
    expect((await screen.findAllByText("Metro · F-1")).length).toBeGreaterThan(0);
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

  it("saves a supplier's details and makes a payment file for the ticked bills", async () => {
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
        body: { set: true, years: [year], journals, vatRates: [{ code: "A", percent: 21 }], may: { write: true, close: true } },
      },
      "GET /kitchen/books/entries": { body: { entries: [], more: false } },
      "GET /kitchen/books/suppliers": { body: { suppliers: [{ id: "v1", name: "Metro", hasIban: false }] } },
      "GET /kitchen/books/suppliers/v1": { body: { vatNumber: null, address: null, iban: null, canSeal: true } },
      "PUT /kitchen/books/suppliers/v1": { body: { ok: true } },
      "GET /kitchen/books/bills": { body: { bills: [bill] } },
      "GET /kitchen/books/payables": { body: { rows: [], totals: { openCents: 0 } } },
      "GET /kitchen/confirm-password": { body: { recent: true } },
      "POST /kitchen/books/payments/sepa": { body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Suppliers" }));
    fireEvent.change(await screen.findByLabelText("Bank account (IBAN)"), { target: { value: "BE68 5390 0754 7034" } });
    fireEvent.change(screen.getByLabelText("VAT number"), { target: { value: "BE0123456789" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the details" }));
    await waitFor(() => expect(server.sent("/kitchen/books/suppliers/v1").filter((c) => c.method === "PUT")).toHaveLength(1));
    expect(server.sent("/kitchen/books/suppliers/v1").find((c) => c.method === "PUT")!.body).toEqual({
      vatNumber: "BE0123456789",
      address: "",
      iban: "BE68 5390 0754 7034",
    });

    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:x", revokeObjectURL: () => {} }));
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    fireEvent.click(screen.getByRole("button", { name: "Bills" }));
    fireEvent.click(await screen.findByLabelText("Pay F-1 to Metro"));
    fireEvent.change(screen.getByLabelText("Name on your bank account"), { target: { value: "Bistro" } });
    fireEvent.change(screen.getByLabelText("Your bank account (IBAN)"), { target: { value: "BE68539007547034" } });
    fireEvent.click(screen.getByRole("button", { name: "Make the payment file" }));
    await waitFor(() => expect(server.sent("/kitchen/books/payments/sepa")).toHaveLength(1));
    expect(server.sent("/kitchen/books/payments/sepa")[0]!.body).toMatchObject({
      billIds: ["b1"],
      debtorName: "Bistro",
      debtorIban: "BE68539007547034",
    });
    expect(await screen.findByText(/The file is ready and was downloaded: 1 payments, 121.00 in all/)).toBeTruthy();
  });

  const rates = [
    { code: "A", percent: 21 },
    { code: "B", percent: 12 },
  ];
  const open = {
    "GET /kitchen/books": { body: { set: true, years: [year], journals, vatRates: rates, may: { write: true, close: true } } },
    "GET /kitchen/books/entries": { body: { entries: [], more: false } },
  };

  it("fills the takings from the till, then books them in whole cents", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/takings": {
        body: { days: [{ date: "2031-01-03", entryId: "e1", ref: "SAL/2031/0001", totalCents: 5000, reversed: false }] },
      },
      "GET /kitchen/books/takings/from-till": {
        body: {
          date: "2031-01-04",
          tickets: 2,
          sales: [{ vatCode: "A", grossCents: 12100 }],
          payments: [{ method: "card", cents: 12100 }],
        },
      },
      "POST /kitchen/books/takings": { status: 201, body: { ref: "SAL/2031/0002" } },
    });
    render(<BooksScreen role="owner" go={() => {}} tillOn />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Takings" }));
    expect(await screen.findByText(/SAL\/2031\/0001/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Day"), { target: { value: "2031-01-04" } });
    fireEvent.click(screen.getByRole("button", { name: "Fill in from the till" }));
    await screen.findByText(/Filled in from 2 tickets/);
    expect((screen.getByLabelText("Sold at VAT A (21%)") as HTMLInputElement).value).toBe("121.00");
    expect((screen.getByLabelText("Paid by card") as HTMLInputElement).value).toBe("121.00");
    fireEvent.click(screen.getByRole("button", { name: "Book the takings" }));
    await waitFor(() => expect(server.sent("/kitchen/books/takings").filter((c) => c.method === "POST")).toHaveLength(1));
    expect(server.sent("/kitchen/books/takings").find((c) => c.method === "POST")!.body).toEqual({
      date: "2031-01-04",
      sales: [{ vatCode: "A", grossCents: 12100 }],
      payments: [{ method: "card", cents: 12100 }],
    });
  });

  it("offers no till button without the till, and issues an invoice to a customer", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const sale = {
      id: "s1",
      customerName: "Catering Co",
      number: "2031/0001",
      dueDate: "2031-02-04",
      kind: "invoice",
      totalCents: 12100,
      openCents: 12100,
    };
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/takings": { body: { days: [] } },
      "GET /kitchen/books/sales": { body: { sales: [sale] } },
      "GET /kitchen/books/receivables": {
        body: { rows: [{ customerName: "Catering Co", openCents: 12100 }], totals: { openCents: 12100 } },
      },
      "GET /kitchen/books/customers": {
        body: { customers: [{ id: "c1", name: "Catering Co", vatNumber: null, paymentDays: 14, archived: false }] },
      },
      "GET /kitchen/books/accounts": {
        body: { accounts: [{ id: "a7", code: "7000", name: "Sales at 21% VAT", kind: "income", archived: false }] },
      },
      "POST /kitchen/books/sales": { status: 201, body: { number: "2031/0002" } },
      "POST /kitchen/books/sales/s1/receive": { body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Takings" }));
    await screen.findByText("No takings booked yet.");
    expect(screen.queryByRole("button", { name: "Fill in from the till" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Sales" }));
    expect(await screen.findByText("2031/0001 · Catering Co")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark 2031/0001 as received today" }));
    await waitFor(() => expect(server.sent("/kitchen/books/sales/s1/receive")).toHaveLength(1));
    fireEvent.change(await screen.findByLabelText("Customer"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("Income account"), { target: { value: "a7" } });
    fireEvent.change(screen.getByLabelText("Amount before VAT"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Issue the invoice" }));
    await waitFor(() => expect(server.sent("/kitchen/books/sales").filter((c) => c.method === "POST")).toHaveLength(1));
    const sent = server.sent("/kitchen/books/sales").find((c) => c.method === "POST")!.body as { customerId: string; lines: unknown[] };
    expect(sent.customerId).toBe("c1");
    expect(sent.lines).toEqual([{ accountId: "a7", netCents: 10000, vatCode: "A" }]);
  });

  it("shows an invoice as a page and asks for the business details once", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const sale = {
      id: "s1",
      customerName: "Catering Co",
      number: "2031/0001",
      dueDate: "2031-02-04",
      kind: "invoice",
      totalCents: 12100,
      openCents: 12100,
    };
    const doc = (complete: boolean) => ({
      kind: "invoice",
      number: "2031/0001",
      date: "2031-01-05",
      dueDate: "2031-02-04",
      seller: {
        name: complete ? "Mine BV" : "",
        address: complete ? "Main St 1" : "",
        vatNumber: complete ? "BE0987654321" : "",
        iban: "",
        email: "",
        phone: "",
        footer: "",
      },
      sellerComplete: complete,
      customer: { name: "Catering Co", vatNumber: null, address: null },
      lines: [{ description: "Catering", netCents: 10000, vatCode: "A", vatPercent: 21, vatCents: 2100 }],
      vat: [{ code: "A", percent: 21, netCents: 10000, vatCents: 2100 }],
      netCents: 10000,
      vatCents: 2100,
      totalCents: 12100,
      receivedCents: 0,
      openCents: 12100,
      note: null,
    });
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/takings": { body: { days: [] } },
      "GET /kitchen/books/sales": { body: { sales: [sale] } },
      "GET /kitchen/books/receivables": { body: { rows: [], totals: { openCents: 0 } } },
      "GET /kitchen/books/customers": { body: { customers: [] } },
      "GET /kitchen/books/accounts": { body: { accounts: [] } },
      "GET /kitchen/books/sales/s1/invoice": { body: doc(false) },
      "PUT /kitchen/books/seller": { body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Sales" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show invoice 2031/0001" }));
    fireEvent.change(await screen.findByLabelText("Business name"), { target: { value: "Mine BV" } });
    fireEvent.click(screen.getByRole("button", { name: "Save my details" }));
    await waitFor(() => expect(server.sent("/kitchen/books/seller")).toHaveLength(1));
    expect((server.sent("/kitchen/books/seller")[0]!.body as { name: string }).name).toBe("Mine BV");
    expect(screen.getByRole("button", { name: "Print or save as PDF" })).toBeTruthy();
  });

  it("asks for the Peppol file of an invoice and shows what is missing when it is refused", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const sale = {
      id: "s1",
      customerName: "Catering Co",
      number: "2031/0001",
      dueDate: "2031-02-04",
      kind: "invoice",
      totalCents: 12100,
      openCents: 12100,
    };
    const doc = {
      kind: "invoice",
      number: "2031/0001",
      date: "2031-01-05",
      dueDate: "2031-02-04",
      seller: { name: "Mine BV", address: "Main St 1", vatNumber: "BE0987654321", iban: "", email: "", phone: "", footer: "" },
      sellerComplete: true,
      customer: { name: "Catering Co", vatNumber: null, address: null },
      lines: [],
      vat: [],
      netCents: 0,
      vatCents: 0,
      totalCents: 0,
      receivedCents: 0,
      openCents: 0,
      note: null,
    };
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/takings": { body: { days: [] } },
      "GET /kitchen/books/sales": { body: { sales: [sale] } },
      "GET /kitchen/books/receivables": { body: { rows: [], totals: { openCents: 0 } } },
      "GET /kitchen/books/customers": { body: { customers: [] } },
      "GET /kitchen/books/accounts": { body: { accounts: [] } },
      "GET /kitchen/books/sales/s1/invoice": { body: doc },
      "GET /kitchen/books/sales/s1/peppol": { status: 400, body: { error: "The customer needs a Belgian VAT number." } },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Sales" }));
    fireEvent.click(await screen.findByRole("button", { name: "Show invoice 2031/0001" }));
    fireEvent.click(await screen.findByRole("button", { name: "Download Peppol file" }));
    expect(await screen.findByText("The customer needs a Belgian VAT number.")).toBeTruthy();
    expect(server.sent("/kitchen/books/sales/s1/peppol")).toHaveLength(1);
  });

  it("books a bank line on a suggestion or an account, and sets one aside", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const line = (id: string, message: string, amountCents: number, suggestions: unknown[]) => ({
      id,
      date: "2031-01-20",
      amountCents,
      counterparty: "Metro",
      message,
      status: "open",
      bookedAs: null,
      suggestions,
    });
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/bank/status": { body: { open: 2, booked: 0, bookBalanceCents: 0 } },
      "GET /kitchen/books/bank/lines": {
        body: {
          more: false,
          lines: [
            line("l1", "F-1", -12100, [{ kind: "bill", id: "b1", label: "Bill F-1 from Metro", reason: "The number is in the message" }]),
            line("l2", "Kosten", -310, []),
          ],
        },
      },
      "POST /kitchen/books/bank/lines/l1/book": { body: {} },
      "POST /kitchen/books/bank/lines/l2/book": { body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Bank" }));
    expect(await screen.findByText(/2 lines wait to be booked/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Book as Bill F-1 from Metro" }));
    await waitFor(() => expect(server.sent("/kitchen/books/bank/lines/l1/book")).toHaveLength(1));
    expect(server.sent("/kitchen/books/bank/lines/l1/book")[0]!.body).toEqual({ kind: "bill", id: "b1" });
    const second = (await screen.findAllByLabelText("Or book on account number"))[1]!;
    fireEvent.click(screen.getAllByRole("button", { name: "Book on this account" })[1]!);
    expect(await screen.findByText("Type an account number first.")).toBeTruthy();
    fireEvent.change((await screen.findAllByLabelText("Or book on account number"))[1] ?? second, { target: { value: "656" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Book on this account" })[1]!);
    await waitFor(() => expect(server.sent("/kitchen/books/bank/lines/l2/book")).toHaveLength(1));
    expect(server.sent("/kitchen/books/bank/lines/l2/book")[0]!.body).toEqual({ kind: "account", code: "656" });
  });

  it("counts the cash in whole cents and says what the difference was", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/cash": { body: { openingCents: 0, closingCents: 8000, rows: [] } },
      "GET /kitchen/books/cash/counts": { body: { counts: [] } },
      "POST /kitchen/books/cash/counts": {
        status: 201,
        body: { id: "c1", date: "2031-02-03", countedCents: 7750, expectedCents: 8000, differenceCents: -250 },
      },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Cash" }));
    expect(await screen.findByText("No cash moves in this period.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Counted"), { target: { value: "77,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the count" }));
    await waitFor(() => expect(server.sent("/kitchen/books/cash/counts").filter((c) => c.method === "POST")).toHaveLength(1));
    const sent = server.sent("/kitchen/books/cash/counts").find((c) => c.method === "POST")!.body as { countedCents: number };
    expect(sent.countedCents).toBe(7750);
    expect(await screen.findByText("Counted 77.50; the books expected 80.00. The difference is -2.50.")).toBeTruthy();
  });
  it("lists what the tills counted and books a difference with one tap", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/cash": { body: { openingCents: 0, closingCents: 0, rows: [] } },
      "GET /kitchen/books/cash/counts": { body: { counts: [] } },
      "GET /kitchen/books/cash/till-counts": {
        body: {
          counts: [
            {
              countId: "c1",
              date: "2031-02-03",
              terminalId: "T1",
              expectedCents: 24500,
              countedCents: 24000,
              differenceCents: -500,
              note: null,
              settled: false,
            },
            {
              countId: "c2",
              date: "2031-02-03",
              terminalId: "T2",
              expectedCents: 10000,
              countedCents: 10000,
              differenceCents: 0,
              note: null,
              settled: true,
            },
          ],
        },
      },
      "POST /kitchen/books/cash/till-counts/c1/book": { status: 201, body: { entryId: "e1" } },
    });
    render(<BooksScreen role="owner" go={() => {}} tillOn />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Cash" }));
    expect(await screen.findByText("2031-02-03 · till T1")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Book the .* difference$/ })).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Book the 5.00 difference" }));
    await waitFor(() => expect(server.sent("/kitchen/books/cash/till-counts/c1/book")).toHaveLength(1));
    expect(await screen.findByText("The difference is booked in the cash book.")).toBeTruthy();
  });
  it("shows the VAT grids and records a filing with the day typed", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/vat": {
        body: {
          period: { kind: "quarter", number: 1, from: "2031-01-01", to: "2031-03-31" },
          grids: { "03": 30000, "54": 6300, "59": 2100, "71": 4200, "72": 0 },
          outsideCents: 0,
          withoutCode: 0,
          check: { expected54Cents: 6300, differenceCents: 0 },
          filed: null,
          doubts: [],
        },
      },
      "GET /kitchen/books/vat/returns": { body: { returns: [] } },
      "POST /kitchen/books/vat/filed": { status: 201, body: {} },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "VAT" }));
    expect(await screen.findByText("Return from 2031-01-01 to 2031-03-31")).toBeTruthy();
    expect(screen.getByText("Amount to pay")).toBeTruthy();
    expect(screen.getByText("42.00")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Day you filed"), { target: { value: "2031-04-10" } });
    fireEvent.click(screen.getByRole("button", { name: "I filed it" }));
    await waitFor(() => expect(server.sent("/kitchen/books/vat/filed")).toHaveLength(1));
    expect(server.sent("/kitchen/books/vat/filed")[0]!.body).toMatchObject({ quarter: 1, filedOn: "2031-04-10" });
  });
  it("sends a wage journal file and shows the draft lines it made", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "POST /kitchen/books/wages/import": {
        status: 201,
        body: {
          entryId: "e1",
          date: "2031-01-31",
          lines: [
            { code: "455", name: "Wages payable", debitCents: 0, creditCents: 10000 },
            { code: "620", name: "Wages", debitCents: 10000, creditCents: 0 },
          ],
          skipped: [],
        },
      },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Wages" }));
    const file = new File(["Account;Debit;Credit\n620;100,00;\n455;;100,00\n"], "wages.csv", { type: "text/csv" });
    Object.defineProperty(file, "arrayBuffer", { value: async () => new TextEncoder().encode("x").buffer });
    fireEvent.change(await screen.findByLabelText("Wage journal file"), { target: { files: [file] } });
    fireEvent.click(screen.getByRole("button", { name: "Read the file" }));
    expect(await screen.findByText("Saved as a draft entry dated 2031-01-31. Post it from Entries when it looks right.")).toBeTruthy();
    expect(screen.getByText("620 Wages")).toBeTruthy();
    expect(server.sent("/kitchen/books/wages/import")).toHaveLength(1);
  });
  it("shows the year end check and closes the year after the password is confirmed", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/years/y1/end": {
        body: {
          year,
          items: [{ level: "warn", key: "bankOpen", count: 2, cents: 1250, detail: null }],
          revenueCents: 5000,
          costsCents: 2000,
          resultCents: 3000,
          hasNext: false,
          canClose: true,
        },
      },
      "GET /kitchen/confirm-password": { body: { recent: true } },
      "POST /kitchen/books/years/y1/close-and-carry": { body: { nextYearId: "y2", entryId: "e1" } },
    });
    render(<BooksScreen role="owner" go={() => {}} />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Year end" }));
    expect(await screen.findByText("2 bank lines of this year are not booked yet, together 12.50.")).toBeTruthy();
    expect(screen.getByText("30.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close this year" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, close the year and open the next" }));
    await waitFor(() => expect(server.sent("/kitchen/books/years/y1/close-and-carry")).toHaveLength(1));
  });
  it("shows food and staff against income per month, and the till against the books only when the till is on", async () => {
    rememberAccess("owner", ["books.read", "books.write", "books.close"]);
    const server = fakeServer({
      ...open,
      "GET /kitchen/books/figures": {
        body: {
          months: [{ month: "2031-01", revenueCents: 20000, foodCents: 5000, staffCents: 6000, otherCostsCents: 1000, resultCents: 8000 }],
        },
      },
      "GET /kitchen/books/figures/till": {
        body: { months: [{ month: "2031-01", tillCents: 18150, bookedCents: 12100, differenceCents: 6050 }], unbookedDays: ["2031-01-07"] },
      },
    });
    render(<BooksScreen role="owner" go={() => {}} tillOn />);
    await screen.findByText("No entries in this year yet.");
    fireEvent.click(screen.getByRole("button", { name: "Figures" }));
    expect(await screen.findByText("2031-01 · income 200.00")).toBeTruthy();
    expect(screen.getByText("Food 50.00 (25% of income) · staff 60.00 (30% of income)")).toBeTruthy();
    expect(await screen.findByText("Days with till sales and no takings entry yet: 2031-01-07.")).toBeTruthy();
    expect(server.sent("/kitchen/books/figures/till").length).toBeGreaterThan(0);
  });
});
