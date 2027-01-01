import type { Schema } from "./check.ts";
import { hookOfferSchema, type HookOffer } from "./hooks.ts";

/**
 * What a till needs to know about the site it stands in: what goes on a receipt and how the day is counted. Foodcost is where these
 * are set; the till reads them at start and now and then. Never a secret.
 */
export interface TillSettings {
  /** The contract version the server speaks. */
  contract: string;
  companyId: string;
  /** The business's legal name. */
  companyName: string;
  /** The business's VAT number as printed on a receipt; null: not filled in yet. */
  vatNumber: string | null;
  /**
   * The establishment unit number of the site (vestigingseenheidsnummer, ten digits, written without dots) that every message
   * to the fiscal data module carries; null: not filled in, or not ten digits. Added in 0.4.0, so a till that reads an older
   * server finds it missing and treats that as null.
   */
  establishmentNumber?: string | null;
  siteId: string;
  /** The trading name printed on receipts. */
  siteName: string;
  /** The establishment's address, one line per entry; empty: not filled in yet. */
  receiptAddress: string[];
  /** Language of the fixed receipt texts; null: not chosen yet. */
  receiptLanguage: "nl" | "fr" | "de" | null;
  /** False: the till offers no cash payment and no money in or out. */
  cash: boolean;
  /** IANA time zone. */
  timeZone: string;
  /** When the business day starts, in minutes after local midnight. */
  businessDayStartsMinute: number;
  /** ISO 4217. */
  currency: string;
  /** The number of the newest published menu version; null: none yet. */
  latestMenuVersion: number | null;
  /**
   * Optional (0.6.0). How the till shows that it is in Training mode: a "band" around the whole screen or a light red "background".
   * A back office choice per site; absent from an older server: the till uses "band".
   */
  trainingDisplay?: "band" | "background";
  /**
   * Optional (0.6.0). How the till screen is arranged, chosen per site by a manager: one of a few presets and the order of the
   * working tabs. Absent from an older server: the till uses `standard` and its own tab order. Presets `compact`, `list` and
   * `wide_ticket` are new in 0.12.0: a hub that does not say it knows 0.12.0 (the `x-till-contract` header of `tillClient`) is
   * answered `standard` instead, because an older hub refuses a preset it does not name.
   */
  layout?: TillLayout;
  /**
   * Optional (0.10.0). Whether the site's till is a registered cash register (a fiscal data module signs its sales). Absent
   * means true, which is what every server before 0.10.0 means. False: the till was enrolled as one that is not registered, for
   * a site with no duty to use one; such a hub is sent no national numbers.
   */
  registered?: boolean;
  /**
   * Optional (0.13.0). The questions this site's till may ask a connected partner program (ask hooks, see `hooks.ts`). Absent or empty:
   * none, and the till shows nothing about partners. Off by default in a till as well: a till that does not know them ignores the list.
   */
  hooks?: HookOffer[];
}
export interface TillLayout {
  preset: "standard" | "ticket_left" | "large_products" | "compact" | "list" | "wide_ticket";
  tabs: ("order" | "tables" | "tickets")[];
  /**
   * Optional (0.15.0). Where the order screen's three regions stand, per width of the screen, from the business's template (the
   * template editor in the back office, Foodcost ADR 0050): the product grid, the ticket and the pay buttons, each as whole cells
   * of a coarse grid of `TILL_GRID_COLUMNS[width]` columns by `TILL_GRID_ROWS` rows, counted from 1. A width left out, or the
   * whole field absent, means the till draws that width as its `preset` always did. Every region is always there and no two
   * overlap; the ticket and the pay buttons are never under `TILL_REGION_MIN[width]`, so a template can never hide the total or
   * the payment. Told only to a hub that says it reads 0.15.0 (the `x-till-contract` header), because an older hub refuses a
   * field of the layout it does not name. How the till draws them is the till's own (never the journal or the fiscal module).
   */
  regions?: Partial<Record<TillScreenWidth, TillRegionPlaces>>;
}
/** The widths of a till screen: a handheld (one column), a tablet (8 columns) and the terminal (12 columns). */
export const TILL_SCREEN_WIDTHS = ["phone", "tablet", "desk"] as const;
export type TillScreenWidth = (typeof TILL_SCREEN_WIDTHS)[number];
export const TILL_GRID_COLUMNS: Record<TillScreenWidth, number> = { phone: 1, tablet: 8, desk: 12 };
export const TILL_GRID_ROWS = 6;
export const TILL_REGIONS = ["products", "ticket", "pay"] as const;
export type TillRegion = (typeof TILL_REGIONS)[number];
/** The smallest each region may be, in cells, per width; Foodcost refuses a template under it. */
export const TILL_REGION_MIN: Record<TillScreenWidth, Record<TillRegion, { span: number; rows: number }>> = {
  phone: { products: { span: 1, rows: 1 }, ticket: { span: 1, rows: 1 }, pay: { span: 1, rows: 1 } },
  tablet: { products: { span: 3, rows: 2 }, ticket: { span: 2, rows: 2 }, pay: { span: 2, rows: 1 } },
  desk: { products: { span: 4, rows: 2 }, ticket: { span: 3, rows: 2 }, pay: { span: 2, rows: 1 } },
};
/** A region's place on the grid: the column it starts in and how many it spans, the row it starts in and how many it spans. */
export interface TillRegionPlace {
  col: number;
  span: number;
  row: number;
  rows: number;
}
export type TillRegionPlaces = Record<TillRegion, TillRegionPlace>;

