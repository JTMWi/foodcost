import { createHash } from "node:crypto";
import {
  createRow,
  deleteRow,
  updateRow,
  ALL_UNIT_COLUMNS,
  unitsAllowed,
  type ChangeContext,
  type CompanyScope,
  type HistoryTable,
  type Sealer,
} from "@foodcost/db";
import { IMAGE_MAX_BYTES, InputError, sniffImage } from "@foodcost/kitchen";
import { cleanFilename, PAPER_KINDS, PAPER_MAX_BYTES, PAPERS_PER_SUPPLIER, sniffInvoice } from "@foodcost/importer";
import type { Bundle, Row } from "./bundle.ts";
import { restoreLoyalty } from "./loyalty-restore.ts";
import { restoreRental } from "./rental-restore.ts";
import { settingInParts, type Part } from "./parts.ts";
import {
  BACKED_UP_SETTINGS,
  BACKUP_TABLES,
  COLUMNS,
  LOYALTY_TABLES,
  RENTAL_TABLES,
  SCREEN_STATE,
  SEALED_STAFF_COLUMNS,
  type BackupTable,
} from "./tables.ts";

/**
 * Comparing a backup with what is here, and restoring it whole or item by
 * item (legacy/backup.js did the same on documents). An "item" is what a
 * person thinks of as one thing: an ingredient with its barcodes, a recipe
 * with its lines, a menu item with its prices and parts, a stock item with
 * its levels, a person with their contracts, one setting.
 *
 * Rows are matched by id, then by name (so a backup from another business,
 * or a recreated "Flour", lands on the "Flour" that is here). A backup from
 * another business gets new ids, so it can never collide with rows of the
 * business it came from on the same server.
 *
 * Menus on screens, their schedules and the screens themselves are items too,
 * written directly (they are not in the change history). A screen never comes
 * back paired: the file holds no token, and a restore makes none.
 *
 * Every row is written through createRow/updateRow/deleteRow in one batch,
 * so one undo on the History screen takes the whole restore back. Settings,
 * pictures, invoice wording and events are written directly; the safety copy
 * made before a restore holds them.
 */
export type UnitKind =
  | "site"
  | "station"
  | "floorZone"
  | "floorTable"
  | "floorWall"
  | "floorItem"
  | "floorMark"
  | "vendor"
  | "group"
  | "ingredient"
  | "cookbook"
  | "recipe"
  | "menu_group"
  | "menu"
  | "screenMenu"
  | "schedule"
  | "screen"
  | "location"
  | "stock"
  | "position"
  | "staff"
  | "setting";
export const KIND_LABELS: Record<UnitKind, string> = {
  site: "Sites",
  station: "Kitchen stations",
  floorZone: "Floor zones",
  floorTable: "Tables",
  floorWall: "Walls",
  floorItem: "Furniture",
  floorMark: "Kitchen plan places",
  vendor: "Vendors",
  group: "Ingredient groups",
  ingredient: "Ingredients",
  cookbook: "Cookbooks",
  recipe: "Recipes",
  menu_group: "Menu groups",
  menu: "Menu items",
  screenMenu: "Screen menus",
  schedule: "Menu schedules",
  screen: "Screens",
  location: "Stock locations",
  stock: "Tracked stock",
  position: "Positions",
  staff: "Staff",
  setting: "Settings",
};

interface KindSpec {
  kind: UnitKind;
  table: BackupTable;
  children: { table: BackupTable; fk: string; label: string }[];
  /** Match key for rows with different ids; unique = the database refuses two rows with the same key. */
  natural?: (r: Row) => string | null;
  unique?: boolean;
  /** Replace mode removes items of this kind that the backup doesn't have. */
  removable: boolean;
  /** Children are deleted and written again (false: matched by id, for contracts that Dimona declarations point at). */
  recreate: boolean;
  /** Written with plain inserts and updates: the table is not in the change history, so Undo does not take it back. */
  direct?: boolean;
}

const low = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : null);
const KINDS: KindSpec[] = [
  { kind: "site", table: "sites", children: [], natural: (r) => low(r.name), removable: false, recreate: true },
  { kind: "station", table: "stations", children: [], natural: (r) => `${r.site_id}|${low(r.name)}`, removable: false, recreate: true },
  {
    kind: "floorZone",
    table: "floor_zones",
    children: [],
    natural: (r) => `${r.site_id}|${low(r.name)}`,
    removable: false,
    recreate: true,
  },
  {
    kind: "floorTable",
    table: "floor_tables",
    children: [],
    natural: (r) => `${r.site_id}|${low(r.name)}`,
    removable: false,
    recreate: true,
  },
  {
    kind: "floorWall",
    table: "floor_walls",
    children: [],
    natural: (r) => `${r.site_id}|${r.room}|${r.points}`,
    removable: false,
    recreate: true,
  },
  {
    kind: "floorItem",
    table: "floor_items",
    children: [],
    natural: (r) => `${r.site_id}|${r.room}|${r.kind}|${r.x}|${r.y}`,
    removable: false,
    recreate: true,
  },
  { kind: "vendor", table: "vendors", children: [], natural: (r) => low(r.name), removable: true, recreate: true },
  {
    kind: "group",
    table: "ingredient_groups",
    children: [],
    natural: (r) => low(r.name_key),
    unique: true,
    removable: true,
    recreate: true,
  },
  {
    kind: "ingredient",
    table: "ingredients",
    children: [
      // Pack sizes first: a barcode may name one of them.
      { table: "ingredient_packs", fk: "ingredient_id", label: "pack sizes" },
      { table: "barcodes", fk: "ingredient_id", label: "barcodes" },
    ],
    natural: (r) => low(r.name_key),
    unique: true,
    removable: true,
    recreate: true,
  },
  { kind: "cookbook", table: "cookbooks", children: [], natural: (r) => low(r.name_key), unique: true, removable: false, recreate: true },
  {
    kind: "recipe",
    table: "recipes",
    children: [
      { table: "recipe_lines", fk: "recipe_id", label: "lines" },
      { table: "cookbook_recipes", fk: "recipe_id", label: "cookbooks" },
    ],
    natural: (r) => low(r.name),
    removable: true,
    recreate: true,
  },
  { kind: "menu_group", table: "menu_groups", children: [], natural: (r) => low(r.code), unique: true, removable: true, recreate: true },
  {
    kind: "menu",
    table: "menu_items",
    natural: (r) => low(r.name_key),
    unique: true,
    removable: true,
    recreate: true,
    children: [
      { table: "menu_item_prices", fk: "menu_item_id", label: "prices" },
      { table: "menu_item_components", fk: "menu_item_id", label: "parts" },
      { table: "menu_item_stations", fk: "menu_item_id", label: "stations" },
    ],
  },
  // Never removed by "replace everything": a screen that stays may still show the menu or follow the schedule.
  { kind: "screenMenu", table: "menus", children: [], natural: (r) => low(r.name), removable: false, recreate: true, direct: true },
  { kind: "schedule", table: "menu_schedules", children: [], natural: (r) => low(r.name), removable: false, recreate: true, direct: true },
  {
    kind: "screen",
    table: "devices",
    children: [{ table: "display_slides", fk: "device_id", label: "pictures" }],
    // A removed screen or a till hub here is never matched by name.
    natural: (r) => (r.revoked_at != null || !isScreenRow(r) ? null : `${r.site_id}|${low(r.name)}`),
    removable: false,
    recreate: true,
    direct: true,
  },
  {
    kind: "location",
    table: "stock_locations",
    children: [],
    natural: (r) => `${r.site_id}|${low(r.name_key)}`,
    unique: true,
    removable: true,
    recreate: true,
  },
  {
    kind: "floorMark",
    table: "floor_marks",
    children: [],
    natural: (r) => `${r.site_id}|${r.station_id ?? ""}|${r.location_id ?? ""}`,
    removable: false,
    recreate: true,
  },
  {
    kind: "stock",
    table: "stock_items",
    children: [{ table: "stock_levels", fk: "stock_item_id", label: "stock levels" }],
    natural: (r) => `${r.site_id}|${r.ingredient_id}`,
    unique: true,
    removable: true,
    recreate: true,
  },
  { kind: "position", table: "positions", children: [], natural: (r) => low(r.name), removable: false, recreate: true },
  {
    kind: "staff",
    table: "staff",
    children: [
      { table: "employment_contracts", fk: "staff_id", label: "contracts" },
      { table: "staff_positions", fk: "staff_id", label: "positions" },
      { table: "staff_managers", fk: "staff_id", label: "managers" },
    ],
    removable: false,
    recreate: false,
  },
];
const KIND_OF_TABLE = new Map(KINDS.map((k) => [k.table, k]));
const DIRECT = new Set<BackupTable>(KINDS.filter((k) => k.direct).flatMap((k) => [k.table, ...k.children.map((c) => c.table)]));
function isScreenRow(r: Row) {
  return r.kind === "kds" || r.kind === "other";
}

