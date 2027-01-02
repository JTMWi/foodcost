/**
 * Table types for Kysely. Every table that holds a company's data has a
 * `company_id` column; tests check that, and on PostgreSQL that row-level
 * security is switched on for it.
 *
 * Conventions: ids are text, timestamps are epoch milliseconds (bigint),
 * money is integer cents in the company's currency, flags are 0/1 integers
 * (SQLite has no boolean type).
 */
import type { Generated } from "kysely";

export interface CompaniesTable {
  id: string;
  name: string;
  slug: string;
  /** ISO 3166-1 alpha-2, e.g. BE. Drives tax and fiscal rules later. */
  country: string;
  /** ISO 4217, e.g. EUR. */
  currency: string;
  /** 1 = menu prices include VAT (EU), 0 = tax added at the till (US, Canada). */
  prices_include_tax: number;
  /** Belgian KBO/BCE enterprise number, or the local equivalent. Needed for Dimona. */
  enterprise_number: string | null;
  /** Social security employer number (RSZ/ONSS in Belgium). */
  employer_number: string | null;
  /** VAT number as a till sends it (ADR 0010), e.g. BE0123456789. */
  vat_number: string | null;
  // Better Auth adds createdAt, logo and metadata (see packages/auth).
}

/** One thing a person chose for themselves in a business, such as whether to see nutrition (ADR 0028). Keys are listed in `@foodcost/auth`. */
export interface PersonSettingsTable {
  company_id: string;
  user_id: string;
  key: string;
  value: string;
  updated_at: number;
}

/** What an outside food database said about a product, kept as a cache and to see a changed record (ADR 0028). Never read as a fact about the business's own ingredient. */
export interface FoodLookupsTable {
  company_id: string;
  /** "off": Open Food Facts. */
  source: string;
  code: string;
  fetched_at: number;
  /** JSON: the suggestion that was made from the record. */
  payload: string;
}

export interface CompanySettingsTable {
  company_id: string;
  key: string;
  value: string;
  updated_at: number;
}

/** An establishment: tax thresholds, devices and stock locations belong to a site. */
export interface SitesTable {
  id: string;
  company_id: string;
  name: string;
  /** IANA time zone, e.g. Europe/Brussels. */
  time_zone: string;
  /** RSZ establishment unit number; staff reductions and till rules apply per establishment. */
  establishment_number: string | null;
  /** Older flag, kept because it shipped. Read fiscal_mode instead. */
  has_registered_till: number;
  /**
   * How the site is fiscal (ADR 0010): "none", "external_till" (a registered till we bought signs
   * the sales) or "own_till" (the foodcost till signs them). Foodcost never signs.
   */
  fiscal_mode: Generated<FiscalMode>;
  /** Trading name printed on receipts; null: the site's name. */
  commercial_name: string | null;
  /** The establishment's address as printed on receipts, one line per row. A business address, not a person's. */
  receipt_address: string | null;
  /** Language of the fixed receipt texts; null: not chosen yet. */
  receipt_language: "nl" | "fr" | "de" | null;
  /** 0 switches cash off on the foodcost till (no cash payment, no money in or out). */
  till_cash: Generated<number>;
  /** 1: staff see each other's published shifts at this site; 0: only their own (ADR 0019). */
  staff_see_colleagues: Generated<number>;
  /**
   * When the business day starts, in minutes after local midnight (300 = 05:00).
   * Sales after midnight count for the previous day, as tills book them.
   */
  business_day_starts_minute: number;
  /**
   * When the site is open, as JSON: `{"mon":[{"from":"11:30","to":"14:30"}], ...}` with a list per weekday
   * (`mon` to `sun`); a day left out is closed, and a `to` at or before its `from` ends the next day.
   * Null: not filled in. Read and written through packages/staff (`openingHours`).
   */
  opening_hours: string | null;
  /**
   * Where a signed-in person may clock in on their own phone (ADR 0029, phase 4), as JSON: `own` (anywhere, place, off), the `methods` that count,
   * `outside` (block or flag), the address list and the circle. Null: anywhere. Holds no secret; read and written through packages/shifts (`place.ts`).
   */
  clock_rules: string | null;
  archived_at: number | null;
  created_at: number;
}

export type FiscalMode = "none" | "external_till" | "own_till";

/** A place in the kitchen or bar that prepares items: grill, cold, bar, coffee. */
export interface StationsTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  sort_order: number;
  archived_at: number | null;
}

/** A part of a site's floor: a terrace, a bar, the main room (ADR 0037). */
export interface FloorZonesTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  /** JSON `[[x, y], ...]` in thousandths of the room: the outline of the zone on the plan; null = none. */
  area: string | null;
  sort_order: Generated<number>;
  archived_at: number | null;
}

/**
 * A table of the floor plan with its seats (ADR 0037). `x`, `y`, `w`, `h` are its place and size as thousandths of the room
 * (0 to 1000), never pixels. `min_party` is the smallest party worth giving it; `combinable` 0 keeps it from being joined to others.
 */
export interface FloorTablesTable {
  id: string;
  company_id: string;
  site_id: string;
  zone_id: string | null;
  name: string;
  seats: number;
  min_party: number | null;
  shape: Generated<"round" | "square" | "rect">;
  x: Generated<number>;
  y: Generated<number>;
  w: Generated<number>;
  h: Generated<number>;
  combinable: Generated<number>;
  /** JSON `[[x, y], ...]` in thousandths of the room when the table was reshaped by its corners; null = box or ellipse. */
  points: string | null;
  /** `#rrggbb`, or null for the look's own colour. */
  color: string | null;
  /** JSON list of `[x, y]` per seat, fractions of the table's box; null = spread round the table by the plan. */
  chairs: string | null;
  sort_order: Generated<number>;
  archived_at: number | null;
}

/** A piece of furniture on a site's floor plan (ADR 0037): `kind` from a fixed list, a box placed in thousandths of the room, `rotation` in degrees. */
export interface FloorItemsTable {
  id: string;
  company_id: string;
  site_id: string;
  kind: string;
  x: Generated<number>;
  y: Generated<number>;
  w: Generated<number>;
  h: Generated<number>;
  rotation: Generated<number>;
  /** `#rrggbb`, or null for the look's own colour. */
  color: string | null;
  /** "dining" (the default) or "kitchen": which plan of the site it is on. */
  room: Generated<string>;
  sort_order: Generated<number>;
  archived_at: number | null;
}

/** A station or a stock location placed on a site's kitchen plan (ADR 0037, kitchen plan): exactly one of the two links is set. */
export interface FloorMarksTable {
  id: string;
  company_id: string;
  site_id: string;
  station_id: string | null;
  location_id: string | null;
  x: Generated<number>;
  y: Generated<number>;
  w: Generated<number>;
  h: Generated<number>;
  rotation: Generated<number>;
  archived_at: number | null;
}

/** A wall or division on a site's floor plan (ADR 0037): a line through `points` (JSON, two or more), `thickness` in thousandths. */
export interface FloorWallsTable {
  id: string;
  company_id: string;
  site_id: string;
  points: string;
  thickness: Generated<number>;
  /** "dining" (the default) or "kitchen". */
  room: Generated<string>;
  sort_order: Generated<number>;
  archived_at: number | null;
}

/**
 * Append-only log of things that happened (orders, stock movements, ...).
 * Rows are never updated or deleted; triggers refuse it in both databases.
 * `id` is made by the sender, so a device that retries does not record twice.
 */
export interface EventsTable {
  seq: Generated<number>;
  id: string;
  company_id: string;
  site_id: string | null;
  device_id: string | null;
  /** The sending device's own counter, to spot gaps after it was offline. */
  device_seq: number | null;
  user_id: string | null;
  /** Dotted name, e.g. order.opened, line.bumped, stock.counted. */
  type: string;
  /** Business day the event belongs to (ISO date), see sites.business_day_starts_minute. */
  business_date: string | null;
  /** 1 for training-mode orders: shown on screens, never counted in sales, stock or fiscal data. */
  training: number;
  /** JSON text. */
  payload: string;
  at: number;
  recorded_at: number;
}

/**
 * A person who works for the company, whether or not they can sign in.
 * Kept apart from login accounts so scheduling and payroll can cover
 * staff who never use the app. user_id links to the login, if any.
 */
export interface StaffTable {
  id: string;
  company_id: string;
  user_id: string | null;
  display_name: string;
  legal_name: string | null;
  email: string | null;
  phone: string | null;
  /** ISO date, e.g. 2004-05-17. */
  birth_date: string | null;
  /** ISO 3166-1 alpha-2. */
  nationality: string | null;
  /** National number (SSIN), sealed with seal(); only roles with hr access may open it. */
  national_number_sealed: string | null;
  /** Bank account, sealed with seal(). */
  iban_sealed: string | null;
  /** Postal address as JSON, sealed with seal(). */
  address_sealed: string | null;
  archived_at: number | null;
  created_at: number;
}

export type WorkerType = "OTH" | "FLX" | "STU" | "EXT";

/**
 * One period of employment terms. Terms change over time, so a change is a
 * new row with a new starts_on; the old row gets its ends_on. Dimona fields
 * come straight from here.
 */
export interface EmploymentContractsTable {
  id: string;
  company_id: string;
  staff_id: string;
  site_id: string | null;
  /** Belgian joint committee, e.g. 302 for horeca. */
  joint_committee: string | null;
  /** Dimona worker type: OTH permanent, FLX flexi-job, STU student, EXT extra. */
  worker_type: WorkerType;
  starts_on: string;
  ends_on: string | null;
  weekly_minutes: number | null;
  hourly_wage_cents: number | null;
  function_class: string | null;
  /** 1 for a written contract, 0 for an oral one (allowed for some flexi work). */
  written: number;
  flexi_agreement_signed_on: string | null;
  /** 1 when the person comes through an agency: planned like anyone else, declared by the agency, not by the business. */
  via_agency: Generated<number>;
  /** 1 for a roster that changes from week to week, 0 for fixed days and hours. */
  variable_roster: Generated<number>;
  created_at: number;
}

/** What a shift needs and a person can do: cook, bartender, server. Each business keeps its own list. */
export interface PositionsTable {
  id: string;
  company_id: string;
  name: string;
  /** The colour chosen for it on the roster, 1 to 10 from the fixed set; null: the colour its place in the list gives it. */
  color: number | null;
  archived_at: number | null;
  created_at: number;
}

