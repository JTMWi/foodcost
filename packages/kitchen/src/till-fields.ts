import { createRow, updateRow, type ChangeContext, type CompanyScope } from "@foodcost/db";
import { InputError } from "./errors.ts";

/**
 * What a till needs to know of a dish besides its price (ADR 0010, 0011): the product code the till knows it by, and its menu group.
 * Two rules live here. A code is never given to another product: not while a dish has it, and not after either, once a published menu
 * version carried it (a till's records name products by that code for years). And a dish keeps the code it was published with: it
 * can be given one, and changed until the first version with it is out, then no more.
 */
export interface MenuGroup {
  id: string;
  code: string;
  name: string;
  /** Food cost target in percent for the dishes of this group; null = the company's target. */
  targetPercent: number | null;
}
export interface TillDish {
  id: string;
  name: string;
  category: string | null;
  productCode: string | null;
  menuGroupId: string | null;
  /** True once a published version carried this dish with its code: the code then stays. */
  codeFixed: boolean;
}

const MENU_GROUPS_MAX = 40;
const CODE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,19}$/;

/** The menu groups in their order, without the archived ones. */
export async function listMenuGroups(scope: CompanyScope): Promise<MenuGroup[]> {
  return scope
    .selectFrom("menu_groups")
    .select(["id", "code", "name", "target_food_cost_percent"])
    .where("archived_at", "is", null)
    .orderBy("position")
    .orderBy("code")
    .execute()
    .then((rows) => rows.map((r) => ({ id: r.id, code: r.code, name: r.name, targetPercent: r.target_food_cost_percent })));
}

/**
 * Saves the list of menu groups in the order sent. One that is left out is archived, never deleted (an older menu version names it),
 * and comes back when its code is sent again. A dish of an archived menu group has no menu group until it gets another.
 */
