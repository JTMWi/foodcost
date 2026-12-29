import type { CompanyScope } from "@foodcost/db";
import { ALLERGEN_NAMES, recipeTotals, type Allergen } from "@foodcost/costing";
import { recipeLabels, type LabelView } from "./labels.ts";
import { getMenuItem, type MenuSettings } from "./menu.ts";
import type { IngredientListItem } from "./lists.ts";
import { loadPriceBook } from "./pricebook.ts";
import { recipesOfCookbook } from "./cookbooks.ts";

/**
 * Cost reports: one row per recipe, or per dish and sales channel, with cost,
 * margin and allergens, as rows or CSV. Ported from legacy/reports.js. Only
 * for roles that see costs.
 */
export type ReportRow = Record<string, string | number | boolean | null>;
export interface Report {
  columns: [key: string, title: string][];
  rows: ReportRow[];
}

const names = (keys: Allergen[]) => keys.map((k) => ALLERGEN_NAMES[k]).join(", ");
const yesNo = (v: boolean | null) => (v == null ? "unknown" : v ? "yes" : "no");
const euros = (cents: number | null | undefined) => (cents == null ? null : Math.round(cents) / 100);
const pct = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);
const allergenCells = (l: LabelView) => ({
  contains: names(l.allergens.contains),
  mayContain: names(l.allergens.mayContain),
  notChecked: l.allergens.notChecked.join(", "),
  vegetarian: yesNo(l.allergens.diet.vegetarian),
  vegan: yesNo(l.allergens.diet.vegan),
});
const ALLERGEN_COLUMNS: Report["columns"] = [
  ["contains", "Contains"],
  ["mayContain", "May contain"],
  ["notChecked", "Allergens not checked"],
  ["vegetarian", "Vegetarian"],
  ["vegan", "Vegan"],
];
const CHANNEL_NAMES = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" } as const;

/** `cookbook` (an id, or "none") keeps only the recipes on that cookbook, as the Recipes list's chip does. */
export async function recipeReport(scope: CompanyScope, opts: { cookbook?: string } = {}): Promise<Report> {
  const book = await loadPriceBook(scope);
  const on = opts.cookbook ? await recipesOfCookbook(scope, opts.cookbook) : null;
  const recipes = (
    await scope.selectFrom("recipes").select(["id", "name", "servings"]).where("archived_at", "is", null).orderBy("name").execute()
  ).filter((r) => !on || on.has(r.id));
  return {
    columns: [
      ["name", "Recipe"],
      ["servings", "Servings"],
      ["totalCost", "Total cost"],
      ["costPerServing", "Cost per serving"],
      ["incomplete", "Missing prices"],
      ...ALLERGEN_COLUMNS,
    ],
    rows: recipes.map((r) => {
      const t = recipeTotals(book, book.recipe(r.id)!);
      return {
        name: r.name,
        servings: r.servings,
        totalCost: euros(t.totalCents),
        costPerServing: euros(t.perServingCents),
        incomplete: t.incompleteLines > 0,
        ...allergenCells(recipeLabels(book, r.id)),
      };
    }),
  };
}

