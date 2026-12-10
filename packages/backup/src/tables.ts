import type { CompanyTable, Database } from "@foodcost/db";

/**
 * What a backup holds, table by table, in the order rows can be written
 * (a row's references come before it). Every column is listed on purpose:
 * a new column is a type error here until it is added, so backups never
 * silently drop data. The test checks that every company table is either
 * here or in NOT_BACKED_UP with a reason.
 */
type Columns<T extends CompanyTable> = Record<Exclude<keyof Database[T], "company_id" | "seq">, true>;
const c = <T extends CompanyTable>(cols: Columns<T>) => Object.keys(cols);

export const COLUMNS = {
  sites: c<"sites">({
    id: true, name: true, time_zone: true, establishment_number: true, has_registered_till: true, business_day_starts_minute: true, archived_at: true, created_at: true,
    fiscal_mode: true, commercial_name: true, receipt_address: true, receipt_language: true, till_cash: true,
  }),
  stations: c<"stations">({ id: true, site_id: true, name: true, sort_order: true, archived_at: true }),
  vendors: c<"vendors">({ id: true, name: true, contact: true, notes: true, archived_at: true, created_at: true }),
  ingredient_groups: c<"ingredient_groups">({ id: true, name: true, name_key: true, default_ingredient_id: true, created_at: true }),
  ingredients: c<"ingredients">({
    id: true, name: true, name_key: true, category: true, group_id: true, vendor_id: true, sku: true, pack_price_cents: true, pack_qty: true, pack_unit: true,
    allergens: true, may_contain: true, diet: true, nutrition: true, kind: true, archived_at: true, created_at: true, updated_at: true,
  }),
  barcodes: c<"barcodes">({ id: true, code: true, ingredient_id: true, label: true, internal: true, created_at: true }),
  images: c<"images">({ id: true, mime: true, size: true, data: true, created_by: true, created_at: true }),
  recipes: c<"recipes">({ id: true, name: true, servings: true, steps: true, photos: true, source: true, reference_nutrition: true, archived_at: true, created_at: true, updated_at: true }),
  recipe_lines: c<"recipe_lines">({ id: true, recipe_id: true, position: true, ingredient_id: true, group_id: true, sub_recipe_id: true, qty: true, unit: true, yield_percent: true, note: true }),
  departments: c<"departments">({ id: true, code: true, name: true, position: true, archived_at: true, created_at: true }),
  menu_items: c<"menu_items">({
    id: true, name: true, name_key: true, category: true, station_id: true, target_food_cost_percent: true, product_code: true, department_id: true,
    quantity_type: true, open_price: true, kind: true, archived_at: true, created_at: true, updated_at: true,
  }),
  menu_item_prices: c<"menu_item_prices">({ id: true, menu_item_id: true, channel: true, price_cents: true, vat_percent: true, vat_code: true }),
  menu_item_components: c<"menu_item_components">({ id: true, menu_item_id: true, position: true, recipe_id: true, ingredient_id: true, qty: true, unit: true, price_share_cents: true }),
  stock_locations: c<"stock_locations">({ id: true, site_id: true, name: true, name_key: true, position: true, archived_at: true, created_at: true }),
  stock_items: c<"stock_items">({ id: true, site_id: true, ingredient_id: true, unit: true, min_qty: true, step: true, pack_name: true, pack_size: true, par_qty: true, archived_at: true, created_at: true }),
  stock_levels: c<"stock_levels">({ id: true, stock_item_id: true, location_id: true, qty: true, counted_at: true, counted_by: true }),
  purchase_orders: c<"purchase_orders">({
    id: true, site_id: true, vendor_id: true, vendor_name: true, status: true, note: true, sent_via: true, created_at: true, created_by: true,
    ordered_at: true, ordered_by: true, closed_at: true, closed_by: true,
  }),
  purchase_order_lines: c<"purchase_order_lines">({
    id: true, order_id: true, position: true, ingredient_id: true, name: true, sku: true, packs: true, pack_qty: true, pack_unit: true, pack_price_cents: true, received_packs: true,
  }),
  invoice_matches: c<"invoice_matches">({ id: true, vendor_key: true, description_key: true, ingredient_id: true, updated_at: true }),
  staff: c<"staff">({
    id: true, user_id: true, display_name: true, legal_name: true, email: true, phone: true, birth_date: true, nationality: true,
    national_number_sealed: true, iban_sealed: true, address_sealed: true, archived_at: true, created_at: true,
  }),
  employment_contracts: c<"employment_contracts">({
    id: true, staff_id: true, site_id: true, joint_committee: true, worker_type: true, starts_on: true, ends_on: true, weekly_minutes: true,
    hourly_wage_cents: true, function_class: true, written: true, flexi_agreement_signed_on: true, created_at: true,
  }),
  dimona_declarations: c<"dimona_declarations">({
    id: true, contract_id: true, kind: true, payload: true, status: true, rsz_declaration_id: true, period_id: true, answer: true, created_at: true, sent_at: true, answered_at: true,
  }),
  events: c<"events">({ id: true, site_id: true, device_id: true, device_seq: true, user_id: true, type: true, business_date: true, training: true, payload: true, at: true, recorded_at: true }),
  company_settings: c<"company_settings">({ key: true, value: true, updated_at: true }),
} as const;

export type BackupTable = keyof typeof COLUMNS;
export const BACKUP_TABLES = Object.keys(COLUMNS) as BackupTable[];

export const NOT_BACKED_UP: Record<Exclude<CompanyTable, BackupTable>, string> = {
  changes: "the change history stays with the server; a restore is recorded as one change of its own",
  invoices: "invoice files can be large and are kept only as a record; the prices they set are in the backup",
  devices: "screens and tills are paired again after a restore, so a copied backup can't act as one",
  menu_versions: "a published menu is a copy made for a till, which keeps what it imported; publishing makes the next one",
};

/**
 * Settings that go into a backup. Settings that hold keys or passwords
 * (Mealie, nutrition and barcode services, invoice readers, backup
 * locations and passphrase) stay on the server: they are sealed with this
 * server's key and name this company, so they would not open elsewhere.
 */
export const BACKED_UP_SETTINGS = ["prices.alertPercent", "menu.defaults", "dimona.mode", "apps.inventory", "stock.wasteReasons"];

/** Staff columns sealed with context "staff.<column>:<staff id>". */
export const SEALED_STAFF_COLUMNS = ["national_number_sealed", "iban_sealed", "address_sealed"] as const;
