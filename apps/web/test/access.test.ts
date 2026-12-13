import { describe, expect, it } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { editsMenu, editsPrices, editsRecipes, runsBusiness, seesCosts, setsUpStock } from "../src/api.ts";

describe("the phone app's buttons follow what the server says a person's roles allow", () => {
  it("guesses from the role name before /me has answered", () => {
    expect([seesCosts("cook"), seesCosts("chef"), seesCosts("manager")]).toEqual([false, false, true]);
    expect([editsPrices("manager"), editsPrices("viewer")]).toEqual([true, false]);
    expect([editsRecipes("viewer"), editsRecipes("cook")]).toEqual([false, true]);
    expect([runsBusiness("owner"), runsBusiness("manager")]).toEqual([true, false]);
  });

  it("uses the switches for a role a business made, and for several roles together", () => {
    rememberAccess("r_pastry", ["recipe.read", "recipe.write", "cost.read", "menu.write"], ["r_pastry"]);
    expect(seesCosts("r_pastry")).toBe(true);
    expect(editsRecipes("r_pastry")).toBe(true);
    expect(editsMenu("r_pastry")).toBe(true);
    expect(editsPrices("r_pastry")).toBe(false);
    expect(setsUpStock("r_pastry")).toBe(false);
    expect(runsBusiness("r_pastry")).toBe(false);
    // A cook who is also a manager: the server sends what both give.
    rememberAccess("cook,manager", ["recipe.write", "price.write", "stock.setup", "settings.read"], ["cook", "manager"]);
    expect(editsPrices("cook,manager")).toBe(true);
    expect(setsUpStock("cook,manager")).toBe(true);
    expect(runsBusiness("cook,manager")).toBe(false);
    expect(seesCosts("cook,manager")).toBe(false);
  });
});
