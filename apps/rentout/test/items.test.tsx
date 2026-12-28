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
});
const drill = {
  id: "a1",
  siteId: "s1",
  name: "Drill",
  category: "Tools",
  kind: "quantity",
  quantity: 3,
  serialNumber: null,
  bufferMinutes: 30,
  note: null,
  archivedAt: null,
  rates: [{ per: "day", priceCents: 2500, minPeriods: 1 }],
  purchaseValueCents: 12000,
  replacementValueCents: 15000,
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

describe("items", () => {
  it("lists the items with how many there are", async () => {
    window.location.hash = "items";
    fakeServer({ ...base(), "GET /rental/assets": { body: [drill] } });
    render(<App />);
    expect(await screen.findByText("Drill")).toBeTruthy();
    expect(screen.getByText(/Tools · 3 in stock/)).toBeTruthy();
  });

  it("sends a new quantity item with its day price in cents", async () => {
    window.location.hash = "items/new";
    const server = fakeServer({ ...base(), "POST /rental/assets": { status: 201, body: { id: "a9" } } });
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Saw" } });
    fireEvent.change(screen.getByLabelText("How it is kept"), { target: { value: "quantity" } });
    fireEvent.change(screen.getByLabelText("How many"), { target: { value: "4" } });
    fireEvent.change(screen.getByLabelText("Price per day"), { target: { value: "12,50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.sent("/rental/assets")).toHaveLength(1));
    expect(server.sent("/rental/assets")[0]!.body).toMatchObject({
      siteId: "s1",
      name: "Saw",
      kind: "quantity",
      quantity: 4,
      rates: [{ per: "day", priceCents: 1250, minPeriods: 1 }],
    });
  });

  it("shows the server's words next to the field that is wrong", async () => {
    window.location.hash = "items/new";
    fakeServer({ ...base(), "POST /rental/assets": { status: 400, body: { error: "Give the item a name.", field: "name" } } });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    expect(await screen.findByText("Give the item a name.")).toBeTruthy();
  });

  it("leaves the prices out for someone without the price right", async () => {
    window.location.hash = "items/a1";
    fakeServer({
      ...base("rental_staff"),
      "GET /rental/assets/a1": { body: { ...drill, rates: undefined, purchaseValueCents: undefined, replacementValueCents: undefined } },
      "GET /rental/assets/a1/calendar": {
        body: { assetId: "a1", total: 3, timeZone: "Europe/Brussels", days: [{ day: "2031-06-01", free: 2 }] },
      },
      "GET /rental/assets/a1/blocks": { body: [] },
    });
    render(<App />);
    expect(await screen.findByDisplayValue("Drill")).toBeTruthy();
    expect(screen.queryByLabelText("Price per day")).toBeNull();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(await screen.findByText("2031-06-01: 2 free of 3")).toBeTruthy();
  });

  it("takes some units out of use for a period", async () => {
    window.location.hash = "items/a1";
    const server = fakeServer({
      ...base(),
      "GET /rental/assets/a1": { body: drill },
      "GET /rental/assets/a1/calendar": { body: { assetId: "a1", total: 3, timeZone: "Europe/Brussels", days: [] } },
      "GET /rental/assets/a1/blocks": { body: [] },
      "POST /rental/assets/a1/blocks": { status: 201, body: { id: "b1" } },
    });
    render(<App />);
    await screen.findByText("Not taken out of use.");
    fireEvent.change(screen.getByLabelText("From"), { target: { value: "2031-06-02" } });
    fireEvent.change(screen.getByLabelText("Until"), { target: { value: "2031-06-03" } });
    fireEvent.change(screen.getByLabelText("How many", { selector: "input[type=number]:not([value='3'])" }), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Why"), { target: { value: "Service" } });
    fireEvent.click(screen.getByRole("button", { name: "Take out of use" }));
    await waitFor(() => expect(server.sent("/rental/assets/a1/blocks").some((c) => c.method === "POST")).toBe(true));
    const sent = server.sent("/rental/assets/a1/blocks").find((c) => c.method === "POST")!.body as Record<string, unknown>;
    expect(sent).toMatchObject({ qty: 2, reason: "Service" });
    expect(typeof sent.from).toBe("number");
    expect((sent.to as number) - (sent.from as number)).toBeGreaterThan(0);
  });
});

describe("is it free?", () => {
  it("asks for the period and lists what is free", async () => {
    window.location.hash = "free";
    const server = fakeServer({
      ...base(),
      "GET /rental/availability": {
        body: [
          { assetId: "a1", name: "Drill", category: null, kind: "quantity", siteId: "s1", total: 3, free: 2 },
          { assetId: "a2", name: "Ladder", category: null, kind: "single", siteId: "s1", total: 1, free: 0 },
        ],
      },
    });
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "Check" }));
    expect(await screen.findByText("Drill: 2 free of 3")).toBeTruthy();
    expect(screen.getByText("Ladder: not free")).toBeTruthy();
    expect(server.calls.some((c) => c.path.startsWith("/rental/availability?from="))).toBe(true);
  });
});