export async function saveMenuGroups(scope: CompanyScope, ctx: ChangeContext, raw: unknown): Promise<MenuGroup[]> {
  if (!Array.isArray(raw)) throw new InputError("Send the list of menu groups.", "menuGroups");
  if (raw.length > MENU_GROUPS_MAX)
    throw new InputError(`A list of at most ${MENU_GROUPS_MAX} menu groups.`, "menuGroups", {
      key: "A list of at most {{MENU_GROUPS_MAX}} menu groups.",
      values: { MENU_GROUPS_MAX },
    });
  const asked = raw.map((d) => {
    const o = d && typeof d === "object" ? (d as Record<string, unknown>) : {};
    const name = typeof o.name === "string" ? o.name.trim().replace(/\s+/g, " ") : "";
    const code = typeof o.code === "string" ? o.code.trim() : "";
    if (!name || name.length > 40) throw new InputError("Give every menu group a name of 1 to 40 characters.", "menuGroups");
    if (!CODE.test(code))
      throw new InputError(`Give "${name}" a code of 1 to 20 letters or digits (a dot, dash or underscore may be inside).`, "menuGroups", {
        key: 'Give "{{name}}" a code of 1 to 20 letters or digits (a dot, dash or underscore may be inside).',
        values: { name },
      });
    // Left out = unchanged; empty or null = back to the company's target; else a percentage.
    let target: number | null | undefined;
    if (o.targetPercent !== undefined) {
      if (o.targetPercent === null || o.targetPercent === "") target = null;
      else {
        const n = Number(o.targetPercent);
        if (!Number.isFinite(n) || n < 1 || n > 99)
          throw new InputError(`The target for "${name}" is a percentage from 1 to 99.`, "menuGroups", {
            key: 'The target for "{{name}}" is a percentage from 1 to 99.',
            values: { name },
          });
        target = n;
      }
    }
    return { id: typeof o.id === "string" ? o.id : null, code, name, target };
  });
  for (const [i, d] of asked.entries()) {
    if (asked.some((x, j) => j !== i && x.code.toLowerCase() === d.code.toLowerCase()))
      throw new InputError(`The code ${d.code} is in the list twice.`, "menuGroups", {
        key: "The code {{code}} is in the list twice.",
        values: { code: d.code },
      });
    if (asked.some((x, j) => j !== i && x.name.toLowerCase() === d.name.toLowerCase()))
      throw new InputError(`"${d.name}" is in the list twice.`, "menuGroups", {
        key: '"{{name}}" is in the list twice.',
        values: { name: d.name },
      });
  }
  const now = ctx.now ?? Date.now();
  const stored = await scope.selectFrom("menu_groups").selectAll().execute();
  const kept = new Set<string>();
  for (const [position, d] of asked.entries()) {
    // By id first; else the row that has this code (an archived one comes back, since two rows can't share a code).
    const row = stored.find((r) => r.id === d.id) ?? stored.find((r) => r.code.toLowerCase() === d.code.toLowerCase());
    if (!row) {
      const id = crypto.randomUUID();
      await createRow(
        scope,
        ctx,
        "menu_groups",
        { id, code: d.code, name: d.name, position, archived_at: null, created_at: now, target_food_cost_percent: d.target ?? null },
        `Menu group ${d.name}`,
      );
      kept.add(id);
      continue;
    }
    kept.add(row.id);
    const clash = stored.find((r) => r.id !== row.id && r.code.toLowerCase() === d.code.toLowerCase());
    if (clash)
      throw new InputError(`The code ${d.code} belongs to the menu group "${clash.name}".`, "menuGroups", {
        key: 'The code {{code}} belongs to the menu group "{{name}}".',
        values: { code: d.code, name: clash.name },
      });
    const patch: { code?: string; name?: string; position?: number; archived_at?: null; target_food_cost_percent?: number | null } = {};
    if (row.code !== d.code) patch.code = d.code;
    if (row.name !== d.name) patch.name = d.name;
    if (row.position !== position) patch.position = position;
    if (row.archived_at != null) patch.archived_at = null;
    if (d.target !== undefined && row.target_food_cost_percent !== d.target) patch.target_food_cost_percent = d.target;
    if (Object.keys(patch).length) await updateRow(scope, ctx, "menu_groups", row.id, patch, `Menu group ${d.name}`);
  }
  for (const r of stored) {
    if (kept.has(r.id) || r.archived_at != null) continue;
    await updateRow(scope, ctx, "menu_groups", r.id, { archived_at: now }, `Menu group ${r.name}`);
  }
  return listMenuGroups(scope);
}

/** Every product code a published version ever carried, with the product that had it. */
async function publishedCodes(scope: CompanyScope): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const v of await scope.selectFrom("menu_versions").select("snapshot").orderBy("published_at").execute()) {
    try {
      const menu = JSON.parse(v.snapshot) as { products?: { id?: unknown; code?: unknown }[] };
      for (const p of menu.products ?? []) if (typeof p.code === "string" && typeof p.id === "string") out.set(p.code.toLowerCase(), p.id);
    } catch {
      // A snapshot we wrote always parses; one that does not names no code.
    }
  }
  return out;
}

/** Every product code that is taken (compared without capitals): the codes of the dishes now and every code a published version carried. */
export async function codesTaken(scope: CompanyScope): Promise<Set<string>> {
  const taken = new Set((await publishedCodes(scope)).keys());
  for (const r of await scope.selectFrom("menu_items").select("product_code").where("product_code", "is not", null).execute())
    taken.add(r.product_code!.toLowerCase());
  return taken;
}

/** Hands out the next free whole numbers as codes, one at a time, starting above the largest number taken. */
export function numberGiver(taken: Set<string>): () => string {
  let next = 1;
  for (const code of taken) if (/^\d{1,9}$/.test(code)) next = Math.max(next, Number(code) + 1);
  return () => String(next++);
}