/** One position a person can do. */
export interface StaffPositionsTable {
  id: string;
  company_id: string;
  staff_id: string;
  position_id: string;
}

/** A manager of a person (ADR 0036): `main` is the person's main manager (every authority), the others hold the authorities listed (JSON list of names). */
export interface StaffManagersTable {
  id: string;
  company_id: string;
  staff_id: string;
  manager_id: string;
  main: number;
  authorities: string;
  created_at: number;
}

/** What a repeating shift repeats by (ADR 0019). Its shifts are rows of their own. */
export interface ShiftSeriesTable {
  id: string;
  company_id: string;
  every: "day" | "week" | "month";
  /** Every 1, 2, 3 or 4 of them. */
  interval: number;
  starts_on: string;
  ends_on: string | null;
  count: number | null;
  created_at: number;
}

/** One shift on the working roster. Times are minutes of `day` in the site's own time; `end_min` is past 1440 when it runs into the next day. */
export interface ShiftsTable {
  id: string;
  company_id: string;
  site_id: string;
  position_id: string | null;
  /** Null: an open shift, for nobody yet. */
  staff_id: string | null;
  day: string;
  start_min: number;
  end_min: number;
  break_min: Generated<number>;
  note: string | null;
  series_id: string | null;
  /** What staff were last told about this shift, as JSON; null when it was never published. */
  told: string | null;
  /** 1: published once and now taken off the roster; it goes at the next publish. */
  removed: Generated<number>;
  /** Who let this shift through a check that blocks, when, why and which checks, as JSON; null when nobody had to. */
  override: string | null;
  /** 1: staff are not shown when it ends. */
  hide_end: Generated<number>;
  /** 1: staff may ask for it while nobody has it. */
  available: Generated<number>;
  created_at: number;
}

/** How many people a site needs in a position on a weekday (0 Monday … 6 Sunday). */
export interface StaffingNeedsTable {
  id: string;
  company_id: string;
  site_id: string;
  position_id: string;
  weekday: number;
  count: number;
  created_at: number;
}

/** A week of shifts kept under a name. `shifts` is JSON: one entry per shift, with its day as 0 to 6 from the week's first day. */
export interface RosterTemplatesTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  /** What it covers: "day", "week" or "month". */
  kind: Generated<string>;
  shifts: string;
  created_at: number;
}

/**
 * When a person can or can't work: on one `day`, or every week on a `weekday` (0 Monday) from `starts_on`
 * until `ends_on` (either may be open). Without times it is the whole day.
 */
export interface AvailabilityTable {
  id: string;
  company_id: string;
  staff_id: string;
  kind: "available" | "unavailable";
  day: string | null;
  weekday: number | null;
  starts_on: string | null;
  ends_on: string | null;
  start_min: number | null;
  end_min: number | null;
  note: string | null;
  created_at: number;
}

/** Days off a person asked for. Approved days can't be planned. */
export interface TimeOffTable {
  id: string;
  company_id: string;
  staff_id: string;
  from_day: string;
  to_day: string;
  note: string | null;
  status: "asked" | "approved" | "refused";
  /** What the planner wrote back, if anything. */
  answer: string | null;
  decided_by: string | null;
  decided_at: number | null;
  created_at: number;
}

/** A manager's mark on a shift a person did not work: cancelled by the person, a no-show, sick or other (ADR 0024). */
export interface ShiftAbsencesTable {
  id: string;
  company_id: string;
  staff_id: string;
  site_id: string;
  /** The shift it was marked on; null once that shift is gone from the roster. */
  shift_id: string | null;
  day: string;
  start_min: number;
  kind: "cancelled" | "no_show" | "sick" | "other";
  /** Never kept for a sick day. */
  note: string | null;
  marked_by: string | null;
  created_at: number;
}

/** What a role a business can edit allows (ADR 0027). No row for a role name: the ready-made role in code. */
export interface CompanyRolesTable {
  id: string;
  company_id: string;
  /** What memberships hold: a built-in name ("chef") or "r_..." for a role the business made. One per business. */
  key: string;
  name: string;
  /** JSON list of "area.action" the role has on. */
  switches: string;
  /** The ready-made role it started from, and what that set then (JSON list): a copy, not a link. */
  preset: string | null;
  preset_snapshot: string | null;
  /** staff, cook, chef, manager or owner (ADR 0022). */
  task_level: string;
  created_at: number;
  archived_at: number | null;
  /** 1: plans everyone. Otherwise only people whose positions are all on `plan_positions`, at `plan_sites` (ADR 0027). */
  plans_all: Generated<number>;
  plans_team: Generated<number>;
  /** JSON list of position ids. */
  plan_positions: Generated<string>;
  /** JSON list of site ids; empty means every site. */
  plan_sites: Generated<string>;
}

/** A person's offer of a shift to give away or swap (ADR 0026). */
export interface ShiftSwapsTable {
  id: string;
  company_id: string;
  shift_id: string;
  from_staff_id: string;
  /** Named colleague; null for anyone who can do the shift. */
  to_staff_id: string | null;
  /** The colleague's shift in return; null for a give-away. */
  swap_shift_id: string | null;
  /** The colleague who said yes. */
  taker_staff_id: string | null;
  status: "open" | "taken" | "approved" | "refused" | "withdrawn" | "expired";
  note: string | null;
  answer: string | null;
  decided_by: string | null;
  decided_at: number | null;
  created_at: number;
}
/** An account of the books (ADR 0035). `code` is the number in the Belgian standard chart, with the business's own digits after it. */
export interface LedgerAccountsTable {
  id: string;
  company_id: string;
  code: string;
  name: string;
  /** asset, liability, equity, income or expense. */
  kind: string;
  archived_at: number | null;
  created_at: number;
}

/** A journal: purchase, sale, bank, cash or misc. Entries are numbered per journal and financial year. */
export interface LedgerJournalsTable {
  id: string;
  company_id: string;
  code: string;
  name: string;
  kind: string;
  archived_at: number | null;
  created_at: number;
}

/** A financial year, first and last day as ISO dates. Years follow each other without a gap. */
export interface LedgerYearsTable {
  id: string;
  company_id: string;
  start_date: string;
  end_date: string;
  closed_at: number | null;
  created_at: number;
}

/** An entry: a draft, or posted with a number. The database refuses every change to a posted one. */
export interface LedgerEntriesTable {
  id: string;
  company_id: string;
  journal_id: string;
  year_id: string;
  /** ISO date. */
  date: string;
  /** Null while a draft. */
  number: number | null;
  /** draft or posted. */
  status: string;
  description: string;
  /** The posted entry this one takes back, when it is a reversal. */
  reverses_id: string | null;
  /** Where it came from: manual, reversal, and later invoice, takings, bank. */
  source: string;
  source_id: string | null;
  created_by: string;
  created_at: number;
  posted_by: string | null;
  posted_at: number | null;
}

/** One line of an entry: a debit or a credit on an account, in cents. */
export interface LedgerLinesTable {
  id: string;
  company_id: string;
  entry_id: string;
  position: number;
  account_id: string;
  debit_cents: number;
  credit_cents: number;
  description: string | null;
  /** A code from `VAT_CODES` (@foodcost/accounting), or null. */
  vat_code: string | null;
  /** The site the line belongs to, as a cost centre; null = the whole business. */
  site_id: string | null;
}

/** A supplier's invoice or credit note that was booked (ADR 0035, phase 2). Its entry in the books is locked; this row adds the due date and what was paid. */
export interface LedgerBillsTable {
  id: string;
  company_id: string;
  vendor_id: string | null;
  vendor_name: string;
  number: string;
  bill_date: string;
  due_date: string;
  /** "invoice" or "credit". Amounts are always positive; the kind says which way they go. */
  kind: string;
  net_cents: number;
  vat_cents: number;
  total_cents: number;
  paid_cents: number;
  entry_id: string;
  /** "manual" or "invoice" (read by the invoice import; `source_id` is that invoice). */
  source: string;
  source_id: string | null;
  created_by: string;
  created_at: number;
}
/** What was paid on a bill, and the bank entry that says so. */
export interface LedgerBillPaymentsTable {
  id: string;
  company_id: string;
  bill_id: string;
  entry_id: string;
  date: string;
  amount_cents: number;
  created_by: string;
  created_at: number;
}
/** A supplier's VAT number, address and (sealed) bank account, for bills and payment files. */
export interface LedgerSupplierDetailsTable {
  vendor_id: string;
  company_id: string;
  vat_number: string | null;
  address: string | null;
  /** Sealed, context "ledger_supplier_details.iban:<vendor id>". */
  iban_sealed: string | null;
  updated_at: number;
}

/** Someone a quote is made for (ADR 0038). Its own table so quotes work without Accounting. */
export interface QuoteContactsTable {
  id: string;
  company_id: string;
  name: string;
  /** The company they speak for, when there is one. */
  business: string | null;
  vat_number: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  language: Generated<"nl" | "fr" | "en">;
  archived_at: number | null;
  created_at: number;
}
/** The public ordering page of a site (ADR 0042): `code` is the secret part of its address. */
export interface OnlinePagesTable {
  id: string;
  company_id: string;
  site_id: string;
  code: string;
  enabled: number;
  /** The least notice, in minutes, between ordering and pickup. */
  lead_minutes: number;
  created_at: number;
  updated_at: number;
}
/** What a guest sent from the page; the kitchen order it became is `kitchen_order_id` (plain data). */
export interface GuestOrdersTable {
  id: string;
  company_id: string;
  site_id: string;
  page_id: string;
  kitchen_order_id: string;
  /** The guest's own code to look at the order again. */
  code: string;
  name: string;
  phone: string | null;
  note: string | null;
  ready_at: number;
  pay_status: "at_pickup";
  created_at: number;
}
/** A list of ingredients sent to several suppliers for prices (ADR 0039). Ingredient and supplier ids are plain data. */
export interface PriceRequestsTable {
  id: string;
  company_id: string;
  year: number;
  number: number;
  site_id: string;
  title: string;
  status: "draft" | "sent" | "closed" | "cancelled";
  /** The day the goods are needed (ISO date) and the day an answer is wanted by. */
  needed_by: string | null;
  reply_by: string | null;
  note: string | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
  /** When the draft orders were made from the answers, and when the quoted prices went on the price list (R4); null until then. */
  orders_made_at: number | null;
  prices_used_at: number | null;
}
export interface PriceRequestLinesTable {
  id: string;
  company_id: string;
  request_id: string;
  position: number;
  ingredient_id: string | null;
  name: string;
  qty: number;
  unit: string;
  pack_note: string | null;
  note: string | null;
}
/** Rental items (ADR 0044, phase 1). A single item has `quantity` 1; a quantity item is a group of identical ones. */
export interface RentalAssetsTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  category: string | null;
  kind: "single" | "quantity";
  quantity: number;
  serial_number: string | null;
  purchase_value_cents: number | null;
  replacement_value_cents: number | null;
  /** Minutes an item is kept back after a rental ends (cleaning, a return check) before it counts as free. */
  buffer_minutes: Generated<number>;
  note: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}