/** Columns that hold another row's id. */
const FKS: Partial<Record<BackupTable, Record<string, BackupTable>>> = {
  stations: { site_id: "sites" },
  floor_zones: { site_id: "sites" },
  floor_tables: { site_id: "sites", zone_id: "floor_zones" },
  floor_walls: { site_id: "sites" },
  floor_items: { site_id: "sites" },
  floor_marks: { site_id: "sites", station_id: "stations", location_id: "stock_locations" },
  ingredient_groups: { default_ingredient_id: "ingredients" },
  ingredients: { group_id: "ingredient_groups", vendor_id: "vendors" },
  barcodes: { ingredient_id: "ingredients", pack_id: "ingredient_packs", vendor_id: "vendors" },
  ingredient_packs: { ingredient_id: "ingredients" },
  cookbook_recipes: { cookbook_id: "cookbooks", recipe_id: "recipes" },
  recipes: { prep_ingredient_id: "ingredients" },
  recipe_lines: { recipe_id: "recipes", ingredient_id: "ingredients", group_id: "ingredient_groups", sub_recipe_id: "recipes" },
  menu_items: { station_id: "stations", menu_group_id: "menu_groups" },
  menu_item_prices: { menu_item_id: "menu_items" },
  menu_item_components: { menu_item_id: "menu_items", recipe_id: "recipes", ingredient_id: "ingredients" },
  menu_item_stations: { menu_item_id: "menu_items", site_id: "sites", station_id: "stations" },
  menus: { image_id: "images" },
  devices: { site_id: "sites" },
  display_slides: { device_id: "devices", image_id: "images" },
  stock_locations: { site_id: "sites" },
  stock_items: { site_id: "sites", ingredient_id: "ingredients" },
  stock_levels: { stock_item_id: "stock_items", location_id: "stock_locations" },
  invoice_matches: { ingredient_id: "ingredients" },
  production_plans: { recipe_id: "recipes", site_id: "sites", staff_id: "staff", assignment_id: "task_assignments" },
  production_plan_shares: { plan_id: "production_plans", site_id: "sites" },
  quotes: { site_id: "sites", contact_id: "quote_contacts" },
  quote_lines: { quote_id: "quotes", menu_item_id: "menu_items" },
  quote_versions: { quote_id: "quotes" },
  quote_answers: { quote_id: "quotes", version_id: "quote_versions" },
  meal_plan_entries: { site_id: "sites", slot_id: "meal_slots", recipe_id: "recipes" },
  price_requests: { site_id: "sites" },
  price_request_lines: { request_id: "price_requests", ingredient_id: "ingredients" },
  price_request_suppliers: { request_id: "price_requests", vendor_id: "vendors" },
  price_request_answers: { request_id: "price_requests", line_id: "price_request_lines", vendor_id: "vendors" },
  purchase_orders: { site_id: "sites", vendor_id: "vendors" },
  purchase_order_lines: { order_id: "purchase_orders", ingredient_id: "ingredients" },
  employment_contracts: { staff_id: "staff", site_id: "sites" },
  staff_positions: { staff_id: "staff", position_id: "positions" },
  staff_managers: { staff_id: "staff", manager_id: "staff" },
  dimona_declarations: { contract_id: "employment_contracts" },
  shifts: { site_id: "sites", position_id: "positions", staff_id: "staff", series_id: "shift_series" },
  staffing_needs: { site_id: "sites", position_id: "positions" },
  roster_templates: { site_id: "sites" },
  availability: { staff_id: "staff" },
  time_off: { staff_id: "staff" },
  staff_documents: { staff_id: "staff" },
  student_years: { staff_id: "staff" },
  shift_absences: { staff_id: "staff", site_id: "sites", shift_id: "shifts" },
  timesheets: { staff_id: "staff" },
  task_steps: { task_id: "tasks" },
  task_media: { task_id: "tasks" },
  supplier_papers: { vendor_id: "vendors" },
  task_assignments: { task_id: "tasks", site_id: "sites", shift_id: "shifts", staff_id: "staff" },
  events: { site_id: "sites" },
  ledger_bills: { vendor_id: "vendors" },
  ledger_lines: { site_id: "sites" },
};
/** References a row can't do without; a row whose reference is missing is left out. */
const REQUIRED: Partial<Record<BackupTable, string[]>> = {
  stations: ["site_id"],
  floor_zones: ["site_id"],
  floor_tables: ["site_id"],
  floor_walls: ["site_id"],
  floor_items: ["site_id"],
  floor_marks: ["site_id"],
  barcodes: ["ingredient_id"],
  ingredient_packs: ["ingredient_id"],
  recipe_lines: ["recipe_id"],
  cookbook_recipes: ["cookbook_id", "recipe_id"],
  menu_item_prices: ["menu_item_id"],
  menu_item_components: ["menu_item_id"],
  menu_item_stations: ["menu_item_id", "site_id", "station_id"],
  devices: ["site_id"],
  display_slides: ["device_id", "image_id"],
  task_media: ["task_id"],
  supplier_papers: ["vendor_id"],
  stock_locations: ["site_id"],
  stock_items: ["site_id", "ingredient_id"],
  stock_levels: ["stock_item_id", "location_id"],
  invoice_matches: ["ingredient_id"],
  production_plans: ["recipe_id", "site_id"],
  production_plan_shares: ["plan_id", "site_id"],
  quotes: ["site_id", "contact_id"],
  quote_lines: ["quote_id"],
  quote_versions: ["quote_id"],
  quote_answers: ["quote_id", "version_id"],
  meal_plan_entries: ["site_id", "slot_id"],
  price_requests: ["site_id"],
  price_request_lines: ["request_id"],
  price_request_suppliers: ["request_id", "vendor_id"],
  price_request_answers: ["request_id", "line_id", "vendor_id"],
  purchase_orders: ["site_id"],
  purchase_order_lines: ["order_id", "ingredient_id"],
  employment_contracts: ["staff_id"],
  staff_positions: ["staff_id", "position_id"],
  staff_managers: ["staff_id", "manager_id"],
  dimona_declarations: ["contract_id"],
  shifts: ["site_id"],
  staffing_needs: ["site_id", "position_id"],
  roster_templates: ["site_id"],
  availability: ["staff_id"],
  time_off: ["staff_id"],
  staff_documents: ["staff_id"],
  student_years: ["staff_id"],
  shift_absences: ["staff_id", "site_id"],
  timesheets: ["staff_id"],
  task_steps: ["task_id"],
  task_assignments: ["task_id", "site_id"],
};
/** At least one of these must remain (a database check says so). */
const ONE_OF: Partial<Record<BackupTable, string[]>> = {
  recipe_lines: ["ingredient_id", "group_id", "sub_recipe_id"],
  menu_item_components: ["recipe_id", "ingredient_id"],
};
/** Only restored into the business the backup came from: they record what happened there. */
const SAME_BUSINESS_ONLY: BackupTable[] = [
  "events",
  "dimona_declarations",
  "production_plans",
  "production_plan_shares",
  "quote_contacts",
  "quotes",
  "quote_lines",
  "quote_versions",
  "quote_answers",
  "meal_slots",
  "meal_plan_entries",
  "price_requests",
  "price_request_lines",
  "price_request_suppliers",
  "price_request_answers",
  "purchase_orders",
  "purchase_order_lines",
  "shift_series",
  "shifts",
  "staffing_needs",
  "roster_templates",
  "availability",
  "time_off",
  "staff_documents",
  "student_years",
  "shift_absences",
  "timesheets",
  "tasks",
  "task_steps",
  "task_media",
  "supplier_papers",
  "task_assignments",
  "ledger_accounts",
  "ledger_journals",
  "ledger_years",
  "ledger_entries",
  "ledger_lines",
  "ledger_customers",
  "ledger_bills",
  "ledger_bill_payments",
  "ledger_sales",
  "ledger_sale_receipts",
  "ledger_bank_lines",
  "ledger_cash_counts",
  "ledger_vat_returns",
  ...LOYALTY_TABLES,
  ...RENTAL_TABLES,
];

interface Unit {
  id: string;
  kind: UnitKind;
  key: string;
  name: string;
  row: Row;
  children: Row[][];
}
type Tables = Record<BackupTable, Row[]>;
/* eslint-disable @typescript-eslint/no-explicit-any -- restore walks tables by name; the typed helpers are per table */
type Loose = {
  selectFrom(t: string): { select(cols: string[]): { execute(): Promise<Row[]> } };
  insertInto(t: string, v: Row): { execute(): Promise<unknown>; onConflict(fn: (oc: any) => any): { execute(): Promise<unknown> } };
  updateTable(t: string): any;
  deleteFrom(t: string): any;
};
/* eslint-enable @typescript-eslint/no-explicit-any */

async function readCurrent(scope: CompanyScope): Promise<Tables> {
  const q = scope as unknown as Loose;
  const out = {} as Tables;
  for (const t of BACKUP_TABLES) {
    const cols = t === "events" ? ["id"] : t === "images" ? ["id", "data"] : COLUMNS[t].filter((c) => c !== "data");
    let rows = await q
      .selectFrom(t)
      .select([...cols])
      .execute();
    // Pictures are matched by their bytes, so restoring twice doesn't add them twice.
    if (t === "images") rows = rows.map((r) => ({ id: r.id, hash: hash(r.data as Uint8Array) }));
    if (t === "company_settings") rows = rows.filter((r) => BACKED_UP_SETTINGS.includes(String(r.key)));
    out[t] = rows;
  }
  return out;
}

