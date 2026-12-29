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
}

const text = (max: number): Schema => ({ type: "string", minLength: 1, maxLength: max });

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
      },
    },
  },
};