/** One price of an item's rate card: `price_cents` for one `per` (hour, day, weekend, week); `min_periods` is the shortest rental. */
export interface RentalRatesTable {
  id: string;
  company_id: string;
  asset_id: string;
  per: "hour" | "day" | "weekend" | "week";
  price_cents: number;
  min_periods: Generated<number>;
}
/** Who rents (ADR 0044, phase 2). Name, kind and VAT number are plain; email, phone, address and note are sealed. */
export interface RentalCustomersTable {
  id: string;
  company_id: string;
  kind: "person" | "business";
  name: string;
  vat_number: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  note: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}
/** One rental: `RB<year>-<number>`, the period `from_at` up to `to_at`, and the total in cents (lines plus delivery fee). */
export interface RentalBookingsTable {
  id: string;
  company_id: string;
  year: number;
  number: number;
  customer_id: string;
  site_id: string;
  from_at: number;
  to_at: number;
  status: "request" | "confirmed" | "out" | "returned" | "closed" | "cancelled";
  delivery: "pickup" | "delivery";
  delivery_fee_cents: Generated<number>;
  total_cents: Generated<number>;
  /** The deposit (phase 3): the amount agreed, when it was taken, and when it was settled with what was kept. Recorded only. */
  deposit_cents: Generated<number>;
  deposit_taken_at: number | null;
  deposit_settled_at: number | null;
  deposit_kept_cents: Generated<number>;
  deposit_note: string | null;
  /** The invoice of the books made from this booking (phase 4), once. */
  sale_id: string | null;
  out_at: number | null;
  returned_at: number | null;
  closed_at: number | null;
  note: string | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}
/** An item on a booking: how many, and the price of the line in cents (`typed` = a person typed it, not the rate card). */
export interface RentalBookingLinesTable {
  id: string;
  company_id: string;
  booking_id: string;
  asset_id: string;
  qty: number;
  price_cents: number;
  typed: Generated<number>;
}
/** The things to check when an item goes out and comes back, per category (null = the rest); `items` is a JSON list of `{ id, label }`. */
export interface RentalChecklistsTable {
  id: string;
  company_id: string;
  category: string | null;
  items: string;
  updated_at: number;
}
/** One filled-in list for a booking line at hand-over (`out`) or return (`back`); `answers` is JSON, `signed_name` what the customer typed. */
export interface RentalInspectionsTable {
  id: string;
  company_id: string;
  booking_id: string;
  line_id: string;
  phase: "out" | "back";
  answers: string;
  note: string | null;
  signed_name: string | null;
  done_by: string | null;
  done_at: number;
}
/** A note on damaged items; `block_id` is the block that holds them back until `fixed_at`. */
export interface RentalDamageTable {
  id: string;
  company_id: string;
  asset_id: string;
  booking_id: string | null;
  qty: number;
  description: string;
  cost_cents: number | null;
  block_id: string | null;
  found_at: number;
  fixed_at: number | null;
  created_by: string | null;
}
/** A photo of a booking or of damage; the type is read from the bytes. */
export interface RentalFilesTable {
  id: string;
  company_id: string;
  booking_id: string;
  damage_id: string | null;
  phase: "out" | "back" | null;
  mime: string;
  size: number;
  data: Uint8Array;
  created_by: string | null;
  created_at: number;
}
/** Some or all of an item taken out of use from `from_at` up to but not including `to_at` (service, a hold). */
export interface RentalBlocksTable {
  id: string;
  company_id: string;
  asset_id: string;
  from_at: number;
  to_at: number;
  qty: number;
  reason: string | null;
  created_by: string | null;
  created_at: number;
}
export interface PriceRequestSuppliersTable {
  id: string;
  company_id: string;
  request_id: string;
  vendor_id: string;
  vendor_name: string;
  status: "not_sent" | "sent" | "answered" | "declined" | "no_answer";
  sent_at: number | null;
  sent_how: "print" | "copied" | "mailto" | null;
  note: string | null;
  /** What the supplier said about its terms (phase R2); all optional, in cents. */
  delivery_cost_cents: number | null;
  min_order_cents: number | null;
  free_delivery_cents: number | null;
  days_to_pay: number | null;
  /** The day its prices hold until. */
  valid_until: string | null;
}

/** What one supplier answered for one line of a price request, typed by hand (ADR 0039, phase R2). The pack and its price are as the supplier said them. */
export interface PriceRequestAnswersTable {
  id: string;
  company_id: string;
  request_id: string;
  vendor_id: string;
  line_id: string;
  available: number;
  pack_name: string | null;
  pack_qty: number | null;
  pack_unit: string | null;
  pack_price_cents: number | null;
  lead_time_days: number | null;
  alternative: string | null;
  source: "typed" | "read";
  updated_by: string | null;
  updated_at: number;
}

/** A priced offer (ADR 0038). `private` shows prices with VAT in them, `business` without. `sale_id` and `plan_ids` are plain data. */
export interface QuotesTable {
  id: string;
  company_id: string;
  year: number;
  number: number;
  site_id: string;
  contact_id: string;
  status: "draft" | "sent" | "accepted" | "declined" | "withdrawn" | "done";
  language: "nl" | "fr" | "en";
  audience: "private" | "business";
  service: "collected" | "delivered" | "served";
  title: string | null;
  /** The day of the event (ISO date) and the minute of the day it starts. */
  event_day: string | null;
  event_minute: number | null;
  guests: number | null;
  event_address: string | null;
  /** The last day the offer can be accepted (ISO date). */
  valid_until: string | null;
  note: string | null;
  /** A share of the total asked in advance, 1 to 100; null = none. */
  deposit_percent: number | null;
  /** The deposit as a fixed amount in cents instead of a percentage; null = none. Only one of the two is set. */
  deposit_cents: number | null;
  /** The pay-before days (ISO dates) of the deposit invoice and of the invoice for the rest; null = none. */
  deposit_due: string | null;
  rest_due: string | null;
  sale_id: string | null;
  /** The invoice for the deposit (`ledger_sales` id), plain data; null = none. */
  deposit_sale_id: string | null;
  /** JSON list of production plan ids made from it. */
  plan_ids: string | null;
  paid_at_till: Generated<number>;
  /** JSON `{ orderId, supplierOrderIds }`: the draft work made from an accepted quote (plans are in `plan_ids`). */
  work: string | null;
  created_by: string | null;
  created_at: number;
  updated_at: number;
}
/** One line of a quote. `unit_cents` carries VAT when the quote's audience is `private`. `cost_cents` is staff-only. */
export interface QuoteLinesTable {
  id: string;
  company_id: string;
  quote_id: string;
  position: number;
  heading: string | null;
  kind: "dish" | "free" | "fee" | "discount";
  menu_item_id: string | null;
  name: string;
  qty: number;
  unit_cents: number;
  vat_percent: number;
  cost_cents: number | null;
  note: string | null;
}
/** What was sent: the customer's view of the quote at that moment. Written once; the database refuses any change. */
export interface QuoteVersionsTable {
  id: string;
  company_id: string;
  quote_id: string;
  number: number;
  snapshot: string;
  hash: string;
  sent_by: string | null;
  sent_at: number;
}
/** The answer to one version. */
export interface QuoteAnswersTable {
  id: string;
  company_id: string;
  quote_id: string;
  version_id: string;
  answer: "accepted" | "declined";
  source: "staff" | "link";
  name: string;
  message: string | null;
  recorded_by: string | null;
  answered_at: number;
}

/** Guest loyalty (ADR 0040): one program per business. */
export interface LoyaltyProgramsTable {
  id: string;
  company_id: string;
  earn_basis: "euro" | "item" | "purchase";
  points_per_unit: number;
  items_scope: "all" | "certain";
  stamps_on: number;
  stamp_min_cents: number;
  stamp_goal: number;
  expire_months: number;
  first_name_mode: "off" | "optional" | "required";
  email_mode: "off" | "optional" | "required";
  birth_date_mode: "off" | "optional" | "required";
  share_sites: number;
  birthday_points: number;
  /** The reward size (in the reward's own unit) from which the guest must confirm; 0 = never. */
  confirm_from: number;
  updated_at: number;
}
/** The menu items that earn when the program counts certain items only. Plain data: no key into the menu. */
export interface LoyaltyProgramItemsTable {
  id: string;
  company_id: string;
  menu_item_id: string;
}
export interface LoyaltyRewardsTable {
  id: string;
  company_id: string;
  name: string;
  kind: "item" | "percent";
  menu_item_id: string | null;
  percent: number | null;
  cost: number;
  unit: "points" | "stamps";
  active: number;
  created_at: number;
}
/** A guest: only what the guest chose to give, sealed. Erasing blanks it and keeps the number of the guest for the ledger. */
export interface LoyaltyGuestsTable {
  id: string;
  company_id: string;
  first_name: string | null;
  email: string | null;
  birth_date: string | null;
  joined_at: number;
  last_activity_at: number;
  closed_at: number | null;
  closed_why: "withdrawn" | "expired" | "erased" | null;
}
export interface LoyaltyCardsTable {
  id: string;
  company_id: string;
  guest_id: string;
  code: string;
  key_hash: string;
  state: "live" | "replaced";
  created_at: number;
  replaced_at: number | null;
}
/** What a guest agreed to or withdrew. Append-only. */
export interface LoyaltyConsentsTable {
  id: string;
  company_id: string;
  guest_id: string;
  purpose: "points" | "promotions";
  text_version: number;
  given: number;
  how: string;
  at: number;
}
/** Every change of points and stamps. Append-only; the balance is the sum. */
export interface LoyaltyLedgerTable {
  id: string;
  company_id: string;
  guest_id: string;
  kind: "earn" | "stamp" | "redeem" | "expire" | "adjust" | "birthday";
  points: number;
  stamps: number;
  sale_id: string | null;
  site_id: string | null;
  day: string | null;
  reward_id: string | null;
  staff_user_id: string | null;
  note: string | null;
  at: number;
}

