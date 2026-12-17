import { isUnit } from "@foodcost/costing";
import { updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * Add-ons of a dish (ADR 0029, amendment "correct, wait and out of stock"): something an order of the dish can get on top, such as
 * extra cheese. An add-on names an ingredient and an amount, so a dish marked done with it takes that from the stock as well. The
 * list is kept on the dish (`menu_items.addons`, JSON); an order line keeps a copy of what was chosen. Never a price: what an add-on
 * costs the guest is the till's.
 */
export interface Addon {
  id: string;
  name: string;
  ingredientId: string;
  /** How much of the ingredient one portion of the dish gets, in `unit`. */
  qty: number;
  unit: string;
}
export const ADDONS_MAX = 20;
const AMOUNT_MAX = 100_000;

/** The add-ons in a stored list (a dish's, or an order line's). What can't be read is left out. */
export function readAddons(raw: string | null | undefined): Addon[] {
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const out: Addon[] = [];
  for (const x of list) {
    const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    if (
      typeof o.id === "string" &&
      typeof o.name === "string" &&
      typeof o.ingredientId === "string" &&
      typeof o.qty === "number" &&
      o.qty > 0 &&
      isUnit(o.unit)
    )
      out.push({ id: o.id, name: o.name, ingredientId: o.ingredientId, qty: o.qty, unit: o.unit });
  }
  return out;
}

/** Saves the whole list of add-ons of one dish; an empty list takes them away. An add-on sent with its id keeps it. */
export async function setDishAddons(
  scope: CompanyScope,
  ctx: ChangeContext,
  input: { menuItemId: unknown; addons: unknown },
): Promise<Addon[]> {
  const dish =
    typeof input.menuItemId === "string"
      ? await scope.selectFrom("menu_items").select(["id", "name", "addons"]).where("id", "=", input.menuItemId).executeTakeFirst()
      : undefined;
  if (!dish) throw new InputError("That dish is no longer on the menu.", "menuItemId");
  if (!Array.isArray(input.addons)) throw new InputError("Send the add-ons as a list.", "addons");
  if (input.addons.length > ADDONS_MAX)
    throw new InputError(`A dish has at most ${ADDONS_MAX} add-ons.`, "addons", {
      key: "A dish has at most {{ADDONS_MAX}} add-ons.",
      values: { ADDONS_MAX },
    });
  const list: Addon[] = [];
  for (const x of input.addons) {
    const o = x && typeof x === "object" ? (x as Record<string, unknown>) : {};
    const name = typeof o.name === "string" ? o.name.trim().replace(/\s+/g, " ") : "";
    if (!name || name.length > 40) throw new InputError("Give every add-on a name of 1 to 40 characters.", "addons");
    if (list.some((a) => a.name.toLowerCase() === name.toLowerCase()))
      throw new InputError(`"${name}" is in the list twice.`, "addons", { key: '"{{name}}" is in the list twice.', values: { name } });
    if (typeof o.ingredientId !== "string")
      throw new InputError(`Choose the ingredient of "${name}".`, "addons", {
        key: 'Choose the ingredient of "{{name}}".',
        values: { name },
      });
    if (typeof o.qty !== "number" || !Number.isFinite(o.qty) || o.qty <= 0 || o.qty > AMOUNT_MAX)
      throw new InputError(`The quantity of "${name}" is a number above 0.`, "addons", {
        key: 'The quantity of "{{name}}" is a number above 0.',
        values: { name },
      });
    if (!isUnit(o.unit))
      throw new InputError(`Choose a unit for "${name}" from the list.`, "addons", {
        key: 'Choose a unit for "{{name}}" from the list.',
        values: { name },
      });
    const id =
      typeof o.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(o.id) && !list.some((a) => a.id === o.id) ? o.id : crypto.randomUUID();
    list.push({ id, name, ingredientId: o.ingredientId, qty: o.qty, unit: o.unit });
  }
  if (list.length) {
    const ids = [...new Set(list.map((a) => a.ingredientId))];
    const found = await scope.selectFrom("ingredients").select("id").where("id", "in", ids).where("archived_at", "is", null).execute();
    const missing = list.find((a) => !found.some((f) => f.id === a.ingredientId));
    if (missing)
      throw new InputError(`The ingredient of "${missing.name}" is not in the price list any more.`, "addons", {
        key: 'The ingredient of "{{name}}" is not in the price list any more.',
        values: { name: missing.name },
      });
  }
  const value = list.length ? JSON.stringify(list) : null;
  if (value !== dish.addons) await updateRow(scope, ctx, "menu_items", dish.id, { addons: value }, `Add-ons of ${dish.name}`);
  return list;
}
