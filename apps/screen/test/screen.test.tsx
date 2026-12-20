import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import { App as Screen } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

/** The screen app as main.tsx draws it: inside the look provider. */
const App = () => (
  <AppearanceProvider initial={{ mode: "dark" }}>
    <Screen />
  </AppearanceProvider>
);

/* A screen shows a code until it is paired, then the mode it was given; it never shows a price. */
beforeEach(() => sessionStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const config = (mode: string, extra: object = {}) => ({
  body: { name: "Pass", mode, siteName: "Main", config: extra, now: Date.now() },
});

describe("an unpaired screen", () => {
  it("shows the code the server gave and goes on to its mode once someone typed it", async () => {
    let paired = false;
    const server = fakeServer({
      "GET /config": () => (paired ? config("kitchen") : { status: 401, body: { unpaired: true } }),
      "POST /pair": { body: { code: "ABC234", secret: "s".repeat(30), expiresAt: Date.now() + 600_000 } },
      "POST /pair/poll": () => {
        // First answer: nobody has typed the code yet. The next one (3 s later): someone did.
        const answer = { body: { state: paired ? "paired" : "waiting" } };
        paired = true;
        return answer;
      },
      "GET /tasks": { body: { tasks: [] } },
      "GET /orders": { body: { orders: [] } },
    });
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("Pairing code").textContent).toBe("ABC 234"));
    expect(await screen.findByText("No tasks for today.", {}, { timeout: 6000 })).toBeTruthy();
    // The secret goes to the server only in the body of the poll, never into the page's address or storage.
    expect(server.sent("/pair/poll")[0]!.body).toEqual({ secret: "s".repeat(30) });
    expect(sessionStorage.getItem("foodcost.screen.pairing")).toBeNull();
  });
});