const hash = (b: Uint8Array | undefined) => (b ? createHash("sha256").update(b).digest("hex") : null);

/** Changes what is inside JSON text. The text stays exactly as written when nothing in it changes, so an unchanged row compares as the same. */
function inJson(text: unknown, change: (v: unknown) => unknown): unknown {
  if (typeof text !== "string") return text;
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return text;
  }
  const next = change(v);
  return stable(next) === stable(v) ? text : JSON.stringify(next);
}
const isObject = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
/** A screen's options are a few short values; anything larger is not one. */
const CONFIG_MAX = 8000;
/** What a box of a picture menu names when its dish did not come along: no dish has this id, so the editor shows the box as gone. */
const GONE_DISH = "gone";

/** Rewrites the backup's ids onto this business: matched rows take the id that is here. */
function mapBackup(b: Bundle, cur: Tables, same: boolean, sealer: Sealer | null) {
  const ids = new Map<BackupTable, Map<string, string>>();
  const fresh = () => crypto.randomUUID();
  // A reference the backup can't resolve is kept only if that row is here: a crafted file must not point
  // at another business's rows (SQLite has no row-level security behind the company filter).
  const hereIds = new Map(BACKUP_TABLES.map((t) => [t, new Set(cur[t].map((r) => String(r.id)))]));
  const mapRef = (t: BackupTable, v: unknown) =>
    v == null ? null : (ids.get(t)?.get(String(v)) ?? (same && hereIds.get(t)?.has(String(v)) ? String(v) : null));
  const withRefs = (t: BackupTable, r: Row) => {
    const out = { ...r };
    for (const [col, target] of Object.entries(FKS[t] ?? {})) if (col in out) out[col] = mapRef(target, out[col]);
    return out;
  };

  // A till hub here is never a screen: a file can't land on one.
  const tills = new Set(cur.devices.filter((r) => !isScreenRow(r)).map((r) => String(r.id)));
  for (const t of BACKUP_TABLES) {
    if (t === "company_settings") continue;
    const m = new Map<string, string>();
    ids.set(t, m);
    const spec = KIND_OF_TABLE.get(t);
    const here = new Set(cur[t].map((r) => String(r.id)));
    const claimed = new Set<string>();
    const rows = b.tables[t];
    if (same)
      for (const r of rows)
        if (here.has(String(r.id))) {
          m.set(String(r.id), String(r.id));
          claimed.add(String(r.id));
        }
    const byName = new Map<string, string>();
    const natural = t === "images" ? (r: Row) => (r.hash as string | undefined) ?? hash(b.pictures.get(String(r.id))) : spec?.natural;
    if (natural)
      for (const r of cur[t]) {
        const k = natural(r);
        if (k && !byName.has(k)) byName.set(k, String(r.id));
      }
    for (const r of rows) {
      const old = String(r.id);
      if (m.has(old)) continue;
      const k = natural?.(withRefs(t, r));
      const match = k ? byName.get(k) : undefined;
      if (match && !claimed.has(match)) {
        m.set(old, match);
        claimed.add(match);
        continue;
      }
      m.set(old, same ? old : fresh());
    }
  }

  const imageRef = (v: unknown) => (typeof v === "string" ? mapRef("images", v) : null);
  const curById = new Map(BACKUP_TABLES.map((t) => [t, new Map(cur[t].map((r) => [String(r.id), r]))]));
  const codeOwner = new Map(cur.menu_items.filter((r) => r.product_code != null).map((r) => [String(r.product_code), String(r.id)]));
  let sealedLost = 0;
  const pictureOf = new Map<string, string>();
  const tables = {} as Tables;
  const lost: string[] = [];
  // Ids inside the JSON of menus, schedules and screens go through the same map as a column does.
  const dishRef = (v: unknown) => mapRef("menu_items", v) ?? (same ? String(v) : GONE_DISH);
  const layoutWith = (v: unknown) =>
    isObject(v) && Array.isArray(v.boxes)
      ? {
          ...v,
          boxes: v.boxes.map((b: unknown) =>
            isObject(b) && typeof b.itemId === "string" && b.itemId ? { ...b, itemId: dishRef(b.itemId) } : b,
          ),
        }
      : v;
  const idList = (t: BackupTable, v: unknown) =>
    (Array.isArray(v) ? v : []).flatMap((id: unknown) => {
      const here = typeof id === "string" ? mapRef(t, id) : null;
      return here ? [here] : [];
    });
  for (const t of BACKUP_TABLES) {
    if (!same && SAME_BUSINESS_ONLY.includes(t)) {
      tables[t] = [];
      continue;
    }
    if (t === "company_settings") {
      tables[t] = b.tables[t]
        .filter((r) => BACKED_UP_SETTINGS.includes(String(r.key)))
        // The logo is a picture's id: it follows the picture, and is left out when the picture did not come along.
        .flatMap((r) => (r.key !== LOGO_SETTING ? [{ ...r }] : imageRef(r.value) ? [{ ...r, value: imageRef(r.value) }] : []));
      continue;
    }
    const out: Row[] = [];
    for (const r of b.tables[t]) {
      const row = withRefs(t, r);
      row.id = ids.get(t)!.get(String(r.id));
      if ((REQUIRED[t] ?? []).some((c) => row[c] == null)) continue;
      // A column added since the backup was made keeps the value that is here, so an older backup
      // doesn't show every row as different or reset what was set since.
      const here = curById.get(t)!.get(String(row.id));
      if (here) for (const col of COLUMNS[t]) if (!(col in row) && col in here) row[col] = here[col];
      // A product code that another menu item here already has is left out; the database allows it once.
      if (t === "menu_items" && row.product_code != null && (codeOwner.get(String(row.product_code)) ?? row.id) !== row.id)
        row.product_code = null;
      if (t === "images") pictureOf.set(String(row.id), String(r.id));
      if (t === "menus") {
        if (row.image_id == null) row.picture_w = row.picture_h = null;
        row.layout = inJson(row.layout, layoutWith);
        row.layout_before = inJson(row.layout_before, layoutWith);
        row.dish_ids = inJson(row.dish_ids, (v) => (Array.isArray(v) ? v.map((id) => dishRef(id)) : v));
      }
      if (t === "menu_schedules") {
        row.entries = inJson(row.entries, (v) => {
          if (!Array.isArray(v)) return v;
          const kept = v.flatMap((e: unknown) => {
            const menuId = isObject(e) ? mapRef("menus", e.menuId) : null;
            return menuId ? [{ ...(e as Row), menuId }] : [];
          });
          if (kept.length < v.length)
            lost.push(
              `${v.length - kept.length} ${v.length - kept.length === 1 ? "line" : "lines"} of the schedule “${String(row.name)}” ${v.length - kept.length === 1 ? "names a menu" : "name menus"} that did not come along, so ${v.length - kept.length === 1 ? "it is" : "they are"} left out.`,
            );
          return kept;
        });
        row.outside = inJson(row.outside, (v) => {
          if (!isObject(v)) return v;
          const { menuId: menu, picture, ...rest } = v;
          const menuId = mapRef("menus", menu);
          const imageId = isObject(picture) ? imageRef(picture.imageId) : null;
          return {
            ...rest,
            // A schedule that showed its picture and lost it shows nothing then.
            ...(rest.kind === "picture" && !imageId ? { kind: "nothing" } : {}),
            ...(menuId ? { menuId } : {}),
            ...(imageId ? { picture: { ...(picture as Row), imageId } } : {}),
          };
        });
      }
      if (t === "devices") {
        // Only a screen, whatever a file says, and never onto a till hub that is here.
        if (tills.has(String(row.id)) || !isScreenRow(row)) continue;
        if (typeof row.mode !== "string" || row.mode.length > 20) row.mode = null;
        // A screen in a backup was paired when the backup was made; one that was removed here since comes back to the list.
        row.revoked_at = null;
        if (!here) for (const col of SCREEN_STATE) row[col] = null;
        let helping: Row = {};
        try {
          const v: unknown = typeof here?.config === "string" ? JSON.parse(here.config) : null;
          if (isObject(v)) helping = v;
        } catch {
          /* nothing to keep */
        }
        row.config =
          typeof row.config === "string" && row.config.length <= CONFIG_MAX
            ? inJson(row.config, (v) => {
                if (!isObject(v)) return {};
                const o: Row = { ...v };
                if ("menuId" in o) o.menuId = mapRef("menus", o.menuId);
                if ("scheduleId" in o) o.scheduleId = mapRef("menu_schedules", o.scheduleId);
                if ("menuIds" in o) o.menuIds = idList("menus", o.menuIds);
                if ("stations" in o) o.stations = idList("stations", o.stations);
                // Whether a prep display is helping with orders today is not the backup's to say.
                if ("ordersUntil" in o) o.ordersUntil = helping.ordersUntil ?? null;
                if ("ordersStation" in o) o.ordersStation = helping.ordersStation ?? null;
                return o;
              })
            : null;
      }
      // Picture ids inside recipes; left as written when none of them changes.
      if (t === "recipes" && row.photos != null) {
        try {
          const list = JSON.parse(String(row.photos)) as unknown[];
          if (list.some((id) => imageRef(id) !== id)) row.photos = JSON.stringify(list.map(imageRef).filter(Boolean));
        } catch {
          row.photos = "[]";
        }
      }
      // The same for the pictures of how a dish is served.
      if (t === "menu_items" && row.serving_photos != null) {
        try {
          const list = JSON.parse(String(row.serving_photos)) as unknown[];
          if (list.some((id) => imageRef(id) !== id)) row.serving_photos = JSON.stringify(list.map(imageRef).filter(Boolean));
        } catch {
          row.serving_photos = null;
        }
      }
      if (t === "recipes" && row.steps != null) {
        try {
          const steps = JSON.parse(String(row.steps)) as Row[];
          if (steps.some((st) => st && typeof st === "object" && st.imageId != null && imageRef(st.imageId) !== st.imageId)) {
            row.steps = JSON.stringify(
              steps.map((st) => {
                if (!st || typeof st !== "object" || st.imageId == null) return st;
                const o = { ...st };
                const img = imageRef(st.imageId);
                if (img) o.imageId = img;
                else delete o.imageId;
                return o;
              }),
            );
          }
        } catch {
          row.steps = "[]";
        }
      }
      if (t === "staff" && row.id !== r.id) {
        if (!same) row.user_id = null;
        let lost = false;
        for (const col of SEALED_STAFF_COLUMNS) {
          if (row[col] == null) continue;
          try {
            row[col] = sealer!.seal(sealer!.open(String(r[col]), `staff.${col}:${r.id}`), `staff.${col}:${row.id}`);
          } catch {
            row[col] = null;
            lost = true;
          }
        }
        if (lost) sealedLost++;
      }
      out.push(row);
    }
    tables[t] = out;
  }
  return { tables, sealedLost, pictureOf, ids, lost };
}
const LOGO_SETTING = "menus.logo";
/** The limits of `@foodcost/tasks` for a task's pictures (5 MB each, ten pictures and videos per task). */
const TASK_PICTURE_MAX = 5 * 1024 * 1024;
const TASK_MEDIA_MAX = 10;

