import { InputError } from "@foodcost/kitchen";
import type { Bundle, Row } from "./bundle.ts";
import { BACKUP_TABLES, LOYALTY_TABLES, RENTAL_TABLES, SETTING_PART, type BackupTable } from "./tables.ts";

/**
 * The parts a backup can be made of. A backup of everything names none; one of parts names them (file version 3)
 * and holds, besides the base every file has (sites, kitchen stations, roles, which apps are on), only the tables,
 * settings, events and pictures of those parts. A part that can't stand without another brings it along.
 */
export const PARTS = ["inventory", "stock", "recipes", "menu", "production", "shifts", "tasks", "books", "loyalty", "rental"] as const;
export type Part = (typeof PARTS)[number];

/** What a part can't be restored without; chosen for the person, never refused. */
export const PART_NEEDS: Record<Part, Part[]> = {
  inventory: [],
  stock: ["inventory"],
  recipes: ["inventory"],
  menu: ["recipes", "inventory"],
  production: ["recipes", "inventory"],
  shifts: [],
  tasks: ["shifts"],
  books: [],
  loyalty: [],
  rental: [],
};

/** One letter per part, for the name of a file of parts. */
export const PART_LETTER: Record<Part, string> = {
  inventory: "i",
  stock: "s",
  recipes: "r",
  menu: "m",
  production: "p",
  shifts: "h",
  tasks: "t",
  books: "b",
  loyalty: "l",
  rental: "n",
};

/**
 * Where each backed-up table belongs. `base` is in every file; `split` is divided over the parts row by row
 * (pictures by who uses them, events by their type, settings by their key).
 */
export const TABLE_PART: Record<BackupTable, Part | "base" | "split"> = {
  sites: "base",
  stations: "base",
  floor_zones: "base",
  floor_tables: "base",
  floor_walls: "base",
  floor_items: "base",
  // Stations are in the base, stock locations in the stock part: a mark travels with the stock part and is left out without it.
  floor_marks: "stock",
  company_roles: "base",
  images: "split",
  events: "split",
  company_settings: "split",
  vendors: "inventory",
  ingredient_groups: "inventory",
  ingredients: "inventory",
  barcodes: "inventory",
  ingredient_packs: "inventory",
  invoice_matches: "inventory",
  stock_locations: "stock",
  stock_items: "stock",
  stock_levels: "stock",
  purchase_orders: "stock",
  purchase_order_lines: "stock",
  cookbooks: "recipes",
  cookbook_recipes: "recipes",
  recipes: "recipes",
  recipe_lines: "recipes",
  menu_groups: "menu",
  menu_items: "menu",
  menu_item_prices: "menu",
  menu_item_stations: "menu",
  menu_item_components: "menu",
  menus: "menu",
  menu_schedules: "menu",
  devices: "menu",
  display_slides: "menu",
  production_plans: "production",
  production_plan_shares: "production",
  // Quotes name dishes and sites; they travel with the menu part (which brings recipes and inventory along).
  quote_contacts: "menu",
  quotes: "menu",
  quote_lines: "menu",
  quote_versions: "menu",
  quote_answers: "menu",
  // The meal plan (John, 29 Dec) travels with the menu part: its entries name recipes and sites.
  meal_slots: "menu",
  meal_plan_entries: "menu",
  // Price requests name suppliers and ingredients; they travel with the inventory part.
  price_requests: "inventory",
  price_request_lines: "inventory",
  price_request_suppliers: "inventory",
  price_request_answers: "inventory",
  positions: "shifts",
  staff: "shifts",
  employment_contracts: "shifts",
  staff_positions: "shifts",
  staff_managers: "shifts",
  dimona_declarations: "shifts",
  shift_series: "shifts",
  shifts: "shifts",
  staffing_needs: "shifts",
  roster_templates: "shifts",
  availability: "shifts",
  time_off: "shifts",
  shift_absences: "shifts",
  timesheets: "shifts",
  staff_documents: "shifts",
  student_years: "shifts",
  tasks: "tasks",
  task_steps: "tasks",
  task_media: "tasks",
  supplier_papers: "inventory",
  task_assignments: "tasks",
  ledger_accounts: "books",
  ledger_journals: "books",
  ledger_years: "books",
  ledger_entries: "books",
  ledger_lines: "books",
  ledger_customers: "books",
  ledger_bills: "books",
  ledger_bill_payments: "books",
  ledger_sales: "books",
  ledger_sale_receipts: "books",
  ledger_bank_lines: "books",
  ledger_cash_counts: "books",
  ledger_vat_returns: "books",
  // Guests are personal data: they travel with their own part, never with a recipe or price backup.
  ...(Object.fromEntries(LOYALTY_TABLES.map((t) => [t, "loyalty"])) as Record<(typeof LOYALTY_TABLES)[number], "loyalty">),
  // Rental bookings hold customers' sealed details and photos: they travel with their own part.
  ...(Object.fromEntries(RENTAL_TABLES.map((t) => [t, "rental"])) as Record<(typeof RENTAL_TABLES)[number], "rental">),
};

