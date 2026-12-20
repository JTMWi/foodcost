import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OnlineScreen } from "../src/screens/Online.tsx";
import { fakeServer } from "./server.ts";

/* Online orders (ADR 0042): the page of each site is switched, its notice set, its address made again, and the guests' orders listed. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const page = { id: "p1", siteId: "s1", site: "Main", enabled: false, leadMinutes: 30, path: "/api/order/c1.abc" };

describe("the Online orders screen", () => {
  it("switches the page on, saves the notice and lists the orders", async () => {
    const server = fakeServer({
      "GET /kitchen/online/pages": { body: [page] },
      "GET /kitchen/online/orders": {
        body: [{ id: "o1", name: "Noor", phone: "+32 470 12 34 56", readyAt: Date.UTC(2026, 11, 24, 12, 0) }],
      },
      "PUT /kitchen/online/pages/s1": (call) => ({ body: { ...page, ...(call.body as object) } }),
    });
    render(<OnlineScreen />);
    const group = await screen.findByRole("group", { name: "Ordering page of Main" });
    fireEvent.click(within(group).getByRole("button", { name: "On" }));
    await waitFor(() => expect(server.sent("/kitchen/online/pages/s1").at(-1)?.body).toEqual({ enabled: true }));
    fireEvent.change(screen.getByLabelText("Least notice, in minutes"), { target: { value: "45" } });
    fireEvent.click(screen.getByRole("button", { name: "Save the notice" }));
    await waitFor(() => expect(server.sent("/kitchen/online/pages/s1").at(-1)?.body).toEqual({ leadMinutes: 45 }));
    expect(await screen.findByText(/Noor, pickup/)).toBeTruthy();
    expect(screen.getByText(/\/api\/order\/c1\.abc$/)).toBeTruthy();
  });
});
