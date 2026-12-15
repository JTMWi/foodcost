import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Menu } from "../src/modes/Menu.tsx";
import { fakeServer } from "./server.ts";

/* A screen set to a built menu or a schedule (ADR 0029, phase 6). */
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document.head.querySelectorAll("link[data-menu-font]").forEach((l) => l.remove());
});
const config = { name: "Window", mode: "menu" as const, siteName: "Main street", config: { menuId: "m1" }, now: Date.now() };
const look = {
  style: "cards",
  theme: "dark",
  brand: "#f5d38a",
  headingFont: "lora",
  bodyFont: "lato",
  title: "",
  textSize: 2,
  showPrices: true,
  showAllergens: false,
  showLogo: true,
};
const built = (extra: object = {}) => ({
  kind: "built",
  menuName: "Lunch",
  version: "v1",
  currency: "EUR",
  logo: "img1",
  look,
  fontStacks: { heading: '"Lora", Georgia, serif', body: '"Lato", system-ui, sans-serif' },
  categories: [
    {
      name: "Starters",
      items: [
        {
          id: "1",
          name: "Tomato soup",
          description: "With basil",
          priceCents: 700,
          soldOut: false,
          allergens: { known: true, contains: [], mayContain: [] },
        },
      ],
    },
  ],
  ...extra,
});

