/**
 * The messages Foodcost and a till send each other (ADR 0011). MIT-licensed, and on purpose without a single
 * import from the rest of the repository: a till under another licence uses exactly this and nothing more.
 */
export const CONTRACT_VERSION = "0.15.0";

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
  type MenuGroup,
  type MenuPrice,
  type MenuProduct,
  type TimedPrice,
  type MenuStation,
  type MenuVersion,
  type ProductKind,
  type QuantityType,
  type SalesChannel,
  type VatCode,
} from "./menu-version.ts";
export {
  regionFaults,
  TILL_GRID_COLUMNS,
  TILL_GRID_ROWS,
  TILL_REGION_MIN,
  TILL_REGIONS,
  TILL_SCREEN_WIDTHS,
  tillSettingsSchema,
  type TillLayout,
  type TillRegion,
  type TillRegionPlace,
  type TillRegionPlaces,
  type TillScreenWidth,
  type TillSettings,
} from "./settings.ts";
export { tillStaffSchema, type TillStaff, type TillStaffMember } from "./staff.ts";
export { readScaleLabel, SCALE_VALUE_DIGITS, type ScaleLabel, type ScaleLabelFormat } from "./scale-label.ts";
export { localMoment, timedPriceAt } from "./timed-price.ts";
export { giftCardBalanceSchema, sampleGiftCardBalance, type GiftCardBalance } from "./gift-card.ts";
export {
  HOOK_KINDS,
  hookAnswerSchema,
  hookAskSchema,
  hookOfferSchema,
  sampleHookAnswer,
  sampleHookAsk,
  sampleHookOffers,
  unavailableAnswer,
  type HookAnswer,
  type HookAsk,
  type HookKind,
  type HookOffer,
} from "./hooks.ts";
export { kitchenStateSchema, LINE_STATES, type KitchenOrderState, type KitchenState, type LineState } from "./kitchen-state.ts";
export {
  cashCountedSchema,
  cashCountFaults,
  ticketLiveFaults,
  ticketLiveSchema,
  type TicketLive,
  eventSchemas,
  EVENTS_MAX,
  orderChangedSchema,
  orderReleasedSchema,
  orderSentSchema,
  PAYMENT_METHODS,
  saleClosedSchema,
  saleFaults,
  type CashCounted,
  type ClockPunch,
  type EventAnswer,
  type EventBatch,
  type OrderChanged,
  type OrderLine,
  type OrderReleased,
  type OrderSent,
  type PaymentMethod,
  type SaleClosed,
  type SaleLine,
  type TillEvent,
  type TillEventType,
} from "./events.ts";
export {
  sampleCashCounted,
  sampleTicketLive,
  sampleClockIn,
  sampleEventBatch,
  sampleKitchenState,
  sampleMenuVersion,
  sampleOrderChanged,
  sampleOrderReleased,
  sampleOrderSent,
  sampleSaleClosed,
  sampleTillSettings,
  sampleTillStaff,
} from "./samples.ts";
export { tillClient, TillRefused, type Fetch, type Pairing, type PairingState, type TillClient } from "./client.ts";
export { simulateService, type Service, type SimulateOptions } from "./simulate.ts";