export async function menuReport(scope: CompanyScope, opts: { pricesIncludeTax: boolean; settings: MenuSettings }): Promise<Report> {
  const items = await scope.selectFrom("menu_items").select("id").where("archived_at", "is", null).orderBy("name_key").execute();
  const rows: ReportRow[] = [];
  for (const { id } of items) {
    const m = (await getMenuItem(scope, id, { withCosts: true, withPrices: true, ...opts }))!;
    const base = {
      name: m.name,
      category: m.category ?? "",
      totalCost: euros(m.cost?.cents),
      targetPercent: m.targetPercent,
      incomplete: (m.cost?.incompleteComponents ?? 0) > 0,
      ...allergenCells(m.labels),
    };
    if (!m.channels?.length)
      rows.push({
        ...base,
        channel: "",
        netPrice: null,
        grossPrice: null,
        vatPercent: null,
        foodCostPercent: null,
        margin: null,
        suggestedNetPrice: null,
        meetsTarget: null,
      });
    for (const ch of m.channels ?? []) {
      rows.push({
        ...base,
        channel: CHANNEL_NAMES[ch.channel],
        netPrice: euros(ch.netCents),
        grossPrice: euros(ch.grossCents),
        vatPercent: ch.vatPercent,
        foodCostPercent: pct(ch.foodCostPercent),
        margin: euros(ch.marginCents),
        suggestedNetPrice: euros(ch.suggestedNetCents),
        meetsTarget: ch.meetsTarget,
      });
    }
  }
  return {
    columns: [
      ["name", "Dish"],
      ["category", "Category"],
      ["channel", "Channel"],
      ["netPrice", "Net price"],
      ["grossPrice", "Price with VAT"],
      ["vatPercent", "VAT %"],
      ["totalCost", "Cost"],
      ["foodCostPercent", "Food cost %"],
      ["margin", "Margin"],
      ["targetPercent", "Target food cost %"],
      ["suggestedNetPrice", "Net price for the target"],
      ["meetsTarget", "Meets target"],
      ["incomplete", "Missing prices"],
      ...ALLERGEN_COLUMNS,
    ],
    rows,
  };
}

/**
 * Every ingredient with what is known of its allergens, for the printed allergen file (ADR 0028). Status is "Contains allergens",
 * "Contains none (checked)" or "Not checked"; only a person's saved list can say none. `people` turns a saved user id into a name.
 */
export function allergenReport(list: IngredientListItem[], people: Map<string, string>): Report {
  const day = (at: number | null | undefined) => (at == null ? null : new Date(at).toISOString().slice(0, 10));
  return {
    columns: [
      ["name", "Ingredient"],
      ["status", "Status"],
      ["contains", "Contains"],
      ["mayContain", "May contain"],
      ["vegetarian", "Vegetarian"],
      ["vegan", "Vegan"],
      ["checkedBy", "Checked by"],
      ["checkedOn", "Checked on"],
      ["source", "Where the list came from"],
      ["recheck", "Re-check"],
      ["proposedBy", "Says contains none, not confirmed"],
    ],
    rows: list.map((i) => {
      const a = i.allergens;
      const c = i.allergenCheck;
      return {
        name: i.name,
        status: !a ? "Not checked" : a.contains.length ? "Contains allergens" : "Contains none (checked)",
        contains: a ? names(a.contains) : "",
        mayContain: a ? names(a.mayContain) : "",
        vegetarian: a ? a.diet.includes("vegetarian") : null,
        vegan: a ? a.diet.includes("vegan") : null,
        checkedBy: c?.byUserId ? (people.get(c.byUserId) ?? "") : "",
        checkedOn: day(c?.at),
        source: c?.source ?? "",
        recheck: !!c?.recheckAt,
        proposedBy: i.proposal ? (i.proposal.byUserId ? (people.get(i.proposal.byUserId) ?? "someone") : "someone") : "",
      };
    }),
  };
}

/**
 * CSV with a byte-order mark (so Excel reads accents). `semicolon` for
 * spreadsheets set to a decimal comma, as in Belgium: then decimals use a
 * comma too. A text cell that starts like a formula gets a leading quote, so
 * a spreadsheet never runs it.
 */
export function toCsv(report: Report, semicolon = false): string {
  const sep = semicolon ? ";" : ",";
  const cell = (v: ReportRow[string]) => {
    if (v == null) return "";
    if (typeof v === "boolean") return v ? "yes" : "no";
    let s = String(v);
    if (typeof v === "number" && semicolon) s = s.replace(".", ",");
    if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return (semicolon ? /[";\r\n]/ : /[",\r\n]/).test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [
    report.columns.map(([, title]) => cell(title)).join(sep),
    ...report.rows.map((r) => report.columns.map(([k]) => cell(r[k] ?? null)).join(sep)),
  ];
  return `﻿${lines.join("\r\n")}\r\n`;
}
