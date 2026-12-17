import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StockView } from "../src/api.ts";
import { Home } from "../src/screens/Home.tsx";
import { fakeServer } from "./server.ts";

/* Home says hello to the person by first name, by the hour, and says nothing where no name is given. */
const company = { id: "co1", name: "Bistro", role: "cook", currency: "EUR" } as never;
const stock: StockView = { site: { id: "s1", name: "Main" }, locations: [{ id: "l1", name: "Store" }], items: [] };

describe("stock app home greeting", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fakeServer({
      "GET /kitchen/stock": { body: stock },
      "GET /kitchen/stocktakes": { body: { open: null, recent: [] } },
      "GET /kitchen/sites": { body: [{ id: "s1", name: "Main" }] },
    });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("greets by first name and the time of day", async () => {
    vi.setSystemTime(new Date(2026, 11, 17, 9, 0));
    render(<Home company={company} go={vi.fn()} person="Ana Maria Peeters" />);
    expect(await screen.findByText("Good morning, Ana.")).toBeTruthy();
  });

  it("says good evening later in the day, and nothing without a name", async () => {
    vi.setSystemTime(new Date(2026, 11, 17, 20, 0));
    const first = render(<Home company={company} go={vi.fn()} person="Ana" />);
    expect(await screen.findByText("Good evening, Ana.")).toBeTruthy();
    first.unmount();
    render(<Home company={company} go={vi.fn()} />);
    await screen.findByText("Stock");
    expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull();
  });
});
