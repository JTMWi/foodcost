/**
 * The messages Foodcost and a till send each other (ADR 0011). MIT-licensed, and on purpose without a single
 * import from the rest of the repository: a till under another licence uses exactly this and nothing more.
 */
export const CONTRACT_VERSION = "0.1.0";

export { fits, problems, type JsonType, type Problem, type Schema } from "./check.ts";
export {
  ALLERGENS,
  menuVersionFaults,
  menuVersionSchema,
  PRODUCT_KINDS,
  QUANTITY_TYPES,
  SALES_CHANNELS,
  VAT_CODES,
  type Allergen,
  type MenuCourse,
  type MenuDepartment,
  type MenuPrice,
  type MenuProduct,
  type MenuStation,
  type MenuVersion,
  type ProductKind,
  type QuantityType,
  type SalesChannel,
  type VatCode,
} from "./menu-version.ts";
export { sampleMenuVersion } from "./samples.ts";
