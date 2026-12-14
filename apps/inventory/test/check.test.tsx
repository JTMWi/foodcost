import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeServer } from "./server.ts";

/* Numbers, Check: every stock figure worked out again from what was recorded, and where the two disagree. */
const company = { id: "co1", name: "Bistro", role: "manager", currency: "EUR" };
const value = { sites: [], valueCents: 0, unpriced: 0 };

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function open() {
  const { Numbers } = await import("../src/screens/Numbers.tsx");
  render(<Numbers company={company} go={vi.fn()} />);
  fireEvent.click(await screen.findByRole("button", { name: "Check" }));
}

describe("the check of stock figures", () => {
  it("says so when every figure agrees", async () => {
    fakeServer({
      "GET /kitchen/stock/reports/value": { body: value },
      "GET /kitchen/stock/reports/check": { body: { checked: 12, events: 40, differences: [] } },
    });
    await open();
    expect(await screen.findByText("All 12 figures agree with what was recorded.")).toBeTruthy();
  });

  it("lists each figure that is off with both amounts and the difference, and says what to do", async () => {
    fakeServer({
      "GET /kitchen/stock/reports/value": { body: value },
      "GET /kitchen/stock/reports/check": {
        body: {
          checked: 12,
          events: 40,
          differences: [
            {
              itemId: "i1",
              name: "Flour",
              unit: "kg",
              siteId: "s1",
              site: "Main",
              locationId: "l1",
              location: "Cellar",
              stored: 14.25,
              fromRecord: 11,
              difference: 3.25,
              archived: false,
            },
            {
              itemId: "i2",
              name: "Milk",
              unit: "l",
              siteId: "s1",
              site: "Main",
              locationId: "l2",
              location: "Cooler",
              stored: null,
              fromRecord: 2.5,
              difference: -2.5,
              archived: false,
            },
          ],
        },
      },
    });
    await open();
    expect(await screen.findByText("2 of 12 figures do not agree with what was recorded.")).toBeTruthy();
    const flour = screen.getByText("Flour in Cellar").closest(".fc-line")!;
    expect(flour.textContent).toContain("The app shows 14.25 kg; the records add up to 11 kg");
    expect(flour.textContent).toContain("+3.25 kg");
    const milk = screen.getByText("Milk in Cooler").closest(".fc-line")!;
    expect(milk.textContent).toContain("The app keeps no figure here; the records add up to 2.5 l");
    expect(milk.textContent).toContain("−2.5 l");
    expect(screen.getByText(/Count these items in these places to put them right/)).toBeTruthy();
  });
});
