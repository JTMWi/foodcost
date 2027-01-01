import type { CashCounted, ClockPunch, EventBatch, OrderChanged, OrderReleased, OrderSent, SaleClosed, TicketLive } from "./events.ts";
import { sampleHookOffers } from "./hooks.ts";
import type { KitchenState } from "./kitchen-state.ts";
import type { MenuVersion } from "./menu-version.ts";
import type { TillSettings } from "./settings.ts";
import type { TillStaff } from "./staff.ts";

/** One sample per message. Both sides test against these; the product codes are those of the official GKS test restaurant's style. */
export const sampleMenuVersion: MenuVersion = {
  contract: "0.15.0",
  siteId: "site-1",
  number: 3,
  publishedAt: 1_765_780_000_000,
  currency: "EUR",
  menuGroups: [
    { id: "grp-food", code: "1", name: "Food" },
    { id: "grp-drinks", code: "2", name: "Drinks" },
  ],
  courses: [
    { id: "starter", name: "Starter" },
    { id: "main", name: "Main course" },
  ],
  stations: [{ id: "st-grill", name: "Grill" }],
  products: [
    {
      id: "dish-steak",
      code: "10006",
      name: "Steak with fries",
      kind: "dish",
      menuGroupId: "grp-food",
      category: "Mains",
      quantityType: "piece",
      openPrice: false,
      description: "Belgian white-blue, hand-cut fries",
      course: "main",
      stationId: "st-grill",
      plateMinutes: 14,
      allergens: { known: true, contains: ["milk", "mustard"], mayContain: ["celery"] },
      prices: [
        { channel: "dine_in", priceCents: 2600, vatCode: "B" },
        { channel: "takeaway", priceCents: 2400, vatCode: "C" },
      ],
    },
    {
      id: "dish-water",
      code: "20001",
      name: "Still water 50 cl",
      kind: "dish",
      menuGroupId: "grp-drinks",
      category: "Drinks",
      quantityType: "piece",
      openPrice: false,
      description: null,
      course: null,
      stationId: null,
      plateMinutes: null,
      allergens: { known: true, contains: [], mayContain: [] },
      prices: [{ channel: "dine_in", priceCents: 450, vatCode: "A" }],
      timedPrices: [
        {
          id: "happy",
          label: "Happy hour",
          channel: "dine_in",
          days: [5, 6, 7],
          fromMinute: 1020,
          untilMinute: 1140,
          priceCents: 300,
          vatCode: "A",
        },
      ],
    },
    {
      id: "dish-of-the-day",
      code: "10099",
      name: "Dish of the day",
      kind: "dish",
      menuGroupId: "grp-food",
      category: "Mains",
      quantityType: "piece",
      openPrice: true,
      description: null,
      course: "main",
      stationId: null,
      plateMinutes: null,
      allergens: { known: false, contains: [], mayContain: [] },
      prices: [{ channel: "dine_in", priceCents: 0, vatCode: "B" }],
    },
  ],
};

export const sampleTillSettings: TillSettings = {
  contract: "0.15.0",
  companyId: "company-1",
  companyName: "Bistro BV",
  vatNumber: "BE0123456749",
  establishmentNumber: "2000000042",
  siteId: "site-1",
  siteName: "Bistro",
  receiptAddress: ["Grote Markt 1", "1000 Brussel"],
  receiptLanguage: "nl",
  cash: true,
  timeZone: "Europe/Brussels",
  businessDayStartsMinute: 300,
  currency: "EUR",
  latestMenuVersion: 3,
  trainingDisplay: "band",
  layout: {
    preset: "standard",
    tabs: ["order", "tables", "tickets"],
    regions: {
      desk: {
        products: { col: 1, span: 8, row: 1, rows: 6 },
        ticket: { col: 9, span: 4, row: 1, rows: 5 },
        pay: { col: 9, span: 4, row: 6, rows: 1 },
      },
    },
  },
  hooks: sampleHookOffers,
};

export const sampleOrderSent: OrderSent = {
  eventId: "0b0e6a52-0001-4000-8000-000000000001",
  type: "order.sent",
  at: 1_765_781_000_000,
  training: false,
  orderId: "0b0e6a52-0002-4000-8000-000000000001",
  label: "Table 4",
  note: null,
  lines: [{ lineId: "0b0e6a52-0003-4000-8000-000000000001", productId: "dish-steak", quantity: 2, note: "one rare" }],
};

