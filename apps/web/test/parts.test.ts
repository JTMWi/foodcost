import { afterEach, describe, expect, it } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { booksOrders, countsStock, plansProduction, seesOrders, setParts, setsUpStock, stockOn } from "../src/api.ts";

/* Optional parts (ADR 0034): with stock switched off nobody counts, sets up or plans stock here, whatever their role allows. */
afterEach(() => setParts(null));

describe("the helpers that follow the Stock switch", () => {
  const on = { kitchen: true, inventory: true, shifts: false, tasks: false };
  it("counts stock on while nothing says otherwise", () => {
    rememberAccess("owner", ["stock.read", "stock.count", "stock.setup", "order.read", "order.book", "task.write"]);
    expect(stockOn()).toBe(true);
    setParts(on);
    expect([stockOn(), countsStock("owner"), setsUpStock("owner"), plansProduction("owner")]).toEqual([true, true, true, true]);
  });

  it("hides every stock action with stock off, and keeps the kitchen's orders", () => {
    rememberAccess("owner", ["stock.read", "stock.count", "stock.setup", "order.read", "order.book", "task.write"]);
    setParts({ ...on, stock: false, inventory: false });
    expect([stockOn(), countsStock("owner"), setsUpStock("owner"), plansProduction("owner")]).toEqual([false, false, false, false]);
    expect([seesOrders("owner"), booksOrders("owner")]).toEqual([true, true]);
  });
});