/**
 * Whether the regions of one width keep the rules a till may count on: whole cells inside that width's grid, every region there,
 * none under its minimum size, no two overlapping. The answer is the faults, in words; empty = fine. Foodcost checks a template the
 * same way before it is saved, so a till sees none of them from Foodcost, but a till reading another server can ask.
 */
export function regionFaults(width: TillScreenWidth, places: TillRegionPlaces): string[] {
  const cols = TILL_GRID_COLUMNS[width];
  const out: string[] = [];
  const whole = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1;
  for (const region of TILL_REGIONS) {
    const p = places[region];
    if (
      !p ||
      !whole(p.col) ||
      !whole(p.span) ||
      !whole(p.row) ||
      !whole(p.rows) ||
      p.col + p.span - 1 > cols ||
      p.row + p.rows - 1 > TILL_GRID_ROWS
    ) {
      out.push(`${region}: not whole cells inside the grid of ${cols} by ${TILL_GRID_ROWS}`);
      continue;
    }
    const min = TILL_REGION_MIN[width][region];
    if (p.span < min.span || p.rows < min.rows) out.push(`${region}: under ${min.span} by ${min.rows} cells`);
  }
  if (out.length > 0) return out;
  for (let i = 0; i < TILL_REGIONS.length; i += 1) {
    for (let j = i + 1; j < TILL_REGIONS.length; j += 1) {
      const a = places[TILL_REGIONS[i]!];
      const b = places[TILL_REGIONS[j]!];
      if (a.col < b.col + b.span && b.col < a.col + a.span && a.row < b.row + b.rows && b.row < a.row + a.rows)
        out.push(`${TILL_REGIONS[i]} and ${TILL_REGIONS[j]} overlap`);
    }
  }
  return out;
}

const text = (max: number): Schema => ({ type: "string", minLength: 1, maxLength: max });
const regionPlacesSchema = (cols: number): Schema => {
  const place: Schema = {
    type: "object",
    additionalProperties: false,
    required: ["col", "span", "row", "rows"],
    properties: {
      col: { type: "integer", minimum: 1, maximum: cols },
      span: { type: "integer", minimum: 1, maximum: cols },
      row: { type: "integer", minimum: 1, maximum: TILL_GRID_ROWS },
      rows: { type: "integer", minimum: 1, maximum: TILL_GRID_ROWS },
    },
  };
  return {
    type: "object",
    additionalProperties: false,
    required: [...TILL_REGIONS],
    properties: { products: place, ticket: place, pay: place },
  };
};

export const tillSettingsSchema: Schema = {
  $id: "https://github.com/JTMWi/foodcost/till-contract/till-settings.json",
  title: "TillSettings",
  type: "object",
  additionalProperties: false,
  required: [
    "contract",
    "companyId",
    "companyName",
    "vatNumber",
    "siteId",
    "siteName",
    "receiptAddress",
    "receiptLanguage",
    "cash",
    "timeZone",
    "businessDayStartsMinute",
    "currency",
    "latestMenuVersion",
  ],
  properties: {
    contract: { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+$" },
    companyId: text(64),
    companyName: text(200),
    vatNumber: { type: ["string", "null"], maxLength: 40 },
    establishmentNumber: { type: ["string", "null"], pattern: "^\\d{10}$" },
    siteId: text(64),
    siteName: text(200),
    receiptAddress: { type: "array", maxItems: 6, items: text(200) },
    receiptLanguage: { type: ["string", "null"], enum: ["nl", "fr", "de", null] },
    cash: { type: "boolean" },
    timeZone: text(64),
    businessDayStartsMinute: { type: "integer", minimum: 0, maximum: 1439 },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    latestMenuVersion: { type: ["integer", "null"], minimum: 1 },
    trainingDisplay: { type: "string", enum: ["band", "background"] },
    registered: { type: "boolean" },
    hooks: { type: "array", maxItems: 20, items: hookOfferSchema },
    layout: {
      type: "object",
      additionalProperties: false,
      required: ["preset", "tabs"],
      properties: {
        preset: { type: "string", enum: ["standard", "ticket_left", "large_products", "compact", "list", "wide_ticket"] },
        tabs: { type: "array", minItems: 1, maxItems: 3, items: { type: "string", enum: ["order", "tables", "tickets"] } },
        regions: {
          type: "object",
          additionalProperties: false,
          properties: { phone: regionPlacesSchema(1), tablet: regionPlacesSchema(8), desk: regionPlacesSchema(12) },
        },
      },
    },
  },
};