/** A staff member's ask to take a big reward, answered by the guest on their own page. Short-lived, no personal data. */
export interface LoyaltyAsksTable {
  id: string;
  company_id: string;
  guest_id: string;
  reward_id: string;
  site_id: string | null;
  staff_user_id: string | null;
  state: "waiting" | "confirmed" | "declined" | "cancelled" | "used";
  created_at: number;
  expires_at: number;
  answered_at: number | null;
}

/** The second step of agreeing to special offers: the hash of the secret in the mailed link. Holds no personal data. */
export interface LoyaltyOptinsTable {
  id: string;
  company_id: string;
  guest_id: string;
  token_hash: string;
  created_at: number;
  expires_at: number;
  confirmed_at: number | null;
}

/** A mailing of special offers: the words staff wrote and how many guests it went to (ADR 0040). */
export interface LoyaltyMailingsTable {
  id: string;
  company_id: string;
  subject: string;
  body: string;
  language: string;
  created_by: string;
  created_at: number;
  recipients: number;
}

/** One guest's stop link for one mailing: only a hash of its secret is kept, and a guest gets a mailing once. */
export interface LoyaltyMailSendsTable {
  id: string;
  company_id: string;
  mailing_id: string;
  guest_id: string;
  token_hash: string;
  created_at: number;
}

/** The customer's address for a quote: only a hash of its secret is kept. */
export interface QuoteLinksTable {
  id: string;
  company_id: string;
  quote_id: string;
  secret_hash: string;
  created_at: number;
}

/** A gift card of the business's own till: only a hash of its code is kept (contract 0.8.0). */
export interface GiftCardsTable {
  id: string;
  company_id: string;
  code_hash: string;
  last4: string;
  site_id: string | null;
  expires_at: number | null;
  voided_at: number | null;
  note: string | null;
  created_by: string | null;
  created_at: number;
}
/** Money on a gift card: `issued` and `refunded` are positive, `redeemed` negative; the balance is their sum. */
export interface GiftCardMovesTable {
  id: string;
  company_id: string;
  card_id: string;
  kind: string;
  amount_cents: number;
  site_id: string | null;
  event_id: string | null;
  note: string | null;
  at: number;
}

/** Someone the business sends invoices to (ADR 0035, phase 3). */
export interface LedgerCustomersTable {
  id: string;
  company_id: string;
  name: string;
  vat_number: string | null;
  address: string | null;
  email: string | null;
  /** Days from the invoice to the due date; null = 30. */
  payment_days: number | null;
  archived_at: number | null;
  created_at: number;
}
/** An invoice or credit note to a customer. Its entry in the books is locked; this row adds the number, due date and what came in. */
export interface LedgerSalesTable {
  id: string;
  company_id: string;
  customer_id: string;
  customer_name: string;
  year_id: string;
  /** Gapless per financial year. */
  number: number;
  sale_date: string;
  due_date: string;
  /** "invoice" or "credit"; amounts are positive. */
  kind: string;
  net_cents: number;
  vat_cents: number;
  total_cents: number;
  received_cents: number;
  note: string | null;
  entry_id: string;
  created_by: string;
  created_at: number;
}
/** What was received on a sale, and the bank entry that says so. */
export interface LedgerSaleReceiptsTable {
  id: string;
  company_id: string;
  sale_id: string;
  entry_id: string;
  date: string;
  amount_cents: number;
  created_by: string;
  created_at: number;
}

/** One line of a bank statement as the file said it. `status`: open, booked or ignored; a booked line names its entry. */
export interface LedgerBankLinesTable {
  id: string;
  company_id: string;
  fingerprint: string;
  iban: string | null;
  line_date: string;
  amount_cents: number;
  counterparty: string | null;
  counterparty_iban: string | null;
  message: string | null;
  status: string;
  entry_id: string | null;
  booked_as: string | null;
  file_name: string | null;
  imported_by: string;
  imported_at: number;
}
/** What was counted in the cash on a day, beside what the books expected; the difference has its own entry. */
export interface LedgerCashCountsTable {
  id: string;
  company_id: string;
  count_date: string;
  counted_cents: number;
  expected_cents: number;
  difference_cents: number;
  entry_id: string | null;
  note: string | null;
  created_by: string;
  created_at: number;
}

/** A VAT return that was filed by hand: the grids as they were, what was due (negative = to recover), and the settlement entry. */
export interface LedgerVatReturnsTable {
  id: string;
  company_id: string;
  period_from: string;
  period_to: string;
  /** JSON: grid number to cents. */
  grids: string;
  due_cents: number;
  entry_id: string | null;
  filed_on: string;
  note: string | null;
  created_by: string;
  created_at: number;
}

/** Something a planner tells all staff, one way; shown until `until` (an ISO date) or until it is taken away. */
export interface AnnouncementsTable {
  id: string;
  company_id: string;
  text: string;
  /** The last day it is shown; null = until someone takes it away. */
  until: string | null;
  /** The login of who wrote it, and their name then. */
  created_by: string;
  created_by_name: string;
  created_at: number;
  removed_at: number | null;
  /** The staff id whose team it is for (them and everyone under them); null = everyone. */
  team_of: string | null;
}
/** A person's private calendar address; only a hash of its secret is kept. */
export interface CalendarFeedsTable {
  id: string;
  company_id: string;
  staff_id: string;
  secret_hash: string;
  created_at: number;
}

/** A mail waiting to go out, sent, or given up on (ADR 0025). */
export interface MailOutboxTable {
  id: string;
  company_id: string;
  staff_id: string | null;
  to_email: string;
  subject: string;
  body: string;
  kind: string;
  key: string;
  status: "queued" | "sent" | "failed";
  attempts: number;
  next_try_at: number;
  last_error: string | null;
  created_at: number;
  sent_at: number | null;
}

/** A phone or browser a person switched notifications on for (ADR 0033). The address is a secret: never shown or logged. */
export interface PushSubscriptionsTable {
  id: string;
  company_id: string;
  user_id: string;
  /** Which app's service worker holds it: "shifts" or "web". */
  app: string;
  endpoint: string;
  /** SHA-256 of the address, to find a row without comparing long secrets. */
  endpoint_hash: string;
  p256dh: string;
  auth: string;
  /** What the person reads in their list, such as "Chrome on Android". */
  label: string;
  /** Failed tries in a row; the row goes after five. */
  failures: number;
  created_at: number;
  last_ok_at: number | null;
}
/** How the mail of one invitation went; the id is the invitation's. No row = no mail was tried. */
export interface InvitationMailTable {
  id: string;
  company_id: string;
  language: string;
  status: "sent" | "failed";
  /** Why it failed, one sentence; null when it went out. */
  reason: string | null;
  at: number;
}
/** The person an invitation is for (ADR 0043); the id is the invitation's. No row = joined by email address as before. */
export interface InvitationPeopleTable {
  id: string;
  company_id: string;
  staff_id: string;
  /** The login that made the invitation. */
  invited_by: string | null;
  created_at: number;
}
/** A push waiting to go to every phone of one person, or already sent (ADR 0033). */
export interface PushOutboxTable {
  id: string;
  company_id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  /** Where a tap goes: a path in the install, such as "/shifts/#mine". */
  url: string;
  /** A later push with the same tag replaces the earlier one on the phone. */
  tag: string | null;
  key: string;
  /** "nobody": the person had no phone to send to when it was due. */
  status: "queued" | "sent" | "failed" | "nobody";
  attempts: number;
  next_try_at: number;
  last_error: string | null;
  created_at: number;
  sent_at: number | null;
}

/** One person's week, Monday to Sunday: their remark and, once a manager approved it, a copy of its lines (ADR 0024). */
export interface TimesheetsTable {
  id: string;
  company_id: string;
  staff_id: string;
  week_start: string;
  remark: string | null;
  status: "open" | "approved";
  approved_by: string | null;
  approved_at: number | null;
  /** JSON: the days of the week as they were when it was approved. */
  lines: string | null;
  created_at: number;
}

/** A person asking for an open shift. */
export interface ShiftRequestsTable {
  id: string;
  company_id: string;
  shift_id: string;
  staff_id: string;
  status: "asked" | "accepted" | "refused";
  created_at: number;
  decided_at: number | null;
}

export type DimonaKind = "in" | "out" | "update" | "cancel" | "daily";
/** Ours: pending (not sent yet), sent, error; RSZ answers: A accepted, W warnings, B rejected, S waiting for identification. */
export type DimonaStatus = "pending" | "sent" | "A" | "W" | "B" | "S" | "error";

/** One declaration to social security, kept as proof of what was sent and when. */
export interface DimonaDeclarationsTable {
  id: string;
  company_id: string;
  contract_id: string;
  kind: DimonaKind;
  /** JSON sent to RSZ. */
  payload: string;
  status: DimonaStatus;
  rsz_declaration_id: string | null;
  /** RSZ period id, needed for updates and cancellations. */
  period_id: string | null;
  /** JSON of RSZ's answer, including warnings or reasons for rejection. */
  answer: string | null;
  created_at: number;
  sent_at: number | null;
  answered_at: number | null;
  /** The line of the Dimona list this declaration answers (who, what kind, which day or quarter). */
  line_key: string | null;
  staff_id: string | null;
  /** The login that marked it as filed. */
  filed_by: string | null;
}