/** The dishes with their till fields, by name, and the next number that is free as a code. */
export async function tillDishes(scope: CompanyScope): Promise<{ dishes: TillDish[]; nextCode: string }> {
  const rows = await scope
    .selectFrom("menu_items")
    .select(["id", "name", "category", "product_code", "menu_group_id"])
    .where("archived_at", "is", null)
    .orderBy("name_key")
    .orderBy("id")
    .execute();
  const live = new Set((await listMenuGroups(scope)).map((d) => d.id));
  const published = await publishedCodes(scope);
  const nextCode = numberGiver(await codesTaken(scope))();
  return {
    dishes: rows.map((r) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      productCode: r.product_code,
      menuGroupId: r.menu_group_id && live.has(r.menu_group_id) ? r.menu_group_id : null,
      codeFixed: r.product_code != null && published.get(r.product_code.toLowerCase()) === r.id,
    })),
    nextCode,
  };
}

/**
 * Sets a dish's product code, its menu group or both: what is left out stays. Not an undoable edit on purpose: taking back the save
 * of a code could hand a published code to nobody, or bring back one that another dish got since.
 */
export async function setTillFields(
  scope: CompanyScope,
  input: { menuItemId: unknown; productCode?: unknown; menuGroupId?: unknown },
): Promise<void> {
  const dish =
    typeof input.menuItemId === "string"
      ? await scope
          .selectFrom("menu_items")
          .select(["id", "name", "product_code", "menu_group_id"])
          .where("id", "=", input.menuItemId)
          .executeTakeFirst()
      : undefined;
  if (!dish) throw new InputError("That dish is no longer on the menu.", "menuItemId");
  const patch: { product_code?: string | null; menu_group_id?: string | null } = {};
  if (input.productCode !== undefined) {
    const code = typeof input.productCode === "string" ? input.productCode.trim() : "";
    if (code !== (dish.product_code ?? "")) {
      const published = await publishedCodes(scope);
      if (dish.product_code != null && published.get(dish.product_code.toLowerCase()) === dish.id)
        throw new InputError(
          `${dish.name} was published to a till with the code ${dish.product_code}, so it keeps that code. For another code, make a new dish.`,
          "productCode",
          {
            key: "{{name}} was published to a till with the code {{product_code}}, so it keeps that code. For another code, make a new dish.",
            values: { name: dish.name, product_code: dish.product_code },
          },
        );
      if (code && !CODE.test(code))
        throw new InputError("A product code is 1 to 20 letters or digits (a dot, dash or underscore may be inside).", "productCode");
      if (code) {
        // Codes are compared without minding capitals, so "A1" and "a1" are never two products.
        const others = await scope
          .selectFrom("menu_items")
          .select(["id", "name", "product_code"])
          .where("product_code", "is not", null)
          .execute();
        const other = others.find((o) => o.id !== dish.id && o.product_code!.toLowerCase() === code.toLowerCase());
        if (other)
          throw new InputError(`The code ${code} is the code of ${other.name}. Two products never share a code.`, "productCode", {
            key: "The code {{code}} is the code of {{name}}. Two products never share a code.",
            values: { code, name: other.name },
          });
        const before = published.get(code.toLowerCase());
        if (before !== undefined && before !== dish.id)
          throw new InputError(
            `The code ${code} was used for a product that a till knows. A code is never given to another product.`,
            "productCode",
            {
              key: "The code {{code}} was used for a product that a till knows. A code is never given to another product.",
              values: { code },
            },
          );
      }
      patch.product_code = code || null;
    }
  }
  if (input.menuGroupId !== undefined) {
    const id = typeof input.menuGroupId === "string" && input.menuGroupId ? input.menuGroupId : null;
    if (id && !(await listMenuGroups(scope)).some((d) => d.id === id))
      throw new InputError("Choose a menu group from the list.", "menuGroupId");
    if (id !== dish.menu_group_id) patch.menu_group_id = id;
  }
  if (Object.keys(patch).length) await scope.updateTable("menu_items").set(patch).where("id", "=", dish.id).execute();
}
