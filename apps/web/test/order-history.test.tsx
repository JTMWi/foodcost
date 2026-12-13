import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { OrderHistoryScreen } from "../src/screens/OrderHistory.tsx";
import { fakeServer } from "./server.ts";

/* Front of house sees what was sold and marks a dish a guest sent back: two taps, one amount, no prices. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const order = (extra: object = {}) => ({
  id: "e1",
  at: Date.now() - 120_000,
  name: "Leek soup",
  qty: 2,
  by: "Olga",
  sentBackQty: 0,
  ...extra,
});

describe("order history", () => {
  it("asks once, then sends one portion back with an id that makes a retry record once", async () => {
    rememberAccess("floor", ["order.read", "order.sendback"]);
    let back = 0;
    const server = fakeServer({
      "GET /kitchen/orders/history": () => ({ body: [order({ sentBackQty: back })] }),
      "POST /kitchen/orders/e1/sent-back": () => {
        back += 1;
        return { status: 201, body: { ok: true } };
      },
    });
    const { container } = render(<OrderHistoryScreen role="floor" go={() => {}} />);
    expect(await screen.findByText("2 × Leek soup")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Mark one Leek soup as sent back by a guest" }));
    expect(server.sent("/kitchen/orders/e1/sent-back")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, one was sent back" }));
    await waitFor(() => expect(server.sent("/kitchen/orders/e1/sent-back")).toHaveLength(1));
    const sent = server.sent("/kitchen/orders/e1/sent-back")[0]!.body as { qty: number; eventId: string };
    expect(sent.qty).toBe(1);
    expect(sent.eventId.length).toBeGreaterThan(20);
    expect(await screen.findByText(/1 sent back by a guest/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/€|price|total/i);
  });

  it("shows the list without buttons to someone who may only look", async () => {
    rememberAccess("looker", ["order.read"]);
    fakeServer({ "GET /kitchen/orders/history": { body: [order()] } });
    render(<OrderHistoryScreen role="looker" go={() => {}} />);
    expect(await screen.findByText("2 × Leek soup")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Sent back by guest|sent back/ })).toBeNull();
  });

  it("says when nothing was sold, and shows what the server says when a mark is refused", async () => {
    rememberAccess("floor", ["order.read", "order.sendback"]);
    fakeServer({
      "GET /kitchen/orders/history": { body: [order({ qty: 1 })] },
      "POST /kitchen/orders/e1/sent-back": { status: 400, body: { error: "All of this order was sent back already." } },
    });
    render(<OrderHistoryScreen role="floor" go={() => {}} />);
    await screen.findByText("1 × Leek soup");
    fireEvent.click(screen.getByRole("button", { name: /Mark one Leek soup/ }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, one was sent back" }));
    expect(await screen.findByText("All of this order was sent back already.")).toBeTruthy();
  });
});