const IGNORE = new Set(["created_at", "updated_at", "company_id"]);
function stable(v: unknown): string {
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, (x as Row)[k]]),
        )
      : x,
  );
}
const clean = (r: Row, drop: string[] = []) => Object.fromEntries(Object.entries(r).filter(([k]) => !IGNORE.has(k) && !drop.includes(k)));

function unitsOf(t: Tables): Map<string, Unit> {
  const out = new Map<string, Unit>();
  const names = new Map(t.ingredients.map((r) => [String(r.id), String(r.name)]));
  const sites = new Map(t.sites.map((r) => [String(r.id), String(r.name)]));
  for (const spec of KINDS) {
    const byParent = spec.children.map((c) => {
      const m = new Map<string, Row[]>();
      for (const r of t[c.table]) {
        const k = String(r[c.fk]);
        m.set(k, [...(m.get(k) ?? []), r]);
      }
      return m;
    });
    for (const r of t[spec.table]) {
      const key = String(r.id);
      const name =
        spec.kind === "stock"
          ? `${names.get(String(r.ingredient_id)) ?? "Ingredient"} (${sites.get(String(r.site_id)) ?? "site"})`
          : spec.kind === "staff"
            ? String(r.display_name)
            : String(r.name ?? key);
      out.set(`${spec.kind}:${key}`, {
        id: `${spec.kind}:${key}`,
        kind: spec.kind,
        key,
        name,
        row: r,
        children: byParent.map((m) => m.get(key) ?? []),
      });
    }
  }
  for (const r of t.company_settings) {
    const key = String(r.key);
    out.set(`setting:${key}`, { id: `setting:${key}`, kind: "setting", key, name: SETTING_NAMES[key] ?? key, row: r, children: [] });
  }
  return out;
}
const SETTING_NAMES: Record<string, string> = {
  "prices.alertPercent": "Price alert threshold",
  "menu.defaults": "Menu defaults (target, VAT)",
  "dimona.mode": "Who files Dimona",
  "apps.kitchen": "Food costing app on or off",
  "apps.inventory": "Inventory app on or off",
  "apps.shifts": "Shift planning app on or off",
  "apps.tasks": "Tasks add-on on or off",
  "apps.dimona": "Dimona list shown or hidden",
  "apps.stock": "Stock on or off",
  "apps.screens": "Store screens on or off",
  "apps.till": "Till on or off",
  [LOGO_SETTING]: "Logo on menus",
};

function valueOf(u: Unit): string {
  const spec = KINDS.find((k) => k.kind === u.kind);
  const children = (spec?.children ?? []).map((c, i) => (u.children[i] ?? []).map((r) => stable(clean(r, ["id", c.fk]))).sort());
  return stable({ row: clean(u.row, ["id"]), children });
}

const short = (v: unknown) => {
  const s = v == null ? "(none)" : typeof v === "string" ? v : JSON.stringify(v);
  return s.length > 24 ? s.slice(0, 22) + "…" : s;
};
function diffText(cur: Unit, bak: Unit): string {
  if (cur.kind === "setting") return `${short(cur.row.value)} → ${short(bak.row.value)}`;
  const a = clean(cur.row, ["id"]);
  const b = clean(bak.row, ["id"]);
  const parts: string[] = [];
  for (const k of [...new Set([...Object.keys(a), ...Object.keys(b)])]) {
    if (stable(a[k]) === stable(b[k])) continue;
    const label = k.replace(/_(cents|sealed|id|key)$/, "").replace(/_/g, " ");
    if (/_(id|sealed)$/.test(k) || k === "steps" || k === "photos" || k === "nutrition") parts.push(`${label} changed`);
    else if (k.endsWith("_cents"))
      parts.push(
        `${label}: ${a[k] == null ? "(none)" : (Number(a[k]) / 100).toFixed(2)} → ${b[k] == null ? "(none)" : (Number(b[k]) / 100).toFixed(2)}`,
      );
    else parts.push(`${label}: ${short(a[k])} → ${short(b[k])}`);
  }
  const spec = KINDS.find((k) => k.kind === cur.kind)!;
  spec.children.forEach((c, i) => {
    const x = (cur.children[i] ?? []).map((r) => stable(clean(r, ["id", c.fk]))).sort();
    const y = (bak.children[i] ?? []).map((r) => stable(clean(r, ["id", c.fk]))).sort();
    if (stable(x) !== stable(y)) parts.push(`${c.label} differ`);
  });
  return parts.slice(0, 4).join("; ") + (parts.length > 4 ? `; +${parts.length - 4} more` : "");
}

export interface Conflict {
  id: string;
  kind: UnitKind;
  name: string;
  diff: string;
}
export interface Analysis {
  /** `parts`: what a backup of parts holds; null for a backup of everything. */
  info: { createdAt: number; company: string; sameBusiness: boolean; parts: Part[] | null };
  identical: number;
  conflicts: Conflict[];
  onlyBackup: Partial<Record<UnitKind, number>>;
  onlyHere: Partial<Record<UnitKind, number>>;
  newPictures: number;
  notes: string[];
  labels: Record<UnitKind, string>;
}

/**
 * The database refuses a unit it does not know (migration 0052). A backup made before that rule, or changed by hand,
 * may hold one: say which row, instead of a database error half-way through.
 */
function refuseUnknownUnits(b: Bundle) {
  for (const col of ALL_UNIT_COLUMNS) {
    const allowed = unitsAllowed(col);
    for (const row of b.tables[col.table as BackupTable] ?? []) {
      const unit = row[col.column];
      if (unit == null || allowed.includes(String(unit))) continue;
      const name = typeof row.name === "string" && row.name ? ` (${row.name})` : "";
      throw new InputError(
        `This backup has a unit the app does not know: "${String(unit).slice(0, 40)}" in ${col.table.replaceAll("_", " ")}${name}. Nothing was changed.`,
        undefined,
        {
          key: 'This backup has a unit the app does not know: "{{v1}}" in {{v2}}{{name}}. Nothing was changed.',
          values: { v1: String(unit).slice(0, 40), v2: col.table.replaceAll("_", " "), name },
        },
      );
    }
  }
}

