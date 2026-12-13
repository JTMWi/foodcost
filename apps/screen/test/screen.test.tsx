import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { fakeServer } from "./server.ts";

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
      "GET /kitchen": { body: { waitingForOrders: true, orders: [], tasks: [] } },
    });
    render(<App />);
    await waitFor(() => expect(screen.getByLabelText("Pairing code").textContent).toBe("ABC 234"));
    expect(await screen.findByText("Waiting for orders", {}, { timeout: 6000 })).toBeTruthy();
    // The secret goes to the server only in the body of the poll, never into the page's address or storage.
    expect(server.sent("/pair/poll")[0]!.body).toEqual({ secret: "s".repeat(30) });
    expect(sessionStorage.getItem("foodcost.screen.pairing")).toBeNull();
  });
});

describe("a paired screen", () => {
  it("shows today's tasks on the kitchen display, with no price or total anywhere", async () => {
    fakeServer({
      "GET /config": config("kitchen"),
      "GET /kitchen": {
        body: { waitingForOrders: true, orders: [], tasks: [{ id: "t1", title: "Cut the onions", minutes: 20, startMin: 540 }] },
      },
    });
    const { container } = render(<App />);
    expect(await screen.findByText("Cut the onions")).toBeTruthy();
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