export const DOCUMENT_KINDS = ["student_contract", "enrolment", "flexi_framework", "flexi_ok", "contract", "other"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];
/** A paper about a person that covers dates; the checks read the kind and the dates. */
export interface StaffDocumentsTable {
  id: string;
  company_id: string;
  staff_id: string;
  kind: DocumentKind;
  valid_from: string;
  valid_to: string | null;
  note: string | null;
  created_at: number;
}
/** The uploaded paper of a document. `data` is sealed with the server's key (context "staff_files.data:<id>"). */
export interface StaffFilesTable {
  id: string;
  company_id: string;
  document_id: string;
  name: string;
  /** Read from the bytes, never from what the browser said. */
  mime: string;
  size: number;
  data: Uint8Array;
  created_by: string | null;
  created_at: number;
}
/** A standard task (ADR 0022). `level` is the lowest level that sees it: staff, cook, chef, manager or owner. */
export interface TasksTable {
  id: string;
  company_id: string;
  title: string;
  instructions: string | null;
  level: Generated<string>;
  minutes: number | null;
  /** The recipe this task was made from (plain id, no foreign key), or null. */
  recipe_id: string | null;
  /** With `recipe_to_step`: the steps of the recipe this task covers (from 0, inclusive); both null for the whole recipe. */
  recipe_from_step: number | null;
  recipe_to_step: number | null;
  archived_at: number | null;
  created_at: number;
}
/** A task that comes back by itself (migration 0082): see `packages/tasks/src/repeats.ts`. */
export interface TaskRepeatsTable {
  id: string;
  company_id: string;
  task_id: string;
  site_id: string;
  /** An id from the company setting `tasks.departments`, or null for whoever of the task's level is there. */
  department: string | null;
  start_min: number | null;
  /** "daily", "weekly" (on `weekdays`) or "monthly" (on `month_day`). */
  repeat: string;
  /** "mon,thu" for a weekly rule. */
  weekdays: string | null;
  /** 1 to 28 for a monthly rule. */
  month_day: number | null;
  starts_on: string;
  /** Last day it applies, or null for no end. */
  until: string | null;
  /** The last day a task was made for; never made again for a day on or before it. */
  last_made_day: string | null;
  created_at: number;
}
export interface TaskStepsTable {
  id: string;
  company_id: string;
  task_id: string;
  position: number;
  text: string;
}
/** A picture or short video of a task; the type is read from the bytes. */
export interface TaskMediaTable {
  id: string;
  company_id: string;
  task_id: string;
  name: string;
  mime: string;
  size: number;
  data: Uint8Array;
  created_at: number;
}
/** A task given for a day: to a person, to a shift or to whoever of the level is there. */
export interface TaskAssignmentsTable {
  id: string;
  company_id: string;
  task_id: string;
  site_id: string;
  shift_id: string | null;
  staff_id: string | null;
  day: string;
  start_min: number | null;
  /** The department it is for (an id from the company setting `tasks.departments`), besides or instead of a person. */
  department: string | null;
  note: string | null;
  /** JSON list of the step ids that are ticked. */
  done_steps: Generated<string>;
  completed_at: number | null;
  completed_by: string | null;
  /** Kept for clock-in: when the person said, at clock-out, that it was carried out. */
  clock_out_confirmed_at: number | null;
  created_at: number;
}
/** A student's year: hours used with other employers, and whether hours past the limit are accepted. */
export interface StudentYearsTable {
  id: string;
  company_id: string;
  staff_id: string;
  year: number;
  hours_elsewhere: Generated<number>;
  ordinary: Generated<number>;
  updated_at: number;
}

/** A screen or terminal at a site: kitchen display, till tablet, card terminal. */
export interface DevicesTable {
  id: string;
  company_id: string;
  site_id: string;
  kind: "kds" | "pos" | "terminal" | "other";
  name: string;
  created_at: number;
  last_seen_at: number | null;
  revoked_at: number | null;
  /** What a paired screen shows (ADR 0029): menu, display, clock or other; null for a kitchen display (kind "kds") and older rows. */
  mode: string | null;
  /** The options of that mode, JSON text. */
  config: string | null;
  /** What a clock kiosk last said it holds unsent (offline use): how many punches and when the oldest was made. */
  queue_count: number | null;
  queue_oldest: number | null;
}

/**
 * A screen waiting to be paired, or paired and waiting to collect its token (ADR 0029). Shared on purpose: the screen has no
 * company until an owner types its code. Only SHA-256 hashes of the code and of the screen's secret are kept.
 */
/** A font a business added to its menus by name: the family, its licence text and the style sheet that names its files. */
export interface MenuFontsTable {
  id: string;
  company_id: string;
  /** The family's id at the source and in a menu's look or box, such as "josefin-sans". */
  font_id: string;
  name: string;
  mood: string;
  version: string;
  licence: string;
  faces: string;
  created_by: string | null;
  created_at: number;
}
/** The files of an added font, served by this server. */
export interface MenuFontFilesTable {
  id: string;
  company_id: string;
  font_id: string;
  name: string;
  size: number;
  data: Uint8Array;
}
/** A named built menu (ADR 0029, phase 6): its look and the categories of the live menu it shows, as JSON text. */
export interface MenusTable {
  id: string;
  company_id: string;
  name: string;
  channel: SalesChannel;
  /** JSON list of category names; empty = all. */
  categories: string;
  /** JSON: style, theme, brand colour, fonts, text size, switches (`@foodcost/media` `cleanLook`). */
  look: string;
  /** `built` (laid out from the look) or `picture` (the owner's artwork with boxes on it). */
  kind: Generated<string>;
  /** The artwork of a picture menu, a row of `images`; null for a built menu and until one is uploaded. */
  image_id: string | null;
  /** The artwork's size in pixels, read from its bytes. */
  picture_w: number | null;
  picture_h: number | null;
  /** JSON: the boxes of a picture menu and how it is shown (`@foodcost/media` `cleanLayout`). */
  layout: Generated<string>;
  /** JSON: the layout before the last save that changed it, to put back; null until then. */
  layout_before: string | null;
  /** JSON list of `menu_items` ids in the order shown; null = every live dish of `categories`, by name. */
  dish_ids: Generated<string | null>;
  created_at: number;
  updated_at: number;
}
/** A week plan that picks a menu by day and time (JSON `entries`), and what to show outside every window (JSON `outside`). */
export interface MenuSchedulesTable {
  id: string;
  company_id: string;
  name: string;
  entries: string;
  outside: string;
  created_at: number;
  updated_at: number;
}
/** A picture shown on a paired screen (ADR 0029, phase 5): the picture is a row of `images`, this says how it is shown. */
export interface DisplaySlidesTable {
  id: string;
  company_id: string;
  device_id: string;
  image_id: string;
  seconds: number;
  /** "whole" shows all of the picture, "fill" covers the screen and may crop. */
  fit: "whole" | "fill";
  /** First and last day it shows (ISO dates, the screen's site's days), null for no limit. */
  show_from: string | null;
  show_until: string | null;
  sort: number;
  created_at: number;
}

/**
 * A person's clock-in PIN (ADR 0029, phase 3). Only a salted PBKDF2-HMAC-SHA256 value is kept (`verifier`, base64), never the PIN; it is also
 * the key a kiosk signs queued punches with. A secret, so never in a backup. `locked_until`: wrong tries lock the person at every kiosk.
 */
export interface StaffPinsTable {
  company_id: string;
  staff_id: string;
  salt: string;
  verifier: string;
  iterations: number;
  /** How many digits the PIN has: offline kiosks need 6. */
  digits: number;
  /** A one-time PIN from a manager: the person must choose their own at the next use. */
  must_change: number;
  set_at: number;
  failed_count: number;
  locked_until: number | null;
  /** Locks in a row since a right PIN: each one lasts longer (`PIN_LOCKS_MS`). */
  lock_count: number;
}

export interface DevicePairingsTable {
  id: string;
  code_hash: string;
  secret_hash: string;
  created_at: number;
  expires_at: number;
  company_id: string | null;
  device_id: string | null;
  /** The token made at the claim, until the screen collects it once; then null. */
  token: string | null;
  /** A till hub says whether it is a registered cash register: 1 yes, 0 no (a site with no duty to use one). Null for a screen. */
  till_registered: number | null;
}

/**
 * Shared on purpose: a device's request carries only its token, so the
 * company is found from the token before any company is known. Only the
 * SHA-256 of the token is stored.
 */
export interface ApiTokensTable {
  id: string;
  token_hash: string;
  prefix: string;
  company_id: string;
  user_id: string;
  name: string;
  /** "read" (GET only) or "write". */
  scope: string;
  created_at: number;
  last_used_at: number | null;
  expires_at: number | null;
  revoked_at: number | null;
}

export interface DeviceTokensTable {
  token_hash: string;
  prefix: string;
  company_id: string;
  device_id: string;
  created_at: number;
  revoked_at: number | null;
}

/**
 * One change to one row, for the History screen and undo. Undo writes a new
 * change that points back with `reverts`; rows are never updated (a trigger
 * refuses it) and only deleted when they pass the retention period.
 */
export interface ChangesTable {
  seq: Generated<number>;
  id: string;
  company_id: string;
  /** Changes made by one request share a batch, so they can be shown and undone together. */
  batch_id: string;
  user_id: string | null;
  source: "app" | "import" | "device" | "undo" | "system";
  entity: string;
  entity_id: string;
  op: "create" | "update" | "delete";
  /** Short human description, e.g. "Price of feta". */
  label: string;
  /** JSON of the row before and after; null for create / delete. */
  before: string | null;
  after: string | null;
  reverts: string | null;
  at: number;
}

export interface VendorsTable {
  id: string;
  company_id: string;
  name: string;
  contact: string | null;
  /** Where the supplier takes orders (the rep or the order desk); an order is mailed only to this address. */
  order_email: string | null;
  notes: string | null;
  /** Days from order to delivery, when the supplier says (order-by dates for planned production). */
  lead_time_days: number | null;
  /** Delivery conditions (supplier statistics, phase 3): each is empty until the supplier's terms are typed in. */
  min_order_cents: number | null;
  delivery_cost_cents: number | null;
  /** From this order amount the supplier delivers for free. */
  free_delivery_cents: number | null;
  /** Weekdays the supplier delivers, as "mon,thu". */
  delivery_days: string | null;
  /** By when to order, in the supplier's own words ("the day before, 14:00"). */
  order_deadline: string | null;
  /** The order must be in this many days before the delivery day (0 = that day), until `order_by_minute` (minutes from midnight). */
  order_days_before: number | null;
  order_by_minute: number | null;
  payment_days: number | null;
  archived_at: number | null;
  created_at: number;
}

/** Interchangeable ingredients (e.g. "Tomato"); a recipe line naming the group is costed with its default. */
export interface IngredientGroupsTable {
  id: string;
  company_id: string;
  name: string;
  /** Lower-case trimmed name, unique per company. */
  name_key: string;
  default_ingredient_id: string | null;
  created_at: number;
}

/**
 * Something the kitchen buys, with its pack price: `pack_price_cents` for
 * `pack_qty` `pack_unit`. Allergen fields are JSON arrays; allergens = null
 * means "not reviewed yet", never "free of allergens".
 */