async function plan(scope: CompanyScope, b: Bundle, sealer: Sealer | null) {
  refuseUnknownUnits(b);
  const same = b.meta.company.id === scope.companyId;
  const cur = await readCurrent(scope);
  const { tables: bak, sealedLost, pictureOf, ids, lost } = mapBackup(b, cur, same, sealer);
  // Of the devices here, the items are the screens: those still listed, and a removed one the backup would bring back.
  const inFile = new Set(bak.devices.map((r) => String(r.id)));
  const screens = cur.devices.filter((r) => isScreenRow(r) && (r.revoked_at == null || inFile.has(String(r.id))));
  // A file made before a table was in backups says nothing about it: what is here is not "missing from the backup".
  const silent = new Set<string>(KINDS.filter((k) => b.absent?.includes(k.table)).map((k) => k.kind as string));
  // The same holds for a backup of parts: it says nothing about the other parts, their settings included.
  const outside = (u: Unit) =>
    silent.has(u.kind) ||
    (u.kind === "setting" && ((u.key === LOGO_SETTING && silent.has("screenMenu")) || !settingInParts(b.meta.parts, u.key)));
  const curUnits = unitsOf({ ...cur, devices: screens });
  for (const [id, u] of curUnits) if (outside(u)) curUnits.delete(id);
  // What the rows of those other tables use here. "Replace everything" leaves such an item alone: a restore never
  // takes something away from under a part the backup does not cover.
  const usedOutside = new Map<BackupTable, Set<string>>();
  for (const t of b.absent ?? [])
    for (const [col, target] of Object.entries(FKS[t] ?? {}))
      for (const r of cur[t]) {
        if (r[col] == null) continue;
        if (!usedOutside.has(target)) usedOutside.set(target, new Set());
        usedOutside.get(target)!.add(String(r[col]));
      }
  // Removing a supplier takes its papers with it and an undo would not bring them back: a supplier that holds papers stays.
  for (const r of cur.supplier_papers) {
    if (!usedOutside.has("vendors")) usedOutside.set("vendors", new Set());
    usedOutside.get("vendors")!.add(String(r.vendor_id));
  }
  // Removing a recipe takes its production plans (and their shares) with it, outside the change history: "replace everything"
  // never removes planned production, so a recipe that has a plan here stays.
  for (const r of cur.production_plans) {
    if (!usedOutside.has("recipes")) usedOutside.set("recipes", new Set());
    usedOutside.get("recipes")!.add(String(r.recipe_id));
  }
  return { same, cur, bak, sealedLost, pictureOf, ids, lost, curUnits, bakUnits: unitsOf(bak), usedOutside };
}

export async function analyseBackup(
  scope: CompanyScope,
  b: Bundle,
  sealer: Sealer | null,
  here: { pricesIncludeTax: boolean },
): Promise<Analysis> {
  const p = await plan(scope, b, sealer);
  const conflicts: Conflict[] = [];
  const onlyBackup: Partial<Record<UnitKind, number>> = {};
  const onlyHere: Partial<Record<UnitKind, number>> = {};
  let identical = 0;
  for (const [id, u] of p.bakUnits) {
    const c = p.curUnits.get(id);
    if (!c) {
      onlyBackup[u.kind] = (onlyBackup[u.kind] ?? 0) + 1;
      continue;
    }
    if (valueOf(c) === valueOf(u)) {
      identical++;
      continue;
    }
    conflicts.push({ id, kind: u.kind, name: u.name, diff: diffText(c, u) });
  }
  for (const [id, c] of p.curUnits) if (!p.bakUnits.has(id)) onlyHere[c.kind] = (onlyHere[c.kind] ?? 0) + 1;
  const order = KINDS.map((k) => k.kind as UnitKind).concat("setting");
  conflicts.sort((x, y) => order.indexOf(x.kind) - order.indexOf(y.kind) || x.name.localeCompare(y.name));
  const havePictures = new Set(p.cur.images.map((r) => String(r.id)));
  const notes: string[] = [];
  if (!p.same)
    notes.push(
      `This backup comes from another business (${b.meta.company.name || "unnamed"}). Items are matched by name; its till and stock events and Dimona declarations stay out.`,
    );
  if (b.meta.company.pricesIncludeTax !== here.pricesIncludeTax) {
    notes.push(
      b.meta.company.pricesIncludeTax
        ? "Menu prices in this backup include VAT, but this business enters them without VAT. Change that in the business settings before restoring, or the menu prices will be read wrongly."
        : "Menu prices in this backup are without VAT, but this business enters them with VAT. Change that in the business settings before restoring, or the menu prices will be read wrongly.",
    );
  }
  notes.push(...p.lost);
  if (p.bak.devices.some((r) => !p.cur.devices.some((d) => d.id === r.id && d.revoked_at == null)))
    notes.push("A screen that comes back is listed as not paired: pair a screen onto it with a code, in the back office under Screens.");
  if (p.sealedLost)
    notes.push(
      `${p.sealedLost} staff ${p.sealedLost === 1 ? "record has" : "records have"} a national number, bank account or address that this server can't open (another seal key). Those details come back empty.`,
    );
  return {
    info: { createdAt: b.meta.createdAt, company: b.meta.company.name, sameBusiness: p.same, parts: b.meta.parts ?? null },
    identical,
    conflicts,
    onlyBackup,
    onlyHere,
    newPictures: p.bak.images.filter((r) => !havePictures.has(String(r.id))).length,
    notes,
    labels: KIND_LABELS,
  };
}

export interface RestoreOptions {
  mode?: "merge" | "replace";
  /** For items that differ: which version to keep when `choices` doesn't name it. */
  defaultChoice?: "current" | "backup";
  choices?: Record<string, "current" | "backup">;
}
export interface RestoreResult {
  mode: "merge" | "replace";
  added: Partial<Record<UnitKind, number>>;
  replaced: Partial<Record<UnitKind, number>>;
  removed: Partial<Record<UnitKind, number>>;
  kept: number;
  pictures: number;
  events: number;
  /** Earlier prices of ingredients that came back with the backup. */
  priceChanges: number;
  /** Rows of the roster (shifts, needs, templates, availability, time off) that were gone and are back. */
  shifts: number;
  /** Purchase orders that were gone and are back. */
  orders: number;
  /** Planned production that was gone and is back. */
  plans: number;
  /** Quotes that were gone and are back (with their lines, sent versions and answers). */
  quotes?: number;
  /** Price requests to suppliers that were gone and are back (with their lines and suppliers). */
  requests?: number;
  /** Meals and planned dishes of the meal plan that were gone and are back. */
  meals?: number;
  /** Kept papers of suppliers that were gone and are back. */
  papers?: number;
  /** Posted and draft entries of the books that came back (the books were empty here). */
  books?: number;
  /** Rental bookings that were gone and are back, with their lines, checks, damage and photos. */
  rentals?: number;
  /** Guests of the loyalty cards that had no row here and came back with their log and balance. */
  guests?: number;
  skipped: string[];
  batchId: string;
}

