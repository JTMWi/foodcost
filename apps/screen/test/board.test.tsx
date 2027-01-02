import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rememberTemplates } from "@foodcost/ui";
import { Board } from "../src/modes/Board.tsx";
import { fakeServer } from "./server.ts";

/* The wait time screen: three columns for guests, a first name or a number, never anything else. */
afterEach(() => {
  cleanup();
  rememberTemplates({ customer: null }, "customer");
  vi.unstubAllGlobals();
});
const config = (options: Record<string, unknown> = {}) => ({
  name: "Counter",
  mode: "board" as const,
  siteName: "Main",
  config: options,
  now: Date.now(),
});
const order = (id: string, state: string, number: number | null, name: string | null = null, extraMinutes = 0) => ({
  id,
  state,
  number,
  name,
  since: 1,
  extraMinutes,
});

describe("the wait time screen", () => {
  it("puts each order under its state, by first name or number", async () => {
    fakeServer({
      "GET /board": {
        body: { orders: [order("a", "received", 3), order("b", "preparing", 2, "Anna"), order("c", "ready", 1, "Bram", 0)] },
      },
    });
    render(<Board config={config()} />);
    const received = (await screen.findByRole("region", { name: "Order received" })) as HTMLElement;
    expect(within(received).getByText("No. 3")).toBeTruthy();
    const preparing = screen.getByRole("region", { name: "Being prepared" });
    expect(within(preparing).getByText("Anna")).toBeTruthy();
    expect(within(preparing).getByText("No. 2")).toBeTruthy();
    const ready = screen.getByRole("region", { name: "Ready for pickup" });
    expect(within(ready).getByText("Bram")).toBeTruthy();
  });

  it("can leave the received column out, and says how much longer a wait is", async () => {
    fakeServer({ "GET /board": { body: { orders: [order("b", "preparing", 2, null, 5)] } } });
    render(<Board config={config({ showReceived: false })} />);
    expect(await screen.findByText("about 5 min longer")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Order received" })).toBeNull();
  });

  it("says when a column is empty", async () => {
    fakeServer({ "GET /board": { body: { orders: [] } } });
    render(<Board config={config()} />);
    expect((await screen.findAllByText("Nothing here")).length).toBe(3);
  });

  it("stands the columns where the business's template puts them, at the width of the screen", async () => {
    fakeServer({ "GET /board": { body: { orders: [] } } });
    const cell = (col: number, span: number, row: number, rows: number) => ({ col, span, row, rows });
    const desk = { received: cell(1, 3, 1, 6), preparing: cell(4, 4, 1, 6), ready: cell(8, 5, 1, 6) };
    const same = { received: cell(1, 1, 1, 2), preparing: cell(1, 1, 3, 2), ready: cell(1, 1, 5, 2) };
    rememberTemplates(
      {
        customer: {
          kind: "customer",
          sidebar: "open",
          menus: "locked",
          pages: { board: { columns: { desk, tablet: same, phone: same } } },
        },
      },
      "customer",
    );
    vi.stubGlobal("innerWidth", 1200);
    render(<Board config={config()} />);
    const ready = (await screen.findByRole("region", { name: "Ready for pickup" })) as HTMLElement;
    expect(ready.className).toContain("sc-board__column--placed");
    expect(ready.style.getPropertyValue("--fc-arr-col")).toBe("8");
    expect(ready.style.getPropertyValue("--fc-arr-span")).toBe("5");
  });
});
