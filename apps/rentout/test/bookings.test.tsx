import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { setInstall } from "@foodcost/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

const me = (role: string) => ({ user: { id: "u1", name: "Ana" }, activeCompany: { id: "co1", name: "Gear Hire", role, currency: "EUR" } });
const base = (role = "owner") => ({
  "GET /me": { body: me(role) },
  "GET /kitchen/apps": { body: { rental: true } },
  "GET /kitchen/sites": { body: [{ id: "s1", name: "Depot" }] },
  "GET /rental/customers": { body: [{ id: "c1", kind: "person", name: "Ann", vatNumber: null, archivedAt: null }] },
  "GET /rental/assets": {
    body: [
      {
        id: "a1",
        siteId: "s1",
        name: "Chair",
        category: null,
        kind: "quantity",
        quantity: 10,
        serialNumber: null,
        bufferMinutes: 0,
        note: null,
        archivedAt: null,
      },
    ],
  },
});
const MON = new Date(2031, 5, 2, 9).getTime();
const booking = {
  id: "b1",
  number: "RB2031-0001",
  customerId: "c1",
  customerName: "Ann",
  siteId: "s1",
  from: MON,
  to: MON + 86_400_000,
  status: "request",
  delivery: "pickup",
  items: 1,
  totalCents: 600,
};

