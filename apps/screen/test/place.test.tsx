import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { hereAddress, PlaceCode, qrPath } from "../src/PlaceCode.tsx";
import { fakeServer } from "./server.ts";

/* The clock-in code in a corner of a screen (ADR 0029, phase 4). */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const cfg = (config: object) => ({ body: { name: "Door", mode: "display", siteName: "Main", config, now: Date.now() } });
const display = {
  body: { siteName: "Main", hours: [], notice: "", special: "", showHours: false, showAllergenReminder: false, seconds: 10 },
};

describe("the clock-in code", () => {
  it("makes the address a phone opens, and a square code for it that has dark squares only inside its size", () => {
    expect(hereAddress("482913", "https://shop.example")).toBe("https://shop.example/shifts/#here/482913");
    const { size, d } = qrPath("https://shop.example/shifts/#here/482913");
    expect(size).toBeGreaterThanOrEqual(21);
    expect(d.startsWith("M")).toBe(true);
    const cells = [...d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)].map((m) => [Number(m[1]), Number(m[2])]);
    expect(cells.length).toBeGreaterThan(50);
    expect(cells.every(([x, y]) => x! < size && y! < size)).toBe(true);
  });

  it("shows the six digits with a space and the square code, and asks again for the next one", async () => {
    let n = 0;
    const server = fakeServer({
      "GET /place-code": () => ({ body: { code: n++ === 0 ? "482913" : "100200", secondsLeft: 1, seconds: 30 } }),
    });
    render(<PlaceCode />);
    expect(await screen.findByText("482 913")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Square code to clock in from your phone" })).toBeTruthy();
    expect(await screen.findByText("100 200", {}, { timeout: 4000 })).toBeTruthy();
    expect(server.sent("/place-code").length).toBeGreaterThanOrEqual(2);
  });

  it("shows nothing before the first answer or when the server refuses", async () => {
    fakeServer({ "GET /place-code": { status: 403, body: { error: "no" } } });
    const { container } = render(<PlaceCode />);
    await new Promise((r) => setTimeout(r, 50));
    expect(container.textContent).toBe("");
  });

  it("is on a screen only when the screen was told to show it, whatever its mode", async () => {
    const server = fakeServer({
      "GET /config": cfg({ placeCode: false }),
      "GET /display": display,
      "GET /place-code": { body: { code: "482913", secondsLeft: 20, seconds: 30 } },
    });
    const first = render(<App />);
    await waitFor(() => expect(server.sent("/config").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50));
    expect(server.sent("/place-code")).toHaveLength(0);
    first.unmount();
    fakeServer({
      "GET /config": cfg({ placeCode: true }),
      "GET /display": display,
      "GET /place-code": { body: { code: "482913", secondsLeft: 20, seconds: 30 } },
    });
    render(<App />);
    expect(await screen.findByText("482 913")).toBeTruthy();
  });
});
