import type { Schema } from "./check.ts";

/** Belgian VAT codes as a GKS till sends them: A 21 %, B 12 %, C 6 %, D 0 %, X outside VAT. */
export const VAT_CODES = ["A", "B", "C", "D", "X"] as const;
export type VatCode = (typeof VAT_CODES)[number];
export const SALES_CHANNELS = ["dine_in", "takeaway", "delivery"] as const;
export type SalesChannel = (typeof SALES_CHANNELS)[number];
/** What one unit sold is: a piece, or a weight or volume keyed in at the till. */
export const QUANTITY_TYPES = ["piece", "weight_g", "volume_ml"] as const;
export type QuantityType = (typeof QUANTITY_TYPES)[number];
export const PRODUCT_KINDS = ["dish", "voucher_multi", "voucher_single", "deposit", "other"] as const;
export type ProductKind = (typeof PRODUCT_KINDS)[number];
/** The 14 allergens of EU regulation 1169/2011, by the names Foodcost uses. */
export const ALLERGENS = [
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "peanuts",
  "soy",
  "milk",
  "nuts",
  "celery",
  "mustard",
  "sesame",
  "sulphites",
  "lupin",
  "molluscs",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export interface MenuDepartment {
  id: string;
  /** The short code a till reports sales under. */
  code: string;
  name: string;
}
export interface MenuCourse {
  id: string;
  name: string;
}
export interface MenuStation {
  id: string;
  name: string;
}
export interface MenuPrice {
  channel: SalesChannel;
  /** What the guest pays for one unit, VAT included. 0 for a product whose price is typed at the till. */
  priceCents: number;
  vatCode: VatCode;
}
export interface MenuProduct {
  /** Foodcost's id of the dish; sales and orders name it. */
  id: string;
  /** The number the till knows the product by. Never given to another product. */
  code: string;
  name: string;
  kind: ProductKind;
  departmentId: string;
  /** The heading it is listed under on a menu; null: none. */
  category: string | null;
  quantityType: QuantityType;
  /** True: the price is typed at the till. */
  openPrice: boolean;
  /** Written for guests; null: none. */
  description: string | null;
  /** The course it is served in, an id from `courses`; null: none said. */
  course: string | null;
  /** The kitchen station that makes it at this site, an id from `stations`; null: every kitchen display shows it. */
  stationId: string | null;
  /** Minutes from accepting the order to the plate; null: not said. */
  plateMinutes: number | null;
  allergens: {
    /** False while an ingredient was never checked: say "ask the kitchen", never "free of". */
    known: boolean;
    contains: Allergen[];
    mayContain: Allergen[];
  };
  /** At least one; at most one per channel. */
  prices: MenuPrice[];
}

/**
 * The menu of one site as a till imports it. A published version never changes: a new menu is the next number.
 * It holds what a till sells and prints and what a server may tell a guest; never a cost, a margin or a supplier.
 */
export interface MenuVersion {
  /** The contract version this was written in. */
  contract: string;
  siteId: string;
  /** 1, 2, 3, ... per site. */
  number: number;
  /** Epoch milliseconds. */
  publishedAt: number;
  /** ISO 4217. */
  currency: string;
  departments: MenuDepartment[];
  /** In serving order. */
  courses: MenuCourse[];
  stations: MenuStation[];
  products: MenuProduct[];
}

const text = (max: number): Schema => ({ type: "string", minLength: 1, maxLength: max });
const textOrNull = (max: number): Schema => ({ type: ["string", "null"], maxLength: max });
const named: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "name"],
  properties: { id: text(64), name: text(200) },
};
const allergenList: Schema = { type: "array", maxItems: 14, items: { type: "string", enum: ALLERGENS } };

export const menuVersionSchema: Schema = {
  $id: "https://github.com/JTMWi/foodcost/till-contract/menu-version.json",
  title: "MenuVersion",
  type: "object",
  additionalProperties: false,
  required: ["contract", "siteId", "number", "publishedAt", "currency", "departments", "courses", "stations", "products"],
  properties: {
    contract: { type: "string", pattern: "^\\d+\\.\\d+\\.\\d+$" },
    siteId: text(64),
    number: { type: "integer", minimum: 1 },
    publishedAt: { type: "integer", minimum: 0 },
    currency: { type: "string", pattern: "^[A-Z]{3}$" },
    departments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "code", "name"],
        properties: { id: text(64), code: text(20), name: text(200) },
      },
    },
    courses: { type: "array", items: named },
    stations: { type: "array", items: named },
    products: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: [
          "id",
          "code",
          "name",
          "kind",
          "departmentId",
          "category",
          "quantityType",
          "openPrice",
          "description",
          "course",
          "stationId",
          "plateMinutes",
          "allergens",
          "prices",
        ],
        properties: {
          id: text(64),
          code: text(40),
          name: text(200),
          kind: { type: "string", enum: PRODUCT_KINDS },
          departmentId: text(64),
          category: textOrNull(200),
          quantityType: { type: "string", enum: QUANTITY_TYPES },
          openPrice: { type: "boolean" },
          description: textOrNull(2000),
          course: textOrNull(64),
          stationId: textOrNull(64),
          plateMinutes: { type: ["integer", "null"], minimum: 0, maximum: 240 },
          allergens: {
            type: "object",
            additionalProperties: false,
            required: ["known", "contains", "mayContain"],
            properties: { known: { type: "boolean" }, contains: allergenList, mayContain: allergenList },
          },
          prices: {
            type: "array",
            minItems: 1,
            maxItems: 3,
            items: {
              type: "object",
              additionalProperties: false,
              required: ["channel", "priceCents", "vatCode"],
              properties: {
                channel: { type: "string", enum: SALES_CHANNELS },
                priceCents: { type: "integer", minimum: 0 },
                vatCode: { type: "string", enum: VAT_CODES },
              },
            },
          },
        },
      },
    },
  },
};

/** What a schema can't say: ids that must be unique or must point at something in the same version. */
export function menuVersionFaults(v: MenuVersion): string[] {
  const out: string[] = [];
  const twice = (what: string, values: string[]) => {
    const seen = new Set<string>();
    for (const x of values) {
      if (seen.has(x)) out.push(`${what} "${x}" is in the version twice`);
      seen.add(x);
    }
  };
  twice(
    "Product id",
    v.products.map((p) => p.id),
  );
  twice(
    "Product code",
    v.products.map((p) => p.code),
  );
  twice(
    "Department id",
    v.departments.map((d) => d.id),
  );
  twice(
    "Department code",
    v.departments.map((d) => d.code),
  );
  const departments = new Set(v.departments.map((d) => d.id));
  const courses = new Set(v.courses.map((c) => c.id));
  const stations = new Set(v.stations.map((s) => s.id));
  for (const p of v.products) {
    if (!departments.has(p.departmentId)) out.push(`Product ${p.code} names a department that is not in the version`);
    if (p.course !== null && !courses.has(p.course)) out.push(`Product ${p.code} names a course that is not in the version`);
    if (p.stationId !== null && !stations.has(p.stationId)) out.push(`Product ${p.code} names a station that is not in the version`);
    twice(
      `Product ${p.code}: the price for`,
      p.prices.map((x) => x.channel),
    );
  }
  return out;
}
