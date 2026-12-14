import { InputError } from "@foodcost/db";
import { cleanLayout, noDish, type Layout } from "./boxes.ts";
import type { BuiltMenu } from "./menus.ts";

/*
 * A picture menu's layout as a file (ADR 0029, amendment "picture menus", decision P5): the boxes and how the menu is shown, with the
 * name of each dish a box names, so the file can be loaded again here or in another business with the same dishes. It holds no picture,
 * no price and nothing that is not on the screen already. Pure: no database.
 */
export const LAYOUT_FILE_VERSION = 1;
export interface LayoutFile {
  foodcostLayout: number;
  name: string;
  /** The size of the picture the boxes were placed on, for the person who reads the file; places are fractions and do not need it. */
  picture: { width: number; height: number } | null;
  layout: Layout;
  /** The name of each dish a box names, by its id here. */
  dishes: Record<string, string>;
}

export function layoutFile(menu: BuiltMenu, names: ReadonlyMap<string, string>): LayoutFile {
  const dishes: Record<string, string> = {};
  for (const b of menu.layout.boxes) {
    const name = noDish(b.kind) ? undefined : names.get(b.itemId);
    if (name !== undefined) dishes[b.itemId] = name;
  }
  return {
    foodcostLayout: LAYOUT_FILE_VERSION,
    name: menu.name,
    picture: menu.picture ? { width: menu.picture.width, height: menu.picture.height } : null,
    layout: menu.layout,
    dishes,
  };
}

const key = (name: string) => name.trim().toLowerCase();

/**
 * A layout file read for this business: a box keeps its dish when the dish's id is known here, else takes the dish of the same name
 * (when exactly one has it), else is left out. Every value is checked as on a save. `items` are the business's dishes that are on the menu.
 */
export function readLayoutFile(input: unknown, items: { id: string; name: string }[]): { layout: Layout; byName: number; dropped: number } {
  const o = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : null;
  if (!o || typeof o.foodcostLayout !== "number")
    throw new InputError("That file is not a layout saved from a picture menu. Choose a file made with “Download the layout”.", "file");
  if (o.foodcostLayout > LAYOUT_FILE_VERSION)
    throw new InputError("That layout file was made by a newer version. Update this server first, then load it again.", "file");
  const layout = o.layout && typeof o.layout === "object" && !Array.isArray(o.layout) ? (o.layout as Record<string, unknown>) : {};
  const named = o.dishes && typeof o.dishes === "object" && !Array.isArray(o.dishes) ? (o.dishes as Record<string, unknown>) : {};
  const ids = new Set(items.map((i) => i.id));
  const byKey = new Map<string, string[]>();
  for (const i of items) byKey.set(key(i.name), [...(byKey.get(key(i.name)) ?? []), i.id]);
  let byName = 0;
  let dropped = 0;
  const boxes: unknown[] = [];
  for (const raw of Array.isArray(layout.boxes) ? layout.boxes : []) {
    const b = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    if (noDish(String(b.kind)) || (typeof b.itemId === "string" && ids.has(b.itemId))) {
      boxes.push(b);
      continue;
    }
    const name = typeof b.itemId === "string" ? named[b.itemId] : undefined;
    const same = typeof name === "string" ? (byKey.get(key(name)) ?? []) : [];
    if (same.length === 1) {
      boxes.push({ ...b, itemId: same[0] });
      byName++;
    } else dropped++;
  }
  return { layout: cleanLayout({ ...layout, boxes }, undefined, ids), byName, dropped };
}