export const sampleOrderChanged: OrderChanged = {
  eventId: "0b0e6a52-0001-4000-8000-000000000002",
  type: "order.changed",
  at: 1_765_781_060_000,
  training: false,
  orderId: "0b0e6a52-0002-4000-8000-000000000001",
  lines: [{ lineId: "0b0e6a52-0003-4000-8000-000000000001", quantity: 1 }],
};

/** A round for table 9, sent earlier with `readyAt`, is started now. */
export const sampleOrderReleased: OrderReleased = {
  eventId: "0b0e6a52-0001-4000-8000-000000000006",
  type: "order.released",
  at: 1_765_781_100_000,
  training: false,
  orderId: "0b0e6a52-0002-4000-8000-000000000002",
};

/** Table 4 pays: one steak that went through the kitchen and a water that did not. */
export const sampleSaleClosed: SaleClosed = {
  eventId: "0b0e6a52-0001-4000-8000-000000000003",
  type: "sale.closed",
  at: 1_765_784_000_000,
  training: false,
  saleId: "0b0e6a52-0004-4000-8000-000000000001",
  kind: "sale",
  refundOf: null,
  ticketNumber: "1042",
  businessDate: "2026-12-15",
  channel: "dine_in",
  terminalId: "T1",
  staffId: "staff-1",
  lines: [
    {
      lineId: "0b0e6a52-0005-4000-8000-000000000001",
      productId: "dish-steak",
      code: "10006",
      name: "Steak with fries",
      quantity: 1,
      totalCents: 2600,
      vatCode: "B",
      orderLineId: "0b0e6a52-0003-4000-8000-000000000001",
    },
    {
      lineId: "0b0e6a52-0005-4000-8000-000000000002",
      productId: "dish-water",
      code: "20001",
      name: "Still water 50 cl",
      quantity: 2,
      totalCents: 900,
      vatCode: "A",
      orderLineId: null,
    },
  ],
  totalCents: 3500,
  payments: [{ method: "card", amountCents: 3500 }],
};

export const sampleClockIn: ClockPunch = {
  eventId: "0b0e6a52-0001-4000-8000-000000000004",
  type: "clock.in",
  at: 1_765_780_000_000,
  training: false,
  staffId: "staff-1",
};
export const sampleClockOut: ClockPunch = {
  ...sampleClockIn,
  eventId: "0b0e6a52-0001-4000-8000-000000000005",
  type: "clock.out",
  at: 1_765_800_000_000,
};

/** The cash was counted at close: 5.00 short. */
export const sampleCashCounted: CashCounted = {
  eventId: "0b0e6a52-0001-4000-8000-000000000006",
  type: "cash.counted",
  at: 1_765_801_000_000,
  training: false,
  countId: "0b0e6a52-0006-4000-8000-000000000001",
  businessDate: "2026-12-15",
  terminalId: "T1",
  staffId: "staff-1",
  expectedCents: 24_500,
  countedCents: 24_000,
  differenceCents: -500,
  leftInDrawerCents: 15_000,
  note: "Change given wrongly at table 4",
};

/** A line was added to a sale that is still open at the till. */
export const sampleTicketLive: TicketLive = {
  eventId: "0b0e6a52-0001-4000-8000-000000000008",
  type: "ticket.live",
  at: 1_765_780_900_000,
  training: false,
  ticketId: "0b0e6a52-0002-4000-8000-000000000008",
  what: "line_added",
  productId: "dish-steak",
  quantity: 1,
};

export const sampleEventBatch: EventBatch = {
  events: [
    sampleClockIn,
    sampleOrderSent,
    sampleOrderChanged,
    sampleOrderReleased,
    sampleTicketLive,
    sampleSaleClosed,
    sampleClockOut,
    sampleCashCounted,
  ],
};

/** The second person's number is not sent: not filled in, or this till may not receive it. The first is a made-up number that passes the check. */
export const sampleTillStaff: TillStaff = {
  staff: [
    { staffId: "staff-1", name: "An", nationalNumber: "85073003328", manager: true },
    { staffId: "staff-2", name: "Bram", nationalNumber: null, manager: false },
  ],
};

export const sampleKitchenState: KitchenState = {
  at: 1_765_781_600_000,
  soldOut: ["dish-soup"],
  orders: [
    {
      orderId: "0b0e6a52-0002-4000-8000-000000000001",
      closed: false,
      lines: [{ lineId: "0b0e6a52-0003-4000-8000-000000000001", state: "accepted", extraMinutes: 5 }],
    },
  ],
};