/** Restores inside the caller's company transaction; all or nothing. */
export async function applyBackup(
  scope: CompanyScope,
  ctx: ChangeContext,
  b: Bundle,
  opts: RestoreOptions,
  sealer: Sealer | null,
): Promise<RestoreResult> {
  const mode = opts.mode === "replace" ? "replace" : "merge";
  const def = opts.defaultChoice === "backup" ? "backup" : "current";
  const choices = opts.choices && typeof opts.choices === "object" ? opts.choices : {};
  const p = await plan(scope, b, sealer);
  const q = scope as unknown as Loose;
  const result: RestoreResult = {
    mode,
    added: {},
    replaced: {},
    removed: {},
    kept: 0,
    pictures: 0,
    events: 0,
    priceChanges: 0,
    shifts: 0,
    orders: 0,
    plans: 0,
    papers: 0,
    books: 0,
    skipped: [...p.lost],
    batchId: ctx.batchId,
  };
  const bump = (m: Partial<Record<UnitKind, number>>, k: UnitKind) => {
    m[k] = (m[k] ?? 0) + 1;
  };
  const label = (u: Unit) => `Restore: ${u.name}`.slice(0, 200);

  // What changes.
  const write: Unit[] = [];
  for (const [id, u] of p.bakUnits) {
    const c = p.curUnits.get(id);
    if (c && valueOf(c) === valueOf(u)) continue;
    if (c && mode === "merge" && (choices[id] ?? def) !== "backup") {
      result.kept++;
      continue;
    }
    write.push(u);
  }
  const stays: Partial<Record<UnitKind, number>> = {};
  const remove: Unit[] =
    mode === "replace"
      ? [...p.curUnits.values()].filter((c) => {
          if (p.bakUnits.has(c.id)) return false;
          if (c.kind === "setting") return true;
          const spec = KINDS.find((k) => k.kind === c.kind)!;
          if (!spec.removable) return false;
          if (!p.usedOutside.get(spec.table)?.has(c.key)) return true;
          bump(stays, c.kind);
          return false;
        })
      : [];
  for (const [kind, count] of Object.entries(stays))
    result.skipped.push(
      `${count} of the ${KIND_LABELS[kind as UnitKind].toLowerCase()} that the backup does not have ${count === 1 ? "was" : "were"} kept: something this backup does not cover still uses ${count === 1 ? "it" : "them"}.`,
    );

  // Live view of what exists, kept up to date as rows are written.
  const present = new Map<BackupTable, Set<string>>(BACKUP_TABLES.map((t) => [t, new Set(p.cur[t].map((r) => String(r.id)))]));
  const owners = new Map<BackupTable, Map<string, string>>();
  const naturalOf = (t: BackupTable, r: Row) =>
    t === "barcodes" ? low(r.code) : KIND_OF_TABLE.get(t)?.unique ? KIND_OF_TABLE.get(t)!.natural!(r) : null;
  for (const t of [...KINDS.filter((k) => k.unique).map((k) => k.table), "barcodes" as BackupTable]) {
    owners.set(t, new Map(p.cur[t].map((r) => [naturalOf(t, r)!, String(r.id)])));
  }
  const forget = (t: BackupTable, id: string) => {
    present.get(t)!.delete(id);
    const o = owners.get(t);
    if (o) for (const [k, v] of o) if (v === id) o.delete(k);
  };
  const claim = (t: BackupTable, r: Row) => {
    present.get(t)!.add(String(r.id));
    const o = owners.get(t);
    if (!o) return;
    for (const [k, v] of o) if (v === r.id) o.delete(k);
    o.set(naturalOf(t, r)!, String(r.id));
  };
  const blocked = (t: BackupTable, r: Row) => {
    const k = naturalOf(t, r);
    const o = k ? owners.get(t)?.get(k) : undefined;
    return !!o && o !== r.id;
  };
  /** Checks references; clears optional ones that point nowhere. False when the row can't be written. */
  const refsOk = (t: BackupTable, r: Row, skip: string[] = []) => {
    for (const [col, target] of Object.entries(FKS[t] ?? {})) {
      if (skip.includes(col) || r[col] == null || present.get(target)!.has(String(r[col]))) continue;
      if ((REQUIRED[t] ?? []).includes(col)) return false;
      r[col] = null;
    }
    const one = ONE_OF[t];
    return !one || one.some((c) => r[c] != null);
  };
  const del = async (t: BackupTable, id: string, what: string) => {
    if (DIRECT.has(t)) await q.deleteFrom(t).where("id", "=", id).execute();
    else await deleteRow(scope, ctx, t as HistoryTable, id, what);
    forget(t, id);
  };
  const put = async (t: BackupTable, r: Row, what: string) => {
    const { id, ...patch } = r;
    if (present.get(t)!.has(String(id))) {
      if (DIRECT.has(t)) await q.updateTable(t).set(patch).where("id", "=", id).execute();
      else await updateRow(scope, ctx, t as HistoryTable, String(id), patch as never, what);
    } else if (DIRECT.has(t)) {
      await q.insertInto(t, r).execute();
    } else {
      await createRow(scope, ctx, t as HistoryTable, r as never, what);
    }
    claim(t, r);
  };

  // A. Children of items that will be rewritten or removed.
  const rewritten = new Set(write.map((u) => u.id));
  for (const spec of [...KINDS].reverse()) {
    if (!spec.recreate) continue;
    for (const u of [...p.curUnits.values()].filter(
      (c) => c.kind === spec.kind && (rewritten.has(c.id) || remove.some((r) => r.id === c.id)),
    )) {
      for (let i = spec.children.length - 1; i >= 0; i--)
        for (const ch of u.children[i] ?? []) await del(spec.children[i]!.table, String(ch.id), label(u));
    }
  }
  // B. Items only here, in replace mode, last-written kind first.
  for (const spec of [...KINDS].reverse()) {
    for (const u of remove.filter((r) => r.kind === spec.kind)) {
      await del(spec.table, u.key, label(u));
      bump(result.removed, u.kind);
    }
  }
  for (const u of remove.filter((r) => r.kind === "setting")) {
    await q.deleteFrom("company_settings").where("key", "=", u.key).execute();
    bump(result.removed, "setting");
  }

  // B2. Prices over time. Written before the ingredients so the order of the history stays the order of the prices; a row
  // already here (same ingredient, time, kind and wording) is skipped, so a second restore adds nothing.
  const historyKey = (entityId: unknown, at: unknown, op: unknown, label: unknown, after: unknown) =>
    `${entityId}|${Number(at)}|${op}|${label}|${after}`;
  const haveHistory = new Set(
    (
      await scope.selectFrom("changes").select(["entity_id", "at", "op", "label", "after"]).where("entity", "=", "ingredients").execute()
    ).map((r) => historyKey(r.entity_id, r.at, r.op, r.label, r.after)),
  );
  const takenIds = new Set((await scope.selectFrom("changes").select("id").where("entity", "=", "ingredients").execute()).map((r) => r.id));
  const ingredientIds = p.ids.get("ingredients")!;
  const historyBatch = crypto.randomUUID();
  for (const r of b.priceHistory ?? []) {
    const entityId = ingredientIds.get(String(r.entity_id));
    if (!entityId || !(present.get("ingredients")!.has(entityId) || p.bak.ingredients.some((x) => x.id === entityId))) continue;
    // The row inside the history names the ingredient too.
    const inner = (v: unknown) => {
      if (typeof v !== "string") return null;
      try {
        return JSON.stringify({ ...(JSON.parse(v) as Row), id: entityId });
      } catch {
        return null;
      }
    };
    const key = historyKey(entityId, r.at, r.op, r.label, inner(r.after));
    if (haveHistory.has(key)) continue;
    haveHistory.add(key);
    const id = p.same && !takenIds.has(String(r.id)) ? String(r.id) : crypto.randomUUID();
    takenIds.add(id);
    await q
      .insertInto("changes", {
        id,
        batch_id: historyBatch,
        user_id: p.same ? (r.user_id ?? null) : null,
        source: r.source === "import" || r.source === "device" ? r.source : "app",
        entity: "ingredients",
        entity_id: entityId,
        op: r.op === "create" || r.op === "delete" ? r.op : "update",
        label: String(r.label ?? "").slice(0, 200),
        before: inner(r.before),
        after: inner(r.after),
        reverts: p.same ? (r.reverts ?? null) : null,
        at: Number(r.at) || 0,
      })
      .execute();
    result.priceChanges++;
  }

  // C1. Pictures the backup has and this business doesn't.
  for (const r of p.bak.images) {
    if (present.get("images")!.has(String(r.id))) continue;
    const data = b.pictures.get(p.pictureOf.get(String(r.id)) ?? "");
    // The type comes from the bytes, never from the file: a picture is served with it.
    const mime = data ? sniffImage(data) : null;
    if (!data || !mime || data.length > IMAGE_MAX_BYTES) continue;
    await q.insertInto("images", { ...r, mime, size: data.length, data }).execute();
    present.get("images")!.add(String(r.id));
    result.pictures++;
  }

  // C2. The items themselves, in reference order; a group's default comes after the ingredients.
  const written: Unit[] = [];
  for (const spec of KINDS) {
    for (const u of write.filter((w) => w.kind === spec.kind)) {
      const row = { ...u.row };
      const existed = p.curUnits.has(u.id);
      if (!refsOk(spec.table, row, ["default_ingredient_id"]) || blocked(spec.table, row)) {
        result.skipped.push(
          `${KIND_LABELS[u.kind].replace(/s$/, "")} “${u.name}” was left as it is: ${blocked(spec.table, row) ? "something else here already has that name" : "what it belongs to wasn't restored"}.`,
        );
        continue;
      }
      if (spec.kind === "group") {
        if (existed) delete row.default_ingredient_id;
        else row.default_ingredient_id = null;
      }
      await put(spec.table, row, label(u));
      bump(existed ? result.replaced : result.added, u.kind);
      written.push(u);
    }
  }
  for (const u of write.filter((w) => w.kind === "setting")) {
    const now = Date.now();
    await q
      .insertInto("company_settings", { key: u.key, value: u.row.value, updated_at: now })
      .onConflict((oc) => oc.columns(["company_id", "key"]).doUpdateSet({ value: u.row.value, updated_at: now }))
      .execute();
    bump(p.curUnits.has(u.id) ? result.replaced : result.added, "setting");
  }

  // C3. Their parts: lines, prices, barcodes, levels, contracts.
  const curContracts = new Map(p.cur.employment_contracts.map((r) => [String(r.id), r]));
  const declared = new Set(p.cur.dimona_declarations.map((r) => String(r.contract_id)));
  for (const u of written) {
    const spec = KINDS.find((k) => k.kind === u.kind)!;
    let left = 0;
    for (const [i, c] of spec.children.entries()) {
      const keep = new Set<string>();
      for (const child of u.children[i] ?? []) {
        const row = { ...child };
        if (!spec.recreate && curContracts.has(String(row.id)) && String(curContracts.get(String(row.id))!.staff_id) !== u.key)
          row.id = crypto.randomUUID();
        if (spec.recreate && present.get(c.table)!.has(String(row.id))) row.id = crypto.randomUUID();
        if (!refsOk(c.table, row) || blocked(c.table, row)) {
          left++;
          continue;
        }
        await put(c.table, row, label(u));
        keep.add(String(row.id));
      }
      if (!spec.recreate) {
        for (const old of (p.curUnits.get(u.id)?.children[i] ?? []).filter((r) => !keep.has(String(r.id)))) {
          if (declared.has(String(old.id))) {
            result.skipped.push(`A contract of ${u.name} was kept: Dimona declarations refer to it.`);
            continue;
          }
          await del(c.table, String(old.id), label(u));
        }
      }
    }
    if (left)
      result.skipped.push(
        `${left} ${left === 1 ? "part" : "parts"} of “${u.name}” were left out: what ${left === 1 ? "it uses" : "they use"} wasn't restored or is already used elsewhere.`,
      );
  }

  // C4. Group defaults, now that the ingredients exist.
  for (const u of written.filter((w) => w.kind === "group")) {
    const want =
      u.row.default_ingredient_id != null && present.get("ingredients")!.has(String(u.row.default_ingredient_id))
        ? String(u.row.default_ingredient_id)
        : null;
    await updateRow(scope, ctx, "ingredient_groups", u.key, { default_ingredient_id: want }, label(u));
  }

  // D. Invoice wording the backup remembers, and (same business only) events and Dimona declarations.
  const known = new Set(p.cur.invoice_matches.map((r) => `${r.vendor_key}|${r.description_key}`));
  for (const r of p.bak.invoice_matches) {
    const k = `${r.vendor_key}|${r.description_key}`;
    if (known.has(k) || !present.get("ingredients")!.has(String(r.ingredient_id))) continue;
    await q
      .insertInto("invoice_matches", { ...r, id: present.get("invoice_matches")!.has(String(r.id)) ? crypto.randomUUID() : r.id })
      .execute();
    known.add(k);
  }
  for (const r of p.bak.dimona_declarations) {
    if (present.get("dimona_declarations")!.has(String(r.id)) || !present.get("employment_contracts")!.has(String(r.contract_id))) continue;
    await q.insertInto("dimona_declarations", r).execute();
  }
  // Orders are records of what was bought there: put back the ones that are gone, with their lines.
  const ordersBack = new Set<string>();
  for (const r of p.bak.purchase_orders) {
    if (present.get("purchase_orders")!.has(String(r.id)) || !present.get("sites")!.has(String(r.site_id))) continue;
    await q
      .insertInto("purchase_orders", {
        ...r,
        vendor_id: r.vendor_id != null && present.get("vendors")!.has(String(r.vendor_id)) ? r.vendor_id : null,
      })
      .execute();
    ordersBack.add(String(r.id));
    result.orders++;
  }
  for (const r of p.bak.purchase_order_lines) {
    if (!ordersBack.has(String(r.order_id)) || !present.get("ingredients")!.has(String(r.ingredient_id))) continue;
    await q.insertInto("purchase_order_lines", r).execute();
  }
  // The roster is a record of this business too: shifts that are gone come back as they were, told or not.
  // One whose person or position is gone comes back open or without a position.
  const seriesHere = present.get("shift_series")!;
  const has = (t: BackupTable, id: unknown) => (id != null && present.get(t)!.has(String(id)) ? id : null);
  for (const r of p.bak.shifts) {
    if (present.get("shifts")!.has(String(r.id)) || !present.get("sites")!.has(String(r.site_id))) continue;
    if (r.series_id != null && !seriesHere.has(String(r.series_id))) {
      const series = p.bak.shift_series.find((x) => String(x.id) === String(r.series_id));
      if (series) {
        await q.insertInto("shift_series", series).execute();
        seriesHere.add(String(series.id));
      }
    }
    await q
      .insertInto("shifts", {
        ...r,
        position_id: has("positions", r.position_id),
        staff_id: has("staff", r.staff_id),
        series_id: has("shift_series", r.series_id),
      })
      .execute();
    present.get("shifts")!.add(String(r.id));
    result.shifts++;
  }
  // What goes with the roster comes back the same way, where what it is about still exists.
  const needKey = (r: Row) => `${r.site_id}|${r.position_id}|${r.weekday}`;
  const needsHere = new Set(p.cur.staffing_needs.map(needKey));
  for (const r of p.bak.staffing_needs) {
    if (present.get("staffing_needs")!.has(String(r.id)) || needsHere.has(needKey(r))) continue;
    if (!has("sites", r.site_id) || !has("positions", r.position_id)) continue;
    await q.insertInto("staffing_needs", r).execute();
    result.shifts++;
  }
  // Tasks come back before what hangs on them: a task, then its steps, then where it was given out.
  for (const r of p.bak.tasks) {
    if (present.get("tasks")!.has(String(r.id))) continue;
    await q.insertInto("tasks", r).execute();
    present.get("tasks")!.add(String(r.id));
    result.shifts++;
  }
  for (const [t, col, target] of [
    ["roster_templates", "site_id", "sites"],
    ["availability", "staff_id", "staff"],
    ["time_off", "staff_id", "staff"],
    ["staff_documents", "staff_id", "staff"],
    ["student_years", "staff_id", "staff"],
    ["shift_absences", "staff_id", "staff"],
    ["timesheets", "staff_id", "staff"],
    ["task_steps", "task_id", "tasks"],
    ["task_assignments", "task_id", "tasks"],
  ] as const) {
    for (const r of p.bak[t]) {
      if (present.get(t)!.has(String(r.id)) || !has(target, r[col])) continue;
      // Given out for a site, a shift or a person that is gone: it comes back for the day, open.
      // A mark on a shift that is gone from the roster stays: it keeps its day and start.
      if (t === "shift_absences") {
        if (!has("sites", r.site_id)) continue;
        await q.insertInto(t, { ...r, shift_id: has("shifts", r.shift_id) }).execute();
        continue;
      }
      if (t === "task_assignments") {
        if (!has("sites", r.site_id)) continue;
        await q.insertInto(t, { ...r, shift_id: has("shifts", r.shift_id), staff_id: has("staff", r.staff_id) }).execute();
        present.get(t)!.add(String(r.id));
        continue;
      }
      await q.insertInto(t, r).execute();
      result.shifts++;
    }
  }
  // The pictures of tasks: the ones that are gone, for tasks that are here, with the type read from the bytes again.
  const mediaOfTask = new Map<string, number>();
  for (const r of p.cur.task_media) mediaOfTask.set(String(r.task_id), (mediaOfTask.get(String(r.task_id)) ?? 0) + 1);
  for (const r of p.bak.task_media) {
    const data = b.media.get(String(r.id));
    const mime = data ? (sniffImage(data) ?? (data.subarray(0, 4).toString("latin1") === "GIF8" ? "image/gif" : null)) : null;
    const held = mediaOfTask.get(String(r.task_id)) ?? 0;
    if (present.get("task_media")!.has(String(r.id)) || !has("tasks", r.task_id)) continue;
    if (!data || !mime || data.length > TASK_PICTURE_MAX || held >= TASK_MEDIA_MAX) continue;
    await q
      .insertInto("task_media", { ...r, name: String(r.name ?? "").slice(0, 120) || "picture", mime, size: data.length, data })
      .execute();
    mediaOfTask.set(String(r.task_id), held + 1);
    result.pictures++;
  }
  // Kept papers of suppliers: the ones that are gone, for suppliers that are here, with the type read from the bytes again.
  const papersOf = new Map<string, number>();
  for (const r of p.cur.supplier_papers) papersOf.set(String(r.vendor_id), (papersOf.get(String(r.vendor_id)) ?? 0) + 1);
  for (const r of p.bak.supplier_papers) {
    if (present.get("supplier_papers")!.has(String(r.id)) || !has("vendors", r.vendor_id)) continue;
    const data = b.papers.get(String(r.id));
    const sniffed = data ? sniffInvoice(data) : null;
    const held = papersOf.get(String(r.vendor_id)) ?? 0;
    if (!data || !sniffed || data.length > PAPER_MAX_BYTES || held >= PAPERS_PER_SUPPLIER) continue;
    await q
      .insertInto("supplier_papers", {
        ...r,
        kind: PAPER_KINDS.find((k) => k === r.kind) ?? "other",
        filename: cleanFilename(r.filename || "paper"),
        mime: sniffed.mime,
        size: data.length,
        data,
      })
      .execute();
    papersOf.set(String(r.vendor_id), held + 1);
    result.papers = (result.papers ?? 0) + 1;
  }
  // Planned production is a record of this business too: a plan that is gone comes back as it was, open or closed, and moves no
  // stock. One given to a person or made into tasks that are gone comes back given to nobody.
  for (const r of p.bak.production_plans) {
    if (present.get("production_plans")!.has(String(r.id)) || !has("recipes", r.recipe_id) || !has("sites", r.site_id)) continue;
    await q
      .insertInto("production_plans", {
        ...r,
        staff_id: has("staff", r.staff_id),
        assignment_id: has("task_assignments", r.assignment_id),
        task_parts: inJson(r.task_parts, (v) =>
          Array.isArray(v)
            ? v.map((part: unknown) =>
                isObject(part)
                  ? { ...part, staffId: has("staff", part.staffId), assignmentId: has("task_assignments", part.assignmentId) }
                  : part,
              )
            : v,
        ),
      })
      .execute();
    present.get("production_plans")!.add(String(r.id));
    result.plans++;
  }
  for (const r of p.bak.production_plan_shares) {
    if (present.get("production_plan_shares")!.has(String(r.id)) || !has("production_plans", r.plan_id) || !has("sites", r.site_id))
      continue;
    await q.insertInto("production_plan_shares", r).execute();
  }
  // Quotes are a record of this business too: one that is gone comes back whole, with the versions that were sent (written once,
  // never changed) and the answers. A line of a dish that is gone keeps its name and price and names no dish. Plain statements,
  // not in the change history; a quote that is here is never touched.
  for (const r of p.bak.quote_contacts) {
    if (present.get("quote_contacts")!.has(String(r.id))) continue;
    await q.insertInto("quote_contacts", r).execute();
    present.get("quote_contacts")!.add(String(r.id));
  }
  const quotesBack = new Set<string>();
  for (const r of p.bak.quotes) {
    if (present.get("quotes")!.has(String(r.id)) || !has("sites", r.site_id) || !has("quote_contacts", r.contact_id)) continue;
    await q.insertInto("quotes", r).execute();
    present.get("quotes")!.add(String(r.id));
    quotesBack.add(String(r.id));
    result.quotes = (result.quotes ?? 0) + 1;
  }
  for (const r of p.bak.quote_lines) {
    if (!quotesBack.has(String(r.quote_id)) || present.get("quote_lines")!.has(String(r.id))) continue;
    await q.insertInto("quote_lines", { ...r, menu_item_id: has("menu_items", r.menu_item_id) }).execute();
  }
  for (const r of p.bak.quote_versions) {
    if (!quotesBack.has(String(r.quote_id)) || present.get("quote_versions")!.has(String(r.id))) continue;
    await q.insertInto("quote_versions", r).execute();
    present.get("quote_versions")!.add(String(r.id));
  }
  for (const r of p.bak.quote_answers) {
    if (!quotesBack.has(String(r.quote_id)) || !has("quote_versions", r.version_id) || present.get("quote_answers")!.has(String(r.id)))
      continue;
    await q.insertInto("quote_answers", r).execute();
  }
  // Price requests: only into their own business, only what is gone. A line whose ingredient is gone keeps its words; a supplier that is gone is left out.
  const requestsBack = new Set<string>();
  for (const r of p.bak.price_requests) {
    if (present.get("price_requests")!.has(String(r.id)) || !has("sites", r.site_id)) continue;
    await q.insertInto("price_requests", r).execute();
    present.get("price_requests")!.add(String(r.id));
    requestsBack.add(String(r.id));
    result.requests = (result.requests ?? 0) + 1;
  }
  for (const r of p.bak.price_request_lines) {
    if (!requestsBack.has(String(r.request_id)) || present.get("price_request_lines")!.has(String(r.id))) continue;
    await q.insertInto("price_request_lines", { ...r, ingredient_id: has("ingredients", r.ingredient_id) }).execute();
    present.get("price_request_lines")!.add(String(r.id));
  }
  for (const r of p.bak.price_request_suppliers) {
    if (
      !requestsBack.has(String(r.request_id)) ||
      !has("vendors", r.vendor_id) ||
      present.get("price_request_suppliers")!.has(String(r.id))
    )
      continue;
    await q.insertInto("price_request_suppliers", r).execute();
  }
  for (const r of p.bak.price_request_answers) {
    if (
      !requestsBack.has(String(r.request_id)) ||
      !has("vendors", r.vendor_id) ||
      !has("price_request_lines", r.line_id) ||
      present.get("price_request_answers")!.has(String(r.id))
    )
      continue;
    await q.insertInto("price_request_answers", r).execute();
  }
  // The meal plan: only into its own business, only what is gone. A dish whose recipe is gone keeps its servings and names no recipe; one with no note
  // and no recipe is not worth keeping. Plain statements, not in the change history.
  const mealNames = new Set(p.cur.meal_slots.map((r) => String(r.name_key)));
  for (const r of p.bak.meal_slots) {
    // A meal that is gone but whose name a new meal took here stays gone (names are unique); its dishes then have no meal and are left out.
    if (present.get("meal_slots")!.has(String(r.id)) || mealNames.has(String(r.name_key))) continue;
    mealNames.add(String(r.name_key));
    await q.insertInto("meal_slots", r).execute();
    present.get("meal_slots")!.add(String(r.id));
    result.meals = (result.meals ?? 0) + 1;
  }
  for (const r of p.bak.meal_plan_entries) {
    if (present.get("meal_plan_entries")!.has(String(r.id)) || !has("sites", r.site_id) || !has("meal_slots", r.slot_id)) continue;
    const recipe = has("recipes", r.recipe_id);
    if (!recipe && !r.note) continue;
    await q.insertInto("meal_plan_entries", { ...r, recipe_id: recipe, plan_id: null }).execute();
    present.get("meal_plan_entries")!.add(String(r.id));
    result.meals = (result.meals ?? 0) + 1;
  }
  // The books: only into the business they came from and only while its books hold nothing but the starting chart. A posted
  // entry can never be written again, so there is no merging: either the books are empty here and come back whole, or they stay as
  // they are. Written with plain statements, not in the change history (Undo leaves them; the safety copy holds them).
  const bookTables = [
    "ledger_accounts",
    "ledger_journals",
    "ledger_years",
    "ledger_entries",
    "ledger_lines",
    "ledger_customers",
    "ledger_bills",
    "ledger_bill_payments",
    "ledger_sales",
    "ledger_sale_receipts",
    "ledger_bank_lines",
    "ledger_cash_counts",
    "ledger_vat_returns",
  ] as const;
  if (p.same && p.bak.ledger_entries.length + p.bak.ledger_accounts.length + p.bak.ledger_years.length > 0) {
    const busy = [
      "ledger_entries",
      "ledger_customers",
      "ledger_bills",
      "ledger_sales",
      "ledger_bank_lines",
      "ledger_cash_counts",
      "ledger_vat_returns",
    ] as const;
    if (busy.some((t) => p.cur[t].length > 0)) {
      result.skipped.push(
        "The books were not restored: this business already has entries or records in its books. The nightly copy of the server keeps an earlier state.",
      );
    } else {
      // Only the starting chart is here: it is replaced by the one in the backup.
      for (const t of ["ledger_accounts", "ledger_journals", "ledger_years"] as const) await q.deleteFrom(t).execute();
      const before = ["ledger_accounts", "ledger_journals", "ledger_years", "ledger_customers"] as const;
      for (const t of before) for (const r of p.bak[t]) await q.insertInto(t, r).execute();
      // Entries go in as drafts with their lines, and are posted last: the database refuses lines for a posted entry.
      const lines = new Map<string, Row[]>();
      for (const l of p.bak.ledger_lines) lines.set(String(l.entry_id), [...(lines.get(String(l.entry_id)) ?? []), l]);
      const entries = [...p.bak.ledger_entries].sort((a, b2) => Number(a.created_at ?? 0) - Number(b2.created_at ?? 0));
      for (const e of entries) {
        const posted = e.status === "posted";
        await q.insertInto("ledger_entries", { ...e, status: "draft", number: null, posted_by: null, posted_at: null }).execute();
        for (const l of lines.get(String(e.id)) ?? [])
          await q.insertInto("ledger_lines", { ...l, site_id: has("sites", l.site_id) }).execute();
        if (posted)
          await q
            .updateTable("ledger_entries")
            .set({ status: "posted", number: e.number, posted_by: e.posted_by, posted_at: e.posted_at })
            .where("id", "=", e.id)
            .execute();
        result.books = (result.books ?? 0) + 1;
      }
      // The records that name an entry come after the entries.
      for (const t of bookTables)
        if (!(before as readonly string[]).includes(t) && t !== "ledger_entries" && t !== "ledger_lines")
          for (const r of p.bak[t]) await q.insertInto(t, r).execute();
    }
  }
  // Guest loyalty: its own rules, in loyalty-restore.ts. A guest that has a row here is never touched, so an erased one stays erased.
  const loyalty = await restoreLoyalty(q, p.bak, p.cur, p.same, sealer, has as (t: "sites" | "menu_items", id: unknown) => unknown);
  if (loyalty.guests) result.guests = loyalty.guests;
  if (loyalty.unreadable)
    result.skipped.push(
      "Some guests came back without their name, email or birth date: this server's key cannot open what was kept. Their points are back.",
    );
  // Rental: its own rules, in rental-restore.ts. Only rows that are gone, only into this business, only where their parent is here.
  const rental = await restoreRental(q, b, p.bak, p.cur, p.same, sealer, has as (t: "sites" | "ledger_sales", id: unknown) => unknown);
  if (rental.bookings) result.rentals = rental.bookings;
  const rentalRows = rental.rows;
  if (rental.unreadable)
    result.skipped.push(
      "Some customers came back without their email, phone, address or note: this server's key cannot open what was kept.",
    );
  for (const r of p.bak.events) {
    if (present.get("events")!.has(String(r.id))) continue;
    await q
      .insertInto("events", { ...r, site_id: r.site_id != null && present.get("sites")!.has(String(r.site_id)) ? r.site_id : null })
      .execute();
    result.events++;
  }
  if (
    !write.length &&
    !remove.length &&
    !result.pictures &&
    !result.events &&
    !result.shifts &&
    !result.orders &&
    !result.plans &&
    !result.papers &&
    !result.quotes &&
    !result.requests &&
    !result.meals &&
    !result.books &&
    !result.guests &&
    !rentalRows &&
    !result.priceChanges &&
    !result.kept
  )
    throw new InputError("Everything in this backup is already here. Nothing was changed.");
  return result;
}