describe("a built menu on a screen", () => {
  it("draws the menu in its style, with the logo from this server and a style sheet for each of its two fonts", async () => {
    fakeServer({ "GET /menu": { body: built() } });
    const { container } = render(<Menu config={config} />);
    // The first drawing also fetches the built menu's own script, which takes over a second on a busy machine.
    expect(await screen.findByText("Tomato soup", undefined, { timeout: 10_000 })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Main street");
    expect(container.querySelector("main.mb.mb--cards.mb--dark")).toBeTruthy();
    expect(container.querySelector("img.mb-logo")?.getAttribute("src")).toBe("/api/screen/menu-logo?v=img1");
    await waitFor(() =>
      expect([...document.head.querySelectorAll("link[data-menu-font]")].map((l) => l.getAttribute("href")).sort()).toEqual([
        "/screen/fonts/lato/faces.css",
        "/screen/fonts/lora/faces.css",
      ]),
    );
    // Allergen lines were switched off for this menu.
    expect(screen.queryByText(/Ask our staff/)).toBeNull();
  });

  it("asks for no font files when the menu uses the standard fonts", async () => {
    fakeServer({
      "GET /menu": {
        body: built({ look: { ...look, headingFont: null, bodyFont: null }, fontStacks: { heading: null, body: null }, logo: null }),
      },
    });
    const { container } = render(<Menu config={config} />);
    await screen.findByText("Tomato soup");
    expect(document.head.querySelectorAll("link[data-menu-font]")).toHaveLength(0);
    expect(container.querySelector("img.mb-logo")).toBeNull();
  });

  it("shows the notice a schedule gives outside its times, and nothing when it gives none", async () => {
    fakeServer({ "GET /menu": { body: { kind: "outside", notice: "Closed. Back at 18:00.", version: "x" } } });
    render(<Menu config={config} />);
    expect(await screen.findByText("Closed. Back at 18:00.")).toBeTruthy();
    cleanup();
    localStorage.clear();
    fakeServer({ "GET /menu": { body: { kind: "outside", notice: null, version: "y" } } });
    const { container } = render(<Menu config={config} />);
    await waitFor(() => expect(container.querySelector("main.sc-outside")).toBeTruthy());
    expect(container.querySelector("p")).toBeNull();
  });

  it("shows the schedule's picture outside its times, full screen, from this server", async () => {
    fakeServer({
      "GET /menu": { body: { kind: "outside", notice: null, picture: { id: "img 1", width: 1920, height: 1080 }, version: "p" } },
    });
    const { container } = render(<Menu config={config} />);
    await waitFor(() => expect(container.querySelector("main.sc-outside img")).toBeTruthy());
    expect(container.querySelector("img")!.getAttribute("src")).toBe("/api/screen/menu-picture/img%201");
    expect(container.querySelector("p")).toBeNull();
  });

  it("keeps the last good built menu when the connection drops, and says so", async () => {
    fakeServer({ "GET /menu": { body: built() } });
    render(<Menu config={config} />);
    await screen.findByText("Tomato soup");
    cleanup();
    fakeServer({ "GET /menu": "no signal" });
    render(<Menu config={config} />);
    expect(await screen.findByText("Tomato soup")).toBeTruthy();
    expect(await screen.findByText(/No connection/)).toBeTruthy();
  });

  it("still draws the plain list for a screen that names no built menu", async () => {
    fakeServer({
      "GET /menu": {
        body: {
          currency: "EUR",
          version: "p",
          categories: [
            {
              name: "Mains",
              items: [
                {
                  id: "9",
                  name: "Steak",
                  description: null,
                  priceCents: 2400,
                  soldOut: false,
                  allergens: { known: true, contains: [], mayContain: [] },
                },
              ],
            },
          ],
        },
      },
    });
    const { container } = render(<Menu config={{ ...config, config: {} }} />);
    expect(await screen.findByText("Steak")).toBeTruthy();
    expect(container.querySelector(".sc-menu")).toBeTruthy();
    expect(container.querySelector(".mb")).toBeNull();
  });
});

describe("a picture menu on a screen", () => {
  const picture = (extra: object = {}) => ({
    kind: "picture",
    menuName: "Board",
    version: "pv1",
    currency: "EUR",
    picture: { id: "img7", width: 1920, height: 1080 },
    bars: "#101010",
    soldOut: "words",
    boxes: [
      {
        id: "b1",
        kind: "price",
        itemId: "soup",
        x: 0.7,
        y: 0.2,
        w: 0.2,
        h: 0.05,
        font: "lora",
        size: 0.04,
        color: "#ffffff",
        bold: true,
        align: "right",
        patch: null,
      },
      {
        id: "b2",
        kind: "price",
        itemId: "steak",
        x: 0.7,
        y: 0.3,
        w: 0.2,
        h: 0.05,
        font: null,
        size: 0.04,
        color: "#ffffff",
        bold: false,
        align: "right",
        patch: null,
      },
      {
        id: "b3",
        kind: "price",
        itemId: "gone",
        x: 0.7,
        y: 0.4,
        w: 0.2,
        h: 0.05,
        font: null,
        size: 0.04,
        color: "#ffffff",
        bold: false,
        align: "right",
        patch: null,
      },
    ],
    dishes: {
      soup: { name: "Tomato soup", priceCents: 750, soldOut: false },
      steak: { name: "Steak", priceCents: 2400, soldOut: true },
    },
    fontStacks: { lora: '"Lora", Georgia, serif' },
    ...extra,
  });

  it("shows the artwork from this server with the live price in its box, sold out in words, and nothing for a dish that is gone", async () => {
    fakeServer({ "GET /menu": { body: picture() } });
    const { container } = render(<Menu config={config} />);
    await waitFor(() => expect(container.querySelector('[data-box="b1"]')).toBeTruthy());
    expect(container.querySelector("img.pm-picture")?.getAttribute("src")).toBe("/api/screen/menu-picture/img7");
    expect(container.querySelector(".pm.pm--screen")).toBeTruthy();
    expect(container.querySelector('[data-box="b1"]')?.textContent).toMatch(/7[.,]50/);
    expect(container.querySelector('[data-box="b2"]')?.textContent).toBe("Sold out");
    expect(container.querySelector('[data-box="b3"]')?.textContent).toBe("");
    // No grey helper words on a TV.
    expect(container.querySelector(".pm-box--ghost")).toBeNull();
    expect(document.head.querySelector('link[data-menu-font="lora"]')?.getAttribute("href")).toBe("/screen/fonts/lora/faces.css");
  });

  it("shows several menus in turn: after the seconds the answer gives it asks for the next place, and starts again after the last", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const turn = { count: 2, seconds: 15 };
      const server = fakeServer({
        "GET /menu": (call) => ({
          body: call.path.endsWith("n=1") ? { ...picture({ menuName: "Drinks", boxes: [] }), turn } : { ...picture(), turn },
        }),
      });
      const { container } = render(<Menu config={config} />);
      await waitFor(() => expect(container.querySelector('[data-box="b1"]')).toBeTruthy());
      expect(server.calls.map((c) => c.path)).toEqual(["/menu"]);
      // 15 seconds later: the second menu, which has no boxes.
      await vi.advanceTimersByTimeAsync(15_000);
      await waitFor(() => expect(container.querySelector('[data-box="b1"]')).toBeNull());
      expect(server.calls.at(-1)!.path).toBe("/menu?n=1");
      // And 15 seconds after that the first again.
      await vi.advanceTimersByTimeAsync(15_000);
      await waitFor(() => expect(container.querySelector('[data-box="b1"]')).toBeTruthy());
      expect(server.calls.at(-1)!.path).toBe("/menu");
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps the last picture menu through a gap in the connection, and says so in a small line", async () => {
    localStorage.setItem("foodcost.screen.menu", JSON.stringify(picture()));
    fakeServer({ "GET /menu": "no signal" });
    const { container } = render(<Menu config={config} />);
    await waitFor(() => expect(container.querySelector(".pm-note")).toBeTruthy());
    expect(container.querySelector('[data-box="b1"]')?.textContent).toMatch(/7[.,]50/);
  });
});
