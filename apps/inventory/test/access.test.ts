import { describe, expect, it } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { countsStock, seesNumbers, setsUpStock } from "../src/api.ts";

describe("the inventory app's buttons follow what the server says a person's roles allow", () => {
  it("guesses from the role name before /me has answered", () => {
    expect([countsStock("cook"), countsStock("viewer")]).toEqual([true, false]);
    expect([setsUpStock("manager"), setsUpStock("cook")]).toEqual([true, false]);
    expect([seesNumbers("viewer"), seesNumbers("cook")]).toEqual([true, false]);
  });

  it("uses the switches for a role a business made", () => {
    rememberAccess("r_storeman", ["stock.read", "stock.count", "stock.setup"], ["r_storeman"]);
    expect(countsStock("r_storeman")).toBe(true);
    expect(setsUpStock("r_storeman")).toBe(true);
    expect(seesNumbers("r_storeman")).toBe(false);
  });
});
