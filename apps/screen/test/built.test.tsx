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
    expect(await screen.findByText("Tomato soup")).toBeTruthy();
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
