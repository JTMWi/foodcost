import { describe, expect, it } from "vitest";
import { allergenReport, toCsv, type IngredientListItem } from "../src/index.ts";

/* ADR 0028, phase 4: the allergen file says "Not checked" for what nobody checked and never calls it free. */
const base = { category: null, groupId: null, kind: "food" as const, nutrition: null, proposal: null };
const list: IngredientListItem[] = [
  {
    ...base,
    id: "1",
    name: "Butter",
    allergens: { contains: ["milk"], mayContain: ["nuts"], diet: ["vegetarian"] },
    allergenCheck: { byUserId: "u1", at: Date.UTC(2026, 11, 1, 10), source: "Open Food Facts", recheckAt: 5 },
  },
  { ...base, id: "2", name: "Rice", allergens: { contains: [], mayContain: [], diet: ["vegetarian", "vegan"] }, allergenCheck: null },
  { ...base, id: "3", name: "Mystery", allergens: null, allergenCheck: null },
  { ...base, id: "4", name: "Pepper", allergens: null, allergenCheck: null, proposal: { byUserId: "u1", at: 5 } },
];

describe("allergenReport", () => {
  const report = allergenReport(list, new Map([["u1", "Sam"]]));
  it("gives each ingredient one row with its status", () => {
    expect(report.rows.map((r) => [r.name, r.status])).toEqual([
      ["Butter", "Contains allergens"],
      ["Rice", "Contains none (checked)"],
      ["Mystery", "Not checked"],
      ["Pepper", "Not checked"],
    ]);
  });
  it("names who checked, when, from where, and flags a re-check", () => {
    expect(report.rows[0]).toMatchObject({ checkedBy: "Sam", checkedOn: "2026-12-01", source: "Open Food Facts", recheck: true });
    expect(report.rows[2]).toMatchObject({ contains: "", vegan: null, checkedBy: "", recheck: false });
  });
  it('says who proposed "contains none" for an unchecked ingredient, which does not make it checked', () => {
    expect(report.rows[3]).toMatchObject({ status: "Not checked", proposedBy: "Sam", contains: "" });
    expect(report.rows[2]).toMatchObject({ proposedBy: "" });
  });
  it("makes a CSV with the status column", () => {
    expect(toCsv(report).split("\n")[0]).toContain("Status");
  });
});