/** An event belongs to the part that wrote it: the clock and the roster to shifts, a finished task to tasks, every stock movement, sale and stocktake to stock. */
export function partOfEvent(type: unknown): Part {
  const t = String(type ?? "");
  if (t.startsWith("clock.") || t.startsWith("roster.")) return "shifts";
  if (t.startsWith("task.")) return "tasks";
  return "stock";
}

/** The parts with everything they need, in the order of `PARTS`. */
export function withNeeds(parts: readonly Part[]): Part[] {
  const all = new Set<Part>(parts);
  for (const p of parts) for (const n of PART_NEEDS[p]) all.add(n);
  return PARTS.filter((p) => all.has(p));
}

/**
 * What a request says about parts: null means everything (nothing said, or all nine), otherwise the parts with what
 * they need. A name that is not a part, or an empty list, is refused.
 */
export function cleanParts(raw: unknown): Part[] | null {
  if (raw == null) return null;
  if (!Array.isArray(raw)) throw new InputError("Choose the parts of the backup from the list.", "parts");
  const known = raw.filter((p): p is Part => (PARTS as readonly unknown[]).includes(p));
  if (known.length !== raw.length) throw new InputError("Choose the parts of the backup from the list.", "parts");
  if (!known.length) throw new InputError("Choose at least one part, or back up everything.", "parts");
  const all = withNeeds(known);
  return all.length === PARTS.length ? null : all;
}

/** The tables a backup of these parts reads; all of them for a backup of everything. */
export function tablesOf(parts: readonly Part[] | null | undefined): BackupTable[] {
  if (!parts) return BACKUP_TABLES;
  return BACKUP_TABLES.filter((t) => {
    const p = TABLE_PART[t];
    return p === "base" || p === "split" || parts.includes(p);
  });
}

const settingIn = (parts: readonly Part[], key: unknown) => {
  const p = SETTING_PART[String(key)];
  return p === "base" || (p !== undefined && parts.includes(p));
};
/** Whether a setting belongs to a backup of these parts (to every backup when no parts are named). */
export function settingInParts(parts: readonly Part[] | null | undefined, key: unknown): boolean {
  return !parts || settingIn(parts, key);
}

/**
 * A backup cut down to some of its parts: the other parts' tables are empty and named in `absent`, so a restore says
 * nothing about them; settings, events, earlier prices and pictures follow their part. A picture stays when a row
 * that stays names its id, in a column or inside JSON. Parts the backup itself does not have can't be asked for:
 * what comes out has the parts both name.
 */
export function narrowBundle(b: Bundle, asked: readonly Part[] | null | undefined): Bundle {
  const has = b.meta.parts ?? null;
  if (!asked) return b;
  const parts = PARTS.filter((p) => asked.includes(p) && (!has || has.includes(p)));
  if (!has && parts.length === PARTS.length) return b;
  const keep = new Set(tablesOf(parts));
  const tables = {} as Record<BackupTable, Row[]>;
  for (const t of BACKUP_TABLES) tables[t] = keep.has(t) ? b.tables[t] : [];
  tables.company_settings = tables.company_settings.filter((r) => settingIn(parts, r.key));
  tables.events = tables.events.filter((r) => parts.includes(partOfEvent(r.type)));
  // Every text and number of the rows that stay, once: a picture is kept when its id is among them.
  const said = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.startsWith("{") || v.startsWith("[")) {
        try {
          walk(JSON.parse(v));
        } catch {
          /* not JSON: names no picture */
        }
      } else if (v.length <= 64) said.add(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const t of BACKUP_TABLES) if (t !== "images" && t !== "events") walk(tables[t]);
  tables.images = tables.images.filter((r) => said.has(String(r.id)));
  const pictures = new Map([...b.pictures].filter(([id]) => said.has(id)));
  const absent = BACKUP_TABLES.filter((t) => !keep.has(t) || b.absent?.includes(t));
  return {
    meta: { ...b.meta, version: 3, parts },
    tables,
    pictures,
    media: parts.includes("tasks") ? b.media : new Map(),
    papers: parts.includes("inventory") ? b.papers : new Map(),
    rentalFiles: parts.includes("rental") ? b.rentalFiles : new Map(),
    absent,
    priceHistory: parts.includes("inventory") ? b.priceHistory : [],
  };
}
