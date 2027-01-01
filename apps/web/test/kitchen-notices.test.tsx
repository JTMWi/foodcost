import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookOrder } from "../src/screens/BookOrder.tsx";
import { KitchenNotices } from "../src/screens/KitchenNotices.tsx";
import { rememberAccess } from "@foodcost/ui";
import { fakeServer } from "./server.ts";

/* What the kitchen says about an order reaches the people who book orders, and one tap confirms it. Add-ons are chosen when booking. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("messages from the kitchen", () => {
  it("shows what the kitchen said, says when it is someone else's order, and confirms with one tap", async () => {
    let notices = [
      { id: "n1", kind: "wait", label: "Table 4", dish: "Penne", minutes: 10, at: 1, mine: true },
      { id: "n2", kind: "out", label: "Table 7", dish: "Steak", minutes: null, at: 2, mine: false },
    ];
    const server = fakeServer({
      "GET /kitchen/orders/notices": () => ({ body: { notices } }),
      "POST /kitchen/orders/notices/n2/seen": () => {
        notices = notices.filter((n) => n.id !== "n2");
        return { body: { ok: true } };
      },
    });
    render(<KitchenNotices />);
    expect(await screen.findByText(/Kitchen: Penne for Table 4 takes 10 minutes longer\./)).toBeTruthy();
    expect(screen.getByText(/Kitchen: Steak for Table 7 is out of stock and will not be made\./)).toBeTruthy();
    // Only the one that was passed on says so.
    expect(screen.getAllByText(/The person who booked this order has not confirmed it yet\./)).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Got it: Steak for Table 7" }));
    await waitFor(() => expect(server.sent("/kitchen/orders/notices/n2/seen")).toHaveLength(1));
    expect(screen.queryByText(/Steak for Table 7/)).toBeNull();
    expect(screen.getByText(/Penne for Table 4/)).toBeTruthy();
  });

  it("shows nothing when the kitchen said nothing, or when the server can't be reached", async () => {
    const server = fakeServer({ "GET /kitchen/orders/notices": "no signal" });
    const { container } = render(<KitchenNotices />);
    await waitFor(() => expect(server.sent("/kitchen/orders/notices")).toHaveLength(1));
    expect(container.textContent).toBe("");
  });
});

describe("add-ons when booking", () => {
  it("puts a dish's add-ons on the order, and shows what the kitchen said about dishes under way", async () => {
    rememberAccess("floor", ["order.read", "order.book"]);
    const server = fakeServer({
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
      "GET /kitchen/orders/menu": {
        body: {
          dishes: [
            {
              id: "m1",
              name: "Penne",
              category: "Pasta",
              course: "main",
              soldOut: false,
              addons: [
                { id: "a1", name: "Extra cheese" },
                { id: "a2", name: "Bacon" },
              ],
            },
          ],
          courses: [],
        },
      },
      "GET /kitchen/orders/board": { body: { orders: [] } },
      "GET /kitchen/orders/open": {
        body: {
          orders: [
            {
              id: "o1",
              label: "Table 2",
              lines: [
                {
                  id: "l1",
                  name: "Penne",
                  qty: 1,
                  acceptedAt: 5,
                  doneAt: null,
                  addons: [{ id: "a1", name: "Extra cheese" }],
                  extraMinutes: 10,
                },
                { id: "l2", name: "Steak", qty: 1, acceptedAt: 5, doneAt: null, outAt: 9 },
              ],
            },
          ],
        },
      },
      "POST /kitchen/orders": { status: 201, body: { id: "o2" } },
    });
    render(<BookOrder role="floor" go={() => {}} />);
    expect(await screen.findByText("1 × Penne with Extra cheese, 10 minutes extra wait · 1 × Steak, out of stock")).toBeTruthy();
    fireEvent.change(screen.getByLabelText(/^Table or name/), { target: { value: "Table 4" } });
    fireEvent.click(screen.getByRole("button", { name: "Add Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Extra cheese to Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Add Bacon to Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Take Extra cheese off Penne" }));
    fireEvent.click(screen.getByRole("button", { name: "Send to the kitchen" }));
    expect(await screen.findByText("The order for Table 4 is with the kitchen.")).toBeTruthy();
    expect(server.sent("/kitchen/orders").find((c) => c.method === "POST")!.body).toEqual({
      siteId: "s1",
      label: "Table 4",
      lines: [{ menuItemId: "m1", qty: 1, addons: ["a2"] }],
    });
  });
});
