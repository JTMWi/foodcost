import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { BookOrder } from "../src/screens/BookOrder.tsx";
import { fakeServer } from "./server.ts";

/* Front of house books the dishes of one table as one order for the kitchen: a table or a name, dishes with how many, no prices. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const menu = {
  dishes: [
    { id: "m1", name: "Penne", category: "Pasta", course: "main", soldOut: false },
    { id: "m2", name: "Steak", category: "Mains", course: "main", soldOut: false },
    { id: "m3", name: "Tiramisu", category: null, course: null, soldOut: true },
  ],
  courses: [],
};

describe("booking an order for the kitchen", () => {
  it("sends the table, the dishes with how many and their notes as one order, then starts a new one", async () => {
    rememberAccess("floor", ["order.read", "order.book"]);
    let booked = 0;
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": { body: menu },
      "GET /kitchen/orders/board": { body: { orders: [] } },
      "GET /kitchen/orders/open": () => ({
        body: {
          orders: booked ? [{ id: "o1", label: "Table 4", lines: [{ id: "l1", name: "Penne", qty: 2, acceptedAt: 5, doneAt: null }] }] : [],
        },
      }),
      "POST /kitchen/orders": () => {
        booked += 1;
        return { status: 201, body: { id: "o1" } };
      },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    // A sold-out dish is named, not offered.
    expect(await screen.findByText("Tiramisu is sold out")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add Tiramisu" })).toBeNull();
    expect(await screen.findByText("The kitchen has no open orders.")).toBeTruthy();
    // Without a table or a dish nothing is sent.
    fireEvent.change(screen.getByLabelText(/^Table or name/), { target: { value: "  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    expect(await screen.findByText("Say which table or name the order is for.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Table or name/), { target: { value: " Table 4 " } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    expect(await screen.findByText("Add at least one dish.")).toBeTruthy();
    expect(server.sent("/kitchen/orders").filter((c) => c.method === "POST")).toHaveLength(0);
    // Three taps on penne and one back is two; a steak comes and goes.
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole("button", { name: "Add Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "One Penne less" }));
    expect(screen.getByText("2 × Penne")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Add Steak" }));
    fireEvent.click(screen.getByRole("button", { name: "One Steak less" }));
    expect(screen.queryByText("1 × Steak")).toBeNull();
    fireEvent.change(screen.getByLabelText(/^Note for Penne/), { target: { value: "no cheese" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    expect(await screen.findByText("The order for Table 4 is with the kitchen.")).toBeTruthy();
    expect(server.sent("/kitchen/orders").find((c) => c.method === "POST")!.body).toEqual({
      siteId: "s1",
      label: "Table 4",
      lines: [{ menuItemId: "m1", qty: 2, note: "no cheese" }],
    });
    // The form is empty again and the order shows as with the kitchen.
    await waitFor(() => expect((screen.getByLabelText(/^Table or name/) as HTMLInputElement).value).toBe(""));
    expect(screen.queryByText("2 × Penne")).toBeNull();
    expect(await screen.findByText("2 × Penne, being made")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/€|price/i);
  });

  it("sends dine in or takeout and the number of guests only when they are given", async () => {
    rememberAccess("floor", ["order.read", "order.book"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": { body: menu },
      "GET /kitchen/orders/open": { body: { orders: [] } },
      "GET /kitchen/orders/board": { body: { orders: [] } },
      "POST /kitchen/orders": { status: 201, body: { id: "o1" } },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    await screen.findByText("Tiramisu is sold out");
    fireEvent.change(screen.getByLabelText(/^Table or name/), { target: { value: "T8" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Penne" }));
    fireEvent.change(screen.getByLabelText(/^Dine in or takeout/), { target: { value: "takeout" } });
    fireEvent.change(screen.getByLabelText(/^Number of guests/), { target: { value: "4" } });
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    await screen.findByText("The order for T8 is with the kitchen.");
    expect(server.sent("/kitchen/orders").find((c) => c.method === "POST")!.body).toEqual({
      siteId: "s1",
      label: "T8",
      kind: "takeout",
      guests: 4,
      lines: [{ menuItemId: "m1", qty: 1 }],
    });
  });

  it("keeps the order when the server refuses it, and says why", async () => {
    rememberAccess("floor", ["order.book"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": { body: menu },
      "POST /kitchen/orders": { status: 400, body: { error: "That dish is no longer on the menu." } },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/^Table or name/), { target: { value: "Anna" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Steak" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    expect(await screen.findByText("That dish is no longer on the menu.")).toBeTruthy();
    expect(screen.getByText("1 × Steak")).toBeTruthy();
    // Someone who may not read orders is not shown the kitchen's list, and it is not asked for.
    expect(screen.queryByText("With the kitchen now")).toBeNull();
    expect(server.sent("/kitchen/orders/open")).toHaveLength(0);
  });

  it("parks an order for a time today, lists it, and lets it go now or be taken off", async () => {
    rememberAccess("floor", ["order.read", "order.book"]);
    const at = new Date();
    at.setHours(23, 59, 0, 0);
    const later = at.getTime();
    let waiting = false;
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": { body: menu },
      "GET /kitchen/orders/open": { body: { orders: [] } },
      "GET /kitchen/orders/board": { body: { orders: [] } },
      "GET /kitchen/orders/parked": () => ({
        body: { orders: waiting ? [{ id: "p1", label: "Table 9", readyAt: later, lines: [{ id: "l1", name: "Penne", qty: 2 }] }] : [] },
      }),
      "POST /kitchen/orders": () => {
        waiting = true;
        return { status: 201, body: { id: "p1" } };
      },
      "POST /kitchen/orders/p1/release": () => {
        waiting = false;
        return { body: { order: {} } };
      },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/^Table or name/), { target: { value: "Table 9" } });
    // A time that has passed is refused before anything is sent.
    fireEvent.change(screen.getByLabelText(/^Wanted at/), { target: { value: "00:00" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    expect(await screen.findByText("That time has already passed.")).toBeTruthy();
    expect(server.sent("/kitchen/orders").filter((c) => c.method === "POST")).toHaveLength(0);
    fireEvent.change(screen.getByLabelText(/^Wanted at/), { target: { value: "23:59" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    expect(await screen.findByText(/The order for Table 9 is saved for/)).toBeTruthy();
    const body = server.sent("/kitchen/orders").find((c) => c.method === "POST")!.body as { readyAt: number };
    expect(body.readyAt).toBe(later);
    expect(await screen.findByText("Saved for later")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send Table 9 to the kitchen now" }));
    await waitFor(() => expect(screen.queryByText("Saved for later")).toBeNull());
    expect(server.sent("/kitchen/orders/p1/release")).toHaveLength(1);
  });

  it("lists the orders on the wait time screen and lets a server mark one handed over", async () => {
    rememberAccess("floor", ["order.read", "order.book"]);
    let handed = false;
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": { body: menu },
      "GET /kitchen/orders/open": { body: { orders: [] } },
      "GET /kitchen/orders/parked": { body: { orders: [] } },
      "GET /kitchen/orders/board": () => ({
        body: { orders: handed ? [] : [{ id: "b1", number: 7, name: null, state: "ready" }] },
      }),
      "POST /kitchen/orders/b1/handed-over": () => {
        handed = true;
        return { body: { ok: true } };
      },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    expect(await screen.findByText("On the wait time screen")).toBeTruthy();
    expect(screen.getByText("No. 7")).toBeTruthy();
    expect(screen.getByText("Ready for pickup")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Handed over: No. 7" }));
    await waitFor(() => expect(screen.queryByText("On the wait time screen")).toBeNull());
    expect(server.sent("/kitchen/orders/b1/handed-over")).toHaveLength(1);
  });

  it("parks an order for another day", async () => {
    rememberAccess("floor", ["order.read", "order.book"]);
    const day = new Date();
    day.setDate(day.getDate() + 9);
    const iso = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
    const at = new Date(day);
    at.setHours(19, 30, 0, 0);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": { body: menu },
      "GET /kitchen/orders/open": { body: { orders: [] } },
      "GET /kitchen/orders/board": { body: { orders: [] } },
      "GET /kitchen/orders/parked": { body: { orders: [] } },
      "POST /kitchen/orders": { status: 201, body: { id: "p2" } },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    fireEvent.change(await screen.findByLabelText(/^Table or name/), { target: { value: "Smith, 4" } });
    fireEvent.change(screen.getByLabelText(/^Wanted on/), { target: { value: iso } });
    // A day without a time is not enough.
    fireEvent.click(screen.getByRole("button", { name: "Add Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    expect(await screen.findByText("Say at what time the order is wanted.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Wanted at/), { target: { value: "19:30" } });
    fireEvent.click(screen.getByRole("button", { name: "Save for later" }));
    await waitFor(() => expect(server.sent("/kitchen/orders").filter((c) => c.method === "POST")).toHaveLength(1));
    const body = server.sent("/kitchen/orders").find((c) => c.method === "POST")!.body as { readyAt: number };
    expect(body.readyAt).toBe(at.getTime());
  });
});
