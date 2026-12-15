import type { Schema } from "./check.ts";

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
    siteId: text(64),
    siteName: text(200),
    receiptAddress: { type: "array", maxItems: 6, items: text(200) },
    receiptLanguage: { type: ["string", "null"], enum: ["nl", "fr", "de", null] },
    cash: { type: "boolean" },
    timeZone: text(64),
    businessDayStartsMinute: { type: "integer", minimum: 0, maximum: 1439 },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    latestMenuVersion: { type: ["integer", "null"], minimum: 1 },
  },
};