describe("a paired screen", () => {
  it("lists today's orders on the kitchen display and marks a dish sent back by a guest in two taps", async () => {
    let back = 0;
    const server = fakeServer({
      "GET /config": config("kitchen", { shows: "orders" }),
      "GET /tickets": { body: { orders: [], stations: [], courses: [], now: Date.now() } },
      "GET /orders": () => ({
        body: {
          orders: [
            { id: "e1", at: Date.now() - 60_000, name: "Leek soup", qty: 2, sentBackQty: back, sentBackAt: back ? Date.now() : null },
          ],
        },
      }),
      "POST /orders/e1/sent-back": () => {
        back += 1;
        return { status: 201, body: { ok: true } };
      },
    });
    const { container } = render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: "History" }));
    expect(await screen.findByText(/2 × Leek soup/)).toBeTruthy();
    // One tap only asks; nothing is sent until the second.
    fireEvent.click(screen.getByRole("button", { name: "Sent back by guest" }));
    expect(server.sent("/orders/e1/sent-back")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Yes, one was sent back" }));
    await waitFor(() => expect(server.sent("/orders/e1/sent-back")).toHaveLength(1));
    const sent = server.sent("/orders/e1/sent-back")[0]!.body as { qty: number; eventId: string };
    expect(sent.qty).toBe(1);
    expect(sent.eventId).toMatch(/[0-9a-f-]{20,}/);
    expect(await screen.findByText(/1 sent back by a guest/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/€|\$|total|price/i);
  });

  it("rotates the slides of an information display", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeServer({
      "GET /config": config("display", { notice: "Closed on Monday", special: "Soup", showHours: false, seconds: 5 }),
      "GET /display": { body: { siteName: "Main", hours: [], timeZone: "Europe/Brussels" } },
    });
    render(<App />);
    expect(await screen.findByText("Closed on Monday")).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5100);
    });
    expect(screen.getByText("Soup")).toBeTruthy();
  });

  it("says when it has nothing to show for a mode it doesn't draw", async () => {
    fakeServer({ "GET /config": config("toaster") });
    render(<App />);
    await waitFor(() => expect(screen.getByText(/has nothing to show yet/)).toBeTruthy());
  });

  it("draws the menu: price, description, sold out, allergens, and 'ask staff' where they were never checked", async () => {
    localStorage.clear();
    fakeServer({
      "GET /config": config("menu", { showPrices: true, showAllergens: true, textSize: 2 }),
      "GET /menu": {
        body: {
          currency: "EUR",
          version: "v1",
          categories: [
            {
              name: "Starters",
              items: [
                {
                  id: "a",
                  name: "Bread basket",
                  description: "Warm, with butter",
                  priceCents: 450,
                  soldOut: false,
                  allergens: { known: true, contains: ["gluten", "milk"], mayContain: [] },
                },
                {
                  id: "b",
                  name: "Salted nuts",
                  description: null,
                  priceCents: 300,
                  soldOut: true,
                  allergens: { known: false, contains: [], mayContain: [] },
                },
              ],
            },
          ],
        },
      },
    });
    const { container } = render(<App />);
    expect(await screen.findByText("Bread basket")).toBeTruthy();
    expect(screen.getByText("Warm, with butter")).toBeTruthy();
    expect(screen.getByText(/Contains: gluten, milk/)).toBeTruthy();
    expect(screen.getByText("Sold out")).toBeTruthy();
    expect(screen.getByText("Ask our staff about allergens")).toBeTruthy();
    // A sold-out dish shows no price; the others do.
    expect(container.textContent).toMatch(/4[.,]50/);
    expect(container.textContent).not.toMatch(/3[.,]00/);
  });

  it("keeps showing the last menu when the connection drops", async () => {
    localStorage.setItem(
      "foodcost.screen.menu",
      JSON.stringify({
        currency: "EUR",
        version: "v0",
        categories: [
          {
            name: "Soups",
            items: [
              {
                id: "s",
                name: "Leek soup",
                description: null,
                priceCents: 500,
                soldOut: false,
                allergens: { known: true, contains: [], mayContain: [] },
              },
            ],
          },
        ],
      }),
    );
    fakeServer({ "GET /config": config("menu"), "GET /menu": "no signal" });
    render(<App />);
    expect(await screen.findByText("Leek soup")).toBeTruthy();
    expect(await screen.findByText("No connection. Showing the last menu.")).toBeTruthy();
  });

  it("turns the page a quarter for a standing TV that can't turn its own picture, and leaves other screens as they are", async () => {
    const menu = { body: { currency: "EUR", version: "v1", categories: [] } };
    fakeServer({ "GET /config": config("menu", { quarterTurn: "left" }), "GET /menu": menu });
    const turned = render(<App />);
    await waitFor(() => expect(turned.container.querySelector(".sc-turn.sc-turn--left.mb-turned .sc-menu")).toBeTruthy());
    cleanup();
    fakeServer({ "GET /config": config("menu", { quarterTurn: "none" }), "GET /menu": menu });
    const plain = render(<App />);
    await waitFor(() => expect(plain.container.querySelector(".sc-menu")).toBeTruthy());
    expect(plain.container.querySelector(".sc-turn")).toBeNull();
  });

  it("says store screens are switched off, stays paired and starts again by itself", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let on = false;
    const server = fakeServer({
      "GET /config": () =>
        on ? config("display") : { status: 403, body: { error: "Store screens are switched off for this business.", appOff: "screens" } },
      "GET /display": { body: { siteName: "Main", hours: [], timeZone: "Europe/Brussels" } },
    });
    render(<App />);
    expect(await screen.findByText("Store screens are switched off for this business.")).toBeTruthy();
    // Still paired: it asks for no new code.
    expect(server.sent("/pair")).toHaveLength(0);
    expect(screen.queryByLabelText("Pairing code")).toBeNull();
    on = true;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(46_000);
    });
    await waitFor(() => expect(screen.queryByText("Store screens are switched off for this business.")).toBeNull());
    expect(server.sent("/pair")).toHaveLength(0);
  });

  it("goes back to a code when the server no longer knows it", async () => {
    fakeServer({
      "GET /config": { status: 401, body: { unpaired: true } },
      "POST /pair": { body: { code: "XYZ789", secret: "t".repeat(30), expiresAt: Date.now() + 600_000 } },
      "POST /pair/poll": { body: { state: "waiting" } },
    });
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("Pairing code").textContent).toBe("XYZ 789"));
  });
});