export interface IngredientsTable {
  id: string;
  company_id: string;
  name: string;
  name_key: string;
  category: string | null;
  group_id: string | null;
  vendor_id: string | null;
  sku: string | null;
  pack_price_cents: number | null;
  pack_qty: number | null;
  pack_unit: string | null;
  allergens: string | null;
  may_contain: string | null;
  diet: string | null;
  /** Who last saved the allergen list (a user id), when (epoch ms) and where it came from ("typed by hand", ...); null: not recorded (ADR 0028). */
  allergens_by: string | null;
  allergens_at: number | null;
  allergens_source: string | null;
  /** Set when a changed record at the source lists an allergen the saved list lacks; the saved list stays until a person looks (ADR 0028). */
  allergens_recheck_at: number | null;
  /** A cook's note "contains none, please check" on an ingredient nobody has checked: who (a user id) and when; cleared when the list is saved (ADR 0028). */
  allergens_proposed_by: string | null;
  allergens_proposed_at: number | null;
  /** How many days it keeps, when someone said: only used to suggest what to add to an order. */
  shelf_life_days: number | null;
  /** The usual share (1 to 100) of what is bought that can be used; a recipe line without a yield of its own takes it. Null: not said. */
  yield_percent: number | null;
  /** JSON per 100 g: kcal, fat, sat, carb, sugar, fiber, protein, salt, plus g per ml / per piece. */
  nutrition: string | null;
  /**
   * "food"; "supply" for things that are bought and counted but never go into a recipe (cleaning products, packaging);
   * "prep" for the row that stands for a recipe in stock (recipes.prep_ingredient_id): not bought, not on the price list.
   */
  kind: IngredientKind;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

export type IngredientKind = "food" | "supply" | "prep";

export interface RecipesTable {
  id: string;
  company_id: string;
  name: string;
  servings: number;
  /** How much the whole recipe makes ("2.5", "l"); both null when not said. */
  yield_qty: number | null;
  yield_unit: string | null;
  /** JSON array of steps: { text, imageId? }. */
  steps: string | null;
  /** JSON array of image ids; the first is the main photo. */
  photos: string | null;
  /** JSON: where an imported recipe came from. */
  source: string | null;
  reference_nutrition: string | null;
  /** The ingredient row (kind "prep") that stands for this recipe in stock, once it has been kept track of. */
  prep_ingredient_id: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

/** A picture: bytes in the database so backups hold everything. */
export interface InvoicesTable {
  id: string;
  company_id: string;
  created_at: number;
  created_by: string | null;
  vendor_id: string | null;
  vendor_name: string;
  filename: string;
  /** Read from the bytes. */
  mime: string;
  size: number;
  /** builtin, tesseract or ai: the reader that read it. */
  reader: string;
  data: Uint8Array;
  invoice_number: string;
  /** ISO date as printed, or "". */
  invoice_date: string;
  /** JSON: the lines as read and matched. */
  lines: string;
  applied_at: number | null;
  applied_by: string | null;
  /** The history batch of the price changes. */
  batch_id: string | null;
  /** JSON: what applying it changed, and the effect on recipes and dishes. */
  result: string | null;
  /** JSON: the transport, deposit and other charge lines (`{ description, cents }`); null on an invoice read before they were kept. */
  charges: string | null;
}

/** A kept paper from a supplier that is no invoice to import: delivery note, contract, price list, credit note, other. */
export interface SupplierPapersTable {
  id: string;
  company_id: string;
  vendor_id: string;
  kind: string;
  filename: string;
  /** Read from the bytes. */
  mime: string;
  size: number;
  data: Uint8Array;
  /** ISO date on the paper, when someone typed it. */
  paper_date: string | null;
  note: string | null;
  created_by: string | null;
  created_at: number;
}

export interface InvoiceMatchesTable {
  id: string;
  company_id: string;
  /** Lower-case supplier name; "" for invoices without one. */
  vendor_key: string;
  description_key: string;
  ingredient_id: string;
  updated_at: number;
}

export interface ImagesTable {
  id: string;
  company_id: string;
  /** image/jpeg, image/png or image/webp, read from the bytes. */
  mime: string;
  size: number;
  data: Uint8Array;
  created_by: string | null;
  created_at: number;
}

/** A barcode on an ingredient; `internal` = 1 for a code the app made (starts with 2). */
export interface BarcodesTable {
  id: string;
  company_id: string;
  code: string;
  ingredient_id: string;
  label: string | null;
  internal: number;
  /** One of the ingredient's extra pack sizes; null is its own pack. */
  pack_id: string | null;
  /** The supplier whose label carries the code, to show only. */
  vendor_id: string | null;
  created_at: number;
}

/**
 * An extra pack size an ingredient is sold in (ADR 0030): flour per 1 kg, 5 kg or 10 kg. The ingredient's own `pack_qty`/`pack_unit`/
 * `pack_price_cents` stays the first pack and keeps pricing recipes; these are for ordering only, and their prices are not in the price history.
 */
export interface IngredientPacksTable {
  id: string;
  company_id: string;
  ingredient_id: string;
  qty: number;
  unit: string;
  price_cents: number | null;
  created_at: number;
}

/**
 * "Make this recipe, this many servings, at this site on this day" (ADR 0031). An open plan (`planned`) is demand for the order
 * suggestions; nothing here moves stock. `done` and `cancelled` plans are kept as a record and no longer count.
 */
export interface ProductionPlansTable {
  id: string;
  company_id: string;
  recipe_id: string;
  site_id: string;
  /** ISO date of the day it is to be made. */
  day: string;
  servings: number;
  status: string;
  note: string | null;
  created_at: number;
  created_by: string | null;
  closed_at: number | null;
  /** Who it is given to, and the task given for it (plain data: stock does not know tasks). Null: not given to anyone. */
  staff_id: string | null;
  assignment_id: string | null;
  /** The recipe split into tasks, each for a person, day and time (JSON text, plain data; phase 7). Null: none made this way. */
  task_parts: string | null;
}

/** What part of a plan's batch goes to another site (ADR 0031, phase 6). Moves no stock until sent. */
export interface ProductionPlanSharesTable {
  id: string;
  company_id: string;
  plan_id: string;
  site_id: string;
  servings: number;
  sent_at: number | null;
  sent_by: string | null;
  created_at: number;
}

/** A site asks another to make a batch for it (ADR 0031). `status`: asked, accepted (then `plan_id` is the plan it went into), refused or withdrawn. */
export interface ProductionRequestsTable {
  id: string;
  company_id: string;
  recipe_id: string;
  /** The site that asks, and gets the share. */
  site_id: string;
  /** The site asked to make it. */
  from_site_id: string;
  day: string;
  servings: number;
  note: string | null;
  status: string;
  plan_id: string | null;
  answer_note: string | null;
  asked_by: string | null;
  asked_at: number;
  answered_by: string | null;
  answered_at: number | null;
}

/** One line of a recipe: exactly one of ingredient, group or sub-recipe (a database check enforces it). */
export interface RecipeLinesTable {
  id: string;
  company_id: string;
  recipe_id: string;
  position: number;
  ingredient_id: string | null;
  group_id: string | null;
  /** Another recipe used here: qty is a number of its servings. */
  sub_recipe_id: string | null;
  qty: number;
  unit: string;
  yield_percent: number | null;
  note: string | null;
}

/** What a guest buys (ADR 0002): separate from recipes, priced per sales channel. */
export interface MenuItemsTable {
  id: string;
  company_id: string;
  name: string;
  name_key: string;
  category: string | null;
  /** Kitchen station that prepares it, for a kitchen display. */
  station_id: string | null;
  /** Null: use the company's default target. */
  target_food_cost_percent: number | null;
  /** The number a till knows this product by. Set by the person, unique, never given to another product. */
  product_code: string | null;
  menu_group_id: string | null;
  /** What one unit sold is: a piece, or a weight or volume keyed in at the till. */
  quantity_type: Generated<QuantityType>;
  /** 1: the price is typed at the till (dish of the day). */
  open_price: Generated<number>;
  kind: Generated<MenuItemKind>;
  /** Written for guests, shown on a menu display (ADR 0029). */
  customer_description: string | null;
  /** 1: kept off menu displays. */
  hidden_from_display: Generated<number>;
  /** 1: a menu display shows it as sold out. */
  sold_out: Generated<number>;
  /** How many can be sold in one business day; null: no limit. Reaching it shows the dish as sold out until the next day. */
  daily_limit: number | null;
  /** The course it is served in (an id from the company's list of courses); null: none said. */
  course: string | null;
  /** Minutes from accepting the order to the plate; null: not said. */
  plate_minutes: number | null;
  /** JSON list of the add-ons an order of this dish can get: `{ id, name, ingredientId, qty, unit }`; null: none. */
  addons: string | null;
  /** How the dish is served, for the people who plate it; never shown to guests. */
  serving_instructions: string | null;
  /** JSON list of image ids that show how it is served, the main one first; null: none. */
  serving_photos: string | null;
  archived_at: number | null;
  created_at: number;
  updated_at: number;
}

export type QuantityType = "piece" | "weight_g" | "volume_ml";
export type MenuItemKind = "dish" | "voucher_multi" | "voucher_single" | "deposit" | "other";
/** VAT codes a Belgian till sends: A 21%, B 12%, C 6%, D 0%, X outside VAT. */
export type VatCode = "A" | "B" | "C" | "D" | "X";

/** A menu group (food, drinks, ...): every product a till sells names one. */
export interface MenuGroupsTable {
  id: string;
  company_id: string;
  /** Short code sent to the till, unique in the company. */
  code: string;
  name: string;
  position: Generated<number>;
  archived_at: number | null;
  created_at: number;
  /** Food cost target in percent for the dishes of this group; null = the company's target. A dish's own target comes first. */
  target_food_cost_percent: number | null;
}

/**
 * The menu as a till imports it (ADR 0011): one numbered copy per site. A published version is
 * never edited or deleted; a change to the menu is the next number.
 */
export interface MenuVersionsTable {
  id: string;
  company_id: string;
  site_id: string;
  /** 1, 2, 3, ... per site. */
  number: number;
  /** JSON text in the till contract's shape. */
  snapshot: string;
  /** SHA-256 of snapshot, hex, so a till can check what it imported. */
  sha256: string;
  published_at: number;
  published_by: string | null;
}

export type SalesChannel = "dine_in" | "takeaway" | "delivery";

/** One price per channel. price_cents includes VAT when the company's prices do (companies.prices_include_tax). */
export interface MenuItemPricesTable {
  id: string;
  company_id: string;
  menu_item_id: string;
  channel: SalesChannel;
  price_cents: number;
  vat_percent: number;
  /** Null: told from the percentage (vatCode in @foodcost/costing). Set when it can't be, such as X. */
  vat_code: VatCode | null;
}

/** A price that holds on some days and hours (a happy hour); only what the next menu version is made from. */
export interface MenuTimedPricesTable {
  id: string;
  company_id: string;
  menu_item_id: string;
  label: string;
  channel: SalesChannel;
  /** ISO weekdays, comma separated: "5,6,7". */
  days: string;
  from_minute: number;
  until_minute: number;
  /** In the convention of the dish's own prices. */
  price_cents: number;
}

/** Several dishes booked as one order for the kitchen, before a till sends orders (no prices). */
export interface KitchenOrdersTable {
  id: string;
  company_id: string;
  site_id: string;
  /** The table or the name it is for. */
  label: string;
  note: string | null;
  /** The login that booked it. */
  created_by: string | null;
  created_at: number;
  /** When its last dish was done or taken off; null while the kitchen works on it. */
  closed_at: number | null;
  /** When the order is wanted, if it was booked ahead (parked until a little before); null = for now. */
  ready_at: number | null;
  /** When someone let a parked order go early; null = not released. */
  released_at: number | null;
  /** The login (or screen id) that released it. */
  released_by: string | null;
  /** "dine_in" or "takeout"; null = not said. */
  kind: string | null;
  /** How many people it is for; null = not said. */
  guests: number | null;
  /** 1 when the order is on the wait time screen (0121). */
  board: number;
  /** The number given out on its business day while it is on the wait time screen; null = none. */
  board_number: number | null;
  /** The guest's first name, when they gave one; null = none. */
  board_name: string | null;
  /** When someone gave the order to the guest; null = not yet. */
  handed_at: number | null;
}

/** One dish of a kitchen order, as it was when booked: a later change of the dish does not change an order under way. */
export interface KitchenOrderLinesTable {
  id: string;
  company_id: string;
  order_id: string;
  position: number;
  menu_item_id: string | null;
  name: string;
  qty: number;
  note: string | null;
  course: string | null;
  station_id: string | null;
  plate_minutes: number | null;
  /** When a kitchen display accepted it: its prep time counts down from here. */
  accepted_at: number | null;
  done_at: number | null;
  /** Taken off the order before it was made. */
  removed_at: number | null;
  /** JSON list of the add-ons chosen for this line, each as the dish had it when chosen; null: none. */
  addons: string | null;
  /** Minutes the kitchen added to the wait; null: none. */
  extra_minutes: number | null;
  /** When the kitchen said the dish is out of stock: the line is not made any more. */
  out_at: number | null;
}

/**
 * What the kitchen said about an order (extra wait, out of stock, in stock again): a notice for the person who booked it
 * (`for_user`), and for everyone who books orders once it was not confirmed in time. Confirming is one tap (`seen_at`, `seen_by`).
 */
export interface KitchenOrderNoticesTable {
  id: string;
  company_id: string;
  site_id: string;
  order_id: string;
  line_id: string | null;
  /** "wait" | "out" | "back" */
  kind: string;
  /** The order's table or name, and the dish, as they were. */
  label: string;
  dish: string;
  /** wait: the extra minutes the dish now has in all. */
  minutes: number | null;
  for_user: string | null;
  created_at: number;
  seen_at: number | null;
  seen_by: string | null;
}

/** An outside program a business told about what happens (ADR 0049). The secrets are sealed; `events` and `site_ids` are JSON lists. */
export interface PartnersTable {
  id: string;
  company_id: string;
  name: string;
  url: string;
  secret_sealed: string;
  previous_secret_sealed: string | null;
  previous_until: number | null;
  events: string;
  site_ids: string | null;
  /** JSON list of the questions a till may ask this partner (ask hooks): `{ id, kind, label, mustAnswer }`; null = none. */
  hooks: string | null;
  enabled: number;
  created_at: number;
  updated_at: number;
}
/** A message to a partner: waiting, sent or given up, with what the partner answered. */
export interface PartnerDeliveriesTable {
  id: string;
  company_id: string;
  partner_id: string;
  event: string;
  event_id: string;
  body: string;
  status: "queued" | "sent" | "failed";
  attempts: number;
  next_try_at: number;
  last_status: number | null;
  last_error: string | null;
  created_at: number;
  sent_at: number | null;
}

/** A key to put orders in the kitchen, made for one partner at one site (ADR 0049, phase 5). Only a hash of the token is kept. */
export interface PartnerTokensTable {
  id: string;
  company_id: string;
  partner_id: string;
  site_id: string;
  label: string;
  token_hash: string;
  /** The last four characters of the token, so the owner can tell keys apart. */
  last_chars: string;
  /** JSON list of what the key may do; today `orders.create`. */
  scopes: string;
  orders_per_hour: number;
  lines_max: number;
  ahead_days: number;
  created_at: number;
  last_used_at: number | null;
  revoked_at: number | null;
}
/** An order a partner booked: the kitchen order's id, the key it came through and the partner's own reference. */
export interface PartnerOrdersTable {
  id: string;
  company_id: string;
  token_id: string;
  reference: string;
  created_at: number;
}

/** A shelf a business made for its recipes. `name_key` is the lower-case name, unique per business. */
export interface CookbooksTable {
  id: string;
  company_id: string;
  name: string;
  name_key: string;
  position: number;
}
/** A recipe on a cookbook (a recipe may be on several). */
export interface CookbookRecipesTable {
  id: string;
  company_id: string;
  cookbook_id: string;
  recipe_id: string;
}

/** A meal of the business (Lunch, Dinner...). `name_key` is the lower-case name, unique per business. */
export interface MealSlotsTable {
  id: string;
  company_id: string;
  name: string;
  name_key: string;
  position: number;
}
/** What is planned for one meal on one day at one site: a recipe (kept as plain data once it is gone) or a note, with its servings. */
export interface MealPlanEntriesTable {
  id: string;
  company_id: string;
  site_id: string;
  /** ISO date. */
  day: string;
  slot_id: string;
  recipe_id: string | null;
  note: string | null;
  servings: number;
  position: number;
  created_at: number;
  /** The planned batch this entry was turned into (plain data, no foreign key), null until then. */
  plan_id: string | null;
}

/** A shopping list saved from a week of the meal plan (phase 4): a note, the place bought stock is put, and open or done. Plain data, no change history. */
export interface ShoppingListsTable {
  id: string;
  company_id: string;
  site_id: string;
  /** The Monday of the week it was made for (ISO date). */
  from_day: string;
  note: string | null;
  /** Where bought stock is put (a stock location, plain data); null = the item's first place. */
  location_id: string | null;
  status: string;
  created_at: number;
  created_by: string | null;
  done_at: number | null;
}
/** One thing to buy on a saved list. `bought` is what has gone into stock for it so far, in `unit`. */
export interface ShoppingListLinesTable {
  id: string;
  company_id: string;
  list_id: string;
  ingredient_id: string;
  name: string;
  vendor_name: string;
  group_name: string;
  unit: string;
  /** What was left to buy when the list was made or last refreshed. */
  need: number;
  /** The whole packs to buy, in words (for example "2 x 5 kg"); empty when no pack is known. */
  pack_text: string;
  /** How much one plus or minus tap changes the amount bought (one supplier pack, else 1). */
  step: number;
  bought: number;
  note: string | null;
  position: number;
  updated_at: number;
}

/** The kitchen station that prepares a menu item at one site (at most one row per item and site). No row: no station there. */
export interface MenuItemStationsTable {
  id: string;
  company_id: string;
  menu_item_id: string;
  site_id: string;
  station_id: string;
}

/** Part of a menu item: a recipe (qty servings, unit "serving") or an ingredient (qty in unit). */
export interface MenuItemComponentsTable {
  id: string;
  company_id: string;
  menu_item_id: string;
  position: number;
  recipe_id: string | null;
  ingredient_id: string | null;
  qty: number;
  unit: string;
  /** Part of the menu item's price that belongs to this component, for menus with mixed VAT rates. */
  price_share_cents: number | null;
}

/** A place where stock is kept at a site: walk-in cooler, freezer, dry store, bar. */
export interface StockLocationsTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  name_key: string;
  position: number;
  archived_at: number | null;
  created_at: number;
}

/** An ingredient a site keeps track of, counted in `unit`, with an optional minimum for the whole site. */
export interface StockItemsTable {
  id: string;
  company_id: string;
  site_id: string;
  ingredient_id: string;
  unit: string;
  min_qty: number | null;
  /** How much the − and + buttons change the count. */
  step: number;
  /** How it is bought and counted, e.g. "case"; null when counted loose only. */
  pack_name: string | null;
  /** How much of `unit` one pack holds (a case of 6 l: 6). */
  pack_size: number | null;
  /** "Order up to" for the whole site; the minimum is the point to order at. */
  par_qty: number | null;
  /** How much of `unit` one glass or measure is (a 25 cl glass of beer from a keg: 25); null = not said. */
  serving_size: number | null;
  /** Percent of a keg or open bottle lost to foam, spills and dregs; null = none counted on. */
  loss_percent: number | null;
  archived_at: number | null;
  created_at: number;
}

export type PurchaseOrderStatus = "draft" | "ordered" | "received" | "cancelled";

/** One order to one supplier for one site (ADR 0009). */
export interface PurchaseOrdersTable {
  id: string;
  company_id: string;
  site_id: string;
  vendor_id: string | null;
  /** The supplier's name when the order was made (kept if the vendor is removed). */
  vendor_name: string;
  status: PurchaseOrderStatus;
  note: string | null;
  /** How it went out: "manual" (shared, printed or downloaded); a later sender adds its own value. */
  sent_via: string | null;
  created_at: number;
  created_by: string | null;
  ordered_at: number | null;
  ordered_by: string | null;
  /** Received in full, closed with part of it missing, or cancelled. */
  closed_at: number | null;
  closed_by: string | null;
  /** Orders to one supplier for several sites that go out as one share this id; null: an order on its own. */
  group_id: string | null;
}

export interface PurchaseOrderLinesTable {
  id: string;
  company_id: string;
  order_id: string;
  position: number;
  ingredient_id: string;
  /** The ingredient's name and article number when ordered. */
  name: string;
  sku: string | null;
  /** Whole packs of the supplier's pack. */
  packs: number;
  pack_qty: number;
  pack_unit: string;
  /** The pack price when ordered; null without one. */
  pack_price_cents: number | null;
  received_packs: number;
}

/** The current quantity of an item in one location. Each count is also an event (stock.counted). */
export interface StockLevelsTable {
  id: string;
  company_id: string;
  stock_item_id: string;
  location_id: string;
  qty: number;
  counted_at: number | null;
  counted_by: string | null;
  /** Where the item stands in the order this place is walked (0 first); null = not placed. */
  shelf_pos: number | null;
  /** 1 while the last count of this place was an estimate (an open bottle by eye); an exact count sets it back to 0. */
  estimated: number;
}

/** A thing a business measures the temperature of (a fridge, a freezer, hot food on hold) and the limits it must keep. */
export interface TempPointsTable {
  id: string;
  company_id: string;
  site_id: string;
  name: string;
  name_key: string;
  kind: string;
  min_c: number | null;
  max_c: number | null;
  checks_per_day: number;
  position: number;
  archived_at: number | null;
  created_at: number;
}
/** What was measured: typed by a person or sent by a sensor. A correction keeps the first figure in `previous_celsius`. */
export interface TempReadingsTable {
  id: string;
  company_id: string;
  point_id: string;
  celsius: number;
  at: number;
  /** The site's local day of `at`, ISO date. */
  day: string;
  source: string;
  device_id: string | null;
  user_id: string | null;
  note: string | null;
  out_of_range: number;
  previous_celsius: number | null;
  edited_at: number | null;
  edited_by: string | null;
  recorded_at: number;
}
/** A reading out of limit and what was done about it. Keeps its own figure and time, so the reading may be removed later. */
export interface TempIssuesTable {
  id: string;
  company_id: string;
  point_id: string;
  reading_id: string | null;
  celsius: number;
  reading_at: number;
  opened_at: number;
  action: string | null;
  closed_at: number | null;
  closed_by: string | null;
}
export interface Database {
  companies: CompaniesTable;
  company_settings: CompanySettingsTable;
  person_settings: PersonSettingsTable;
  food_lookups: FoodLookupsTable;
  sites: SitesTable;
  stations: StationsTable;
  floor_zones: FloorZonesTable;
  floor_tables: FloorTablesTable;
  floor_walls: FloorWallsTable;
  floor_items: FloorItemsTable;
  floor_marks: FloorMarksTable;
  events: EventsTable;
  staff: StaffTable;
  employment_contracts: EmploymentContractsTable;
  positions: PositionsTable;
  staff_positions: StaffPositionsTable;
  staff_managers: StaffManagersTable;
  shift_series: ShiftSeriesTable;
  shifts: ShiftsTable;
  staffing_needs: StaffingNeedsTable;
  roster_templates: RosterTemplatesTable;
  availability: AvailabilityTable;
  time_off: TimeOffTable;
  shift_requests: ShiftRequestsTable;
  shift_absences: ShiftAbsencesTable;
  timesheets: TimesheetsTable;
  mail_outbox: MailOutboxTable;
  invitation_mail: InvitationMailTable;
  invitation_people: InvitationPeopleTable;
  push_subscriptions: PushSubscriptionsTable;
  push_outbox: PushOutboxTable;
  shift_swaps: ShiftSwapsTable;
  calendar_feeds: CalendarFeedsTable;
  announcements: AnnouncementsTable;
  ledger_accounts: LedgerAccountsTable;
  ledger_journals: LedgerJournalsTable;
  ledger_years: LedgerYearsTable;
  ledger_entries: LedgerEntriesTable;
  ledger_lines: LedgerLinesTable;
  ledger_bills: LedgerBillsTable;
  ledger_bill_payments: LedgerBillPaymentsTable;
  ledger_supplier_details: LedgerSupplierDetailsTable;
  quote_contacts: QuoteContactsTable;
  quotes: QuotesTable;
  quote_lines: QuoteLinesTable;
  quote_versions: QuoteVersionsTable;
  quote_answers: QuoteAnswersTable;
  online_pages: OnlinePagesTable;
  guest_orders: GuestOrdersTable;
  price_requests: PriceRequestsTable;
  price_request_lines: PriceRequestLinesTable;
  price_request_suppliers: PriceRequestSuppliersTable;
  rental_assets: RentalAssetsTable;
  rental_rates: RentalRatesTable;
  rental_blocks: RentalBlocksTable;
  rental_customers: RentalCustomersTable;
  rental_bookings: RentalBookingsTable;
  rental_booking_lines: RentalBookingLinesTable;
  rental_checklists: RentalChecklistsTable;
  rental_inspections: RentalInspectionsTable;
  rental_damage: RentalDamageTable;
  rental_files: RentalFilesTable;
  price_request_answers: PriceRequestAnswersTable;
  loyalty_programs: LoyaltyProgramsTable;
  loyalty_program_items: LoyaltyProgramItemsTable;
  loyalty_rewards: LoyaltyRewardsTable;
  loyalty_guests: LoyaltyGuestsTable;
  loyalty_cards: LoyaltyCardsTable;
  loyalty_consents: LoyaltyConsentsTable;
  loyalty_ledger: LoyaltyLedgerTable;
  loyalty_asks: LoyaltyAsksTable;
  loyalty_optins: LoyaltyOptinsTable;
  loyalty_mailings: LoyaltyMailingsTable;
  loyalty_mail_sends: LoyaltyMailSendsTable;
  quote_links: QuoteLinksTable;
  gift_cards: GiftCardsTable;
  gift_card_moves: GiftCardMovesTable;
  menu_timed_prices: MenuTimedPricesTable;
  ledger_customers: LedgerCustomersTable;
  ledger_sales: LedgerSalesTable;
  ledger_sale_receipts: LedgerSaleReceiptsTable;
  ledger_bank_lines: LedgerBankLinesTable;
  ledger_cash_counts: LedgerCashCountsTable;
  ledger_vat_returns: LedgerVatReturnsTable;
  company_roles: CompanyRolesTable;
  staff_documents: StaffDocumentsTable;
  staff_files: StaffFilesTable;
  student_years: StudentYearsTable;
  tasks: TasksTable;
  task_repeats: TaskRepeatsTable;
  task_steps: TaskStepsTable;
  task_media: TaskMediaTable;
  task_assignments: TaskAssignmentsTable;
  dimona_declarations: DimonaDeclarationsTable;
  devices: DevicesTable;
  device_tokens: DeviceTokensTable;
  device_pairings: DevicePairingsTable;
  api_tokens: ApiTokensTable;
  changes: ChangesTable;
  vendors: VendorsTable;
  supplier_papers: SupplierPapersTable;
  purchase_orders: PurchaseOrdersTable;
  purchase_order_lines: PurchaseOrderLinesTable;
  ingredient_groups: IngredientGroupsTable;
  ingredients: IngredientsTable;
  recipes: RecipesTable;
  images: ImagesTable;
  barcodes: BarcodesTable;
  ingredient_packs: IngredientPacksTable;
  production_plans: ProductionPlansTable;
  production_plan_shares: ProductionPlanSharesTable;
  production_requests: ProductionRequestsTable;
  staff_pins: StaffPinsTable;
  display_slides: DisplaySlidesTable;
  menus: MenusTable;
  menu_fonts: MenuFontsTable;
  menu_font_files: MenuFontFilesTable;
  menu_schedules: MenuSchedulesTable;
  invoices: InvoicesTable;
  invoice_matches: InvoiceMatchesTable;
  recipe_lines: RecipeLinesTable;
  menu_items: MenuItemsTable;
  menu_item_prices: MenuItemPricesTable;
  menu_item_components: MenuItemComponentsTable;
  menu_item_stations: MenuItemStationsTable;
  cookbooks: CookbooksTable;
  partners: PartnersTable;
  partner_deliveries: PartnerDeliveriesTable;
  partner_tokens: PartnerTokensTable;
  partner_orders: PartnerOrdersTable;
  cookbook_recipes: CookbookRecipesTable;
  meal_slots: MealSlotsTable;
  meal_plan_entries: MealPlanEntriesTable;
  temp_points: TempPointsTable;
  temp_readings: TempReadingsTable;
  temp_issues: TempIssuesTable;
  shopping_lists: ShoppingListsTable;
  shopping_list_lines: ShoppingListLinesTable;
  kitchen_orders: KitchenOrdersTable;
  kitchen_order_lines: KitchenOrderLinesTable;
  kitchen_order_notices: KitchenOrderNoticesTable;
  menu_groups: MenuGroupsTable;
  menu_versions: MenuVersionsTable;
  stock_locations: StockLocationsTable;
  stock_items: StockItemsTable;
  stock_levels: StockLevelsTable;
  security_events: SecurityEventsTable;
  sign_in_failures: SignInFailuresTable;
}

/** One security-relevant event (sign-in, lock-out, role change, restore, refusal). Kept 180 days. */
export interface SecurityEventsTable {
  id: string;
  at: number;
  kind: string;
  user_id: string | null;
  /** The company it concerns, when known; shared table, so no row-level policy. */
  company_id: string | null;
  email: string | null;
  ip: string | null;
  /** JSON with more detail, never a password or token. */
  detail: string | null;
}

/** Wrong passwords per account address (lower case); `locked_until` set once there were too many. */
export interface SignInFailuresTable {
  email: string;
  /** The address the wrong passwords came from; "" when unknown, "*" for all addresses together. */
  ip: string;
  failures: number;
  first_at: number;
  locked_until: number | null;
}

/**
 * Tables shared by all companies; everything else must carry company_id.
 * Sign-in tables are Better Auth's (packages/auth): they are needed before a
 * company is chosen. device_tokens and api_tokens carry company_id but are looked up by
 * token, so they have no row-level policy. security_events and sign_in_failures
 * are written at sign-in, before a company is chosen (security_events carries
 * company_id when known; owners and admins read it filtered by company).
 */
export const SHARED_TABLES = [
  "companies",
  "device_tokens",
  "device_pairings",
  "api_tokens",
  "users",
  "sessions",
  "accounts",
  "verifications",
  "memberships",
  "invitations",
  "two_factors",
  "rate_limits",
  "security_events",
  "sign_in_failures",
] as const;

/** Names of tables that belong to one company. */
export type CompanyTable = Exclude<
  { [K in keyof Database]: Database[K] extends { company_id: string } ? K : never }[keyof Database],
  (typeof SHARED_TABLES)[number]
>;
