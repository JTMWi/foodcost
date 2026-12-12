import { describe, expect, it } from "vitest";
import { knowsRules, RULE_IDS, rulesOf, ruleValues } from "../src/index.ts";

describe("rule values", () => {
  it("has every rule for Belgium, each with where it comes from and when it was checked", () => {
    const values = ruleValues("be");
    for (const id of RULE_IDS) expect(values.filter((v) => v.id === id).length, id).toBeGreaterThan(0);
    for (const v of values) {
      expect(RULE_IDS, v.id).toContain(v.id);
      expect(v.from, v.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.checked, v.id).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(v.what.length, v.id).toBeGreaterThan(10);
      expect(v.source.length, v.id).toBeGreaterThan(3);
      expect(Number.isFinite(v.value), v.id).toBe(true);
    }
  });

  it("gives the numbers the checks stand on", () => {
    const rules = rulesOf("BE")!;
    const day = "2027-01-04";
    expect(rules("student.hoursPerYear", day)).toBe(650);
    expect(rules("extra.daysPerPerson", day)).toBe(50);
    expect(rules("extra.daysPerBusiness", day)).toBe(200);
    expect(rules("extra.daysInRow", day)).toBe(2);
    expect(rules("rest.dailyMinutes", day)).toBe(11 * 60);
    expect(rules("rest.dailyMinutesMinor", day)).toBe(12 * 60);
    expect(rules("rest.weeklyMinutes", day)).toBe(35 * 60);
    expect(rules("break.afterMinutes", day)).toBe(6 * 60);
    expect(rules("break.afterMinutesMinor", day)).toBe(4.5 * 60);
    expect(rules("minor.under16EndMinute", day)).toBe(20 * 60);
    expect(rules("partTime.minShiftMinutes", day)).toBe(3 * 60);
    expect(rules("overtime.hoursPerYear", day)).toBe(360);
    expect(rules("overtime.hoursPerYearRegisteredTill", day)).toBe(450);
  });

  it("says which values it is not sure of", () => {
    const doubts = ruleValues("BE")
      .filter((v) => v.doubt)
      .map((v) => v.id);
    expect(doubts).toContain("minor.under18EndMinute");
    expect(doubts).toContain("notice.workingDays");
  });

  it("knows no rules for a country it was not given", () => {
    expect(knowsRules("BE")).toBe(true);
    expect(knowsRules("be")).toBe(true);
    expect(knowsRules("NL")).toBe(false);
    expect(rulesOf("NL")).toBeNull();
    expect(ruleValues("NL")).toEqual([]);
  });
});