beforeEach(() => {
  window.location.hash = "";
  setInstall({ productName: "RentOut", startApp: "rental" });
  vi.stubGlobal("scrollTo", vi.fn());
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("bookings", () => {
  it("lists bookings with the customer and the total", async () => {
    window.location.hash = "bookings";
    fakeServer({ ...base(), "GET /rental/bookings": { body: [booking] } });
    render(<App />);
    expect(await screen.findByText("RB2031-0001 · Ann")).toBeTruthy();
    expect(screen.getByText(/Request · €6\.00/)).toBeTruthy();
  });

  it("hides cancelled bookings until asked", async () => {
    window.location.hash = "bookings";
    fakeServer({ ...base(), "GET /rental/bookings": { body: [{ ...booking, status: "cancelled" }] } });
    render(<App />);
    expect(await screen.findByText("No bookings yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show cancelled" }));
    expect(await screen.findByText("RB2031-0001 · Ann")).toBeTruthy();
  });

  it("offers no new booking to someone who may only read", async () => {
    window.location.hash = "bookings";
    fakeServer({ ...base("viewer"), "GET /rental/bookings": { body: [{ ...booking, totalCents: undefined }] } });
    render(<App />);
    expect(await screen.findByText("RB2031-0001 · Ann")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "New booking" })).toBeNull();
    expect(screen.queryByText(/€/)).toBeNull();
  });

  it("sends a new booking with the period as moments and a typed price in cents", async () => {
    window.location.hash = "bookings/new";
    const server = fakeServer({ ...base(), "POST /rental/bookings": { status: 201, body: { id: "b9" } } });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Customer"), { target: { value: "c1" } });
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2031-06-02" } });
    fireEvent.change(screen.getByLabelText("Until"), { target: { value: "2031-06-03" } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Price of this line"), { target: { value: "12,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/rental/bookings")).toHaveLength(1));
    expect(server.sent("/rental/bookings")[0]!.body).toMatchObject({
      customerId: "c1",
      siteId: "s1",
      from: new Date(2031, 5, 2, 9).getTime(),
      to: new Date(2031, 5, 3, 17).getTime(),
      delivery: "pickup",
      lines: [{ assetId: "a1", qty: 4, priceCents: 1250 }],
    });
  });

  it("shows the server's words next to the field", async () => {
    window.location.hash = "bookings/new";
    fakeServer({
      ...base(),
      "POST /rental/bookings": {
        status: 400,
        body: { error: "Only 6 of Chair are free for those dates, and you asked for 9.", field: "lines" },
      },
    });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Customer"), { target: { value: "c1" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Only 6 of Chair are free/)).toBeTruthy();
  });

  it("confirms a request with one tap", async () => {
    window.location.hash = "bookings/b1";
    const server = fakeServer({
      ...base(),
      "GET /rental/bookings/b1": {
        body: {
          ...booking,
          note: null,
          deliveryFeeCents: 0,
          lines: [{ id: "l1", assetId: "a1", assetName: "Chair", qty: 4, priceCents: 600, typed: false }],
        },
      },
      "POST /rental/bookings/b1/status": { body: { ok: true } },
    });
    render(<App />);
    expect(await screen.findByText("Chair × 4: €6.00")).toBeTruthy();
    expect(screen.getByText("Total: €6.00")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(server.sent("/rental/bookings/b1/status")).toHaveLength(1));
    expect(server.sent("/rental/bookings/b1/status")[0]!.body).toEqual({ status: "confirmed" });
  });
});

describe("customers", () => {
  it("sends a new customer with the details typed", async () => {
    window.location.hash = "customers/new";
    const server = fakeServer({ ...base(), "POST /rental/customers": { status: 201, body: { id: "c9" } } });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Bo" } });
    fireEvent.change(screen.getByLabelText("Email"), { target: { value: "bo@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/rental/customers")).toHaveLength(1));
    expect(server.sent("/rental/customers")[0]!.body).toMatchObject({ kind: "person", name: "Bo", email: "bo@example.com" });
  });

  it("asks for a VAT number only for a business", async () => {
    window.location.hash = "customers/new";
    fakeServer(base());
    render(<App />);
    await screen.findByLabelText("Name");
    expect(screen.queryByLabelText("VAT number")).toBeNull();
    fireEvent.change(screen.getByLabelText("Who rents"), { target: { value: "business" } });
    expect(screen.getByLabelText("VAT number")).toBeTruthy();
  });
  it("hands over with the checks that were tapped and the customer's typed name", async () => {
    window.location.hash = "bookings/b1";
    const server = fakeServer({
      ...base(),
      "GET /rental/bookings/b1": {
        body: {
          ...booking,
          status: "confirmed",
          note: null,
          deliveryFeeCents: 0,
          lines: [{ id: "l1", assetId: "a1", assetName: "Chair", qty: 4, priceCents: 600, typed: false }],
        },
      },
      "GET /rental/bookings/b1/deposit": { body: { cents: 5000, state: "held", keptCents: 0, note: null } },
      "GET /rental/bookings/b1/handover": {
        body: {
          out: [
            {
              lineId: "l1",
              assetName: "Chair",
              qty: 4,
              checks: [
                { id: "k1", label: "Clean" },
                { id: "k2", label: "Whole" },
              ],
              done: null,
            },
          ],
          back: [],
        },
      },
      "GET /rental/bookings/b1/files": { body: [] },
      "GET /rental/damage": { body: [] },
      "POST /rental/bookings/b1/hand-out": { body: { ok: true } },
    });
    render(<App />);
    expect(await screen.findByText("Deposit of €50.00 taken and held.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Whole" }));
    fireEvent.change(screen.getByLabelText("Customer's name, typed as their signature"), { target: { value: "Ann" } });
    fireEvent.click(screen.getByRole("button", { name: "Hand over the items" }));
    await waitFor(() => expect(server.sent("/rental/bookings/b1/hand-out")).toHaveLength(1));
    expect(server.sent("/rental/bookings/b1/hand-out")[0]!.body).toEqual({
      signedName: "Ann",
      lines: [{ lineId: "l1", ok: ["k1"], note: "" }],
    });
  });
  it("shows what goes on the invoice and makes it with the chosen VAT rate", async () => {
    window.location.hash = "bookings/b1";
    const server = fakeServer({
      ...base(),
      "GET /rental/bookings/b1": {
        body: {
          ...booking,
          status: "confirmed",
          note: null,
          deliveryFeeCents: 0,
          lines: [{ id: "l1", assetId: "a1", assetName: "Chair", qty: 4, priceCents: 600, typed: false }],
        },
      },
      "GET /rental/bookings/b1/deposit": { body: { cents: 5000, state: "none", keptCents: 0, note: null } },
      "GET /rental/bookings/b1/handover": { body: { out: [], back: [] } },
      "GET /rental/bookings/b1/files": { body: [] },
      "GET /rental/damage": { body: [] },
      "GET /rental/bookings/b1/invoice": {
        body: {
          may: true,
          accountingOn: true,
          billable: true,
          vatPercent: 21,
          rates: [0, 6, 12, 21],
          netCents: 600,
          vatCents: 126,
          totalCents: 726,
          lines: [{ description: "RB2031-0001 Chair × 4", netCents: 600 }],
          depositCents: 5000,
          made: null,
        },
      },
      "POST /rental/bookings/b1/invoice": { body: { saleId: "s1", number: "2031/0001", totalCents: 726 } },
    });
    render(<App />);
    await waitFor(() => expect(screen.getByRole("heading", { name: "Invoice" })).toBeTruthy());
    expect(await screen.findByText("Total: €7.26")).toBeTruthy();
    expect(screen.getByText("The deposit of €50.00 is held, not invoiced.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Make the invoice" }));
    const made = () => server.sent("/rental/bookings/b1/invoice").filter((x) => x.method === "POST");
    await waitFor(() => expect(made()).toHaveLength(1));
    expect(made()[0]!.body).toEqual({ vatPercent: 21 });
  });
  it("shows the report for a period with money for a money reader", async () => {
    window.location.hash = "reports";
    fakeServer({
      ...base(),
      "GET /rental/reports": {
        body: {
          assets: [
            {
              assetId: "a1",
              name: "Chair",
              bookings: 2,
              heldDays: 8,
              utilisationPercent: 27,
              idleDays: 22,
              revenueCents: 4000,
              damageCostCents: 0,
            },
          ],
          totals: { bookings: 2, heldDays: 8, revenueCents: 4000, damageCostCents: 0 },
          deposits: { count: 1, heldCents: 2500 },
          damageOpen: 0,
        },
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Show the report" }));
    expect(await screen.findByText(/Chair: 2 rentals, 8 days out, used 27%, 22 days idle/)).toBeTruthy();
    expect(screen.getByText("1 deposit is held now, €25.00.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Download as a spreadsheet file" })).toBeTruthy();
  });
});
