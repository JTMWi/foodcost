import { describe, expect, it } from "vitest";
import { rememberAccess } from "@foodcost/ui";
import { changesPeople, correctsClock, plansRoster, seesPeople } from "../src/api.ts";

describe("the shift app's buttons follow what the server says a person's roles allow", () => {
  it("guesses from the role name before /me has answered", () => {
    expect([plansRoster("manager"), plansRoster("cook"), plansRoster("viewer")]).toEqual([true, false, false]);
    expect([changesPeople("admin"), changesPeople("manager")]).toEqual([true, false]);
    expect([seesPeople("viewer"), seesPeople("cook")]).toEqual([true, false]);
    expect([correctsClock("manager"), correctsClock("chef")]).toEqual([true, false]);
  });

  it("uses the switches for a role a business made", () => {
    rememberAccess("r_host", ["staff.read", "roster.read", "roster.write"], ["r_host"]);
    expect(plansRoster("r_host")).toBe(true);
    expect(seesPeople("r_host")).toBe(true);
    expect(changesPeople("r_host")).toBe(false);
    expect(correctsClock("r_host")).toBe(false);
  });
});
