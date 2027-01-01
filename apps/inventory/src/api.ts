import { mayDo, textsOf, serverText, type Say } from "@foodcost/ui";
import en from "./locales/en/api.json";

const t = textsOf("inventory", en);
/** Talks to the server (the same one as the phone app, so the same sign-in). */
export class ApiError extends Error {
  readonly status: number;
  readonly field: string | null;
  constructor(status: number, message: string, field: string | null = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

/** status 0: the server couldn't be reached (no signal). */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: init.body !== undefined ? { "content-type": "application/json" } : {},
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new ApiError(0, t("api.noConnectionToTheServerRight"));
  }
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    throw new ApiError(res.status || 0, t("api.noConnectionToTheServerRight"));
  }
  if (!res.ok)
    throw new ApiError(
      res.status,
      data.error !== undefined ? serverText(String(data.error), data.say as Say | undefined) : t("api.somethingWentWrongTryAgain"),
      typeof data.field === "string" ? data.field : null,
    );
  return data as T;
}

export interface Me {
  user: { id: string; name: string };
  activeCompany: {
    id: string;
    name: string;
    /** What the membership holds: one role, or several with commas between (ADR 0027). */
    role: string;
    /** The roles one by one, and every switch they give, as the server worked it out. */
    roles?: string[];
    permissions?: string[];
    plan?: { all: boolean; positions: string[]; sites: string[] };
    currency: string;
    numberFormat?: string;
    /** The business's look (ADR 0047); the apps hand it to `rememberLook`. */
    look?: unknown;
    /** The live templates per kind of screen (ADR 0050); the apps hand them to `rememberTemplates`. */
    templates?: unknown;
  } | null;
}

export interface StockItem {
  id: string;
  ingredientId: string;
  name: string;
  unit: string;
  minQty: number | null;
  parQty: number | null;
  step: number;
  packName: string | null;
  packSize: number | null;
  supply: boolean;
  /** One glass or measure in `unit`, what is lost to foam and dregs, and the whole drinks the total makes; null where not set. */
  servingSize?: number | null;
  lossPercent?: number | null;
  drinks?: number | null;
  /** The places whose last count was a guess (an open bottle by eye). */
  estimatedIn?: string[];
  /** Made here from a recipe: the whole servings the total still is, rounded down. */
  servings?: number | null;
  levels: Record<string, number>;
  /** Where the item stands in the order each place is walked (0 first); only where one was set. */
  shelf?: Record<string, number>;
  total: number;
  low: boolean;
  countedAt: number | null;
  valueCents?: number | null;
}
export interface StockView {
  site: { id: string; name: string };
  locations: { id: string; name: string }[];
  items: StockItem[];
  valueCents?: number;
  unpriced?: number;
}

export interface StocktakeHead {
  id: string;
  siteId: string;
  startedAt: number;
  startedBy: string | null;
  note: string | null;
  status: "open" | "finished" | "cancelled";
  endedAt: number | null;
  endedBy: string | null;
}
export interface StocktakeView extends StocktakeHead {
  site: { id: string; name: string };
  places: number;
  counted: number;
  counts: {
    itemId: string;
    locationId: string;
    qty: number;
    packs: number | null;
    open?: number | null;
    estimated?: boolean;
    at: number;
    by: string | null;
  }[];
  items: {
    itemId: string;
    name: string;
    unit: string;
    expected: number;
    found: number;
    difference: number;
    foundCents?: number | null;
    differenceCents?: number | null;
  }[];
  notCounted: { itemId: string; name: string; locationId: string; location: string }[];
  valueCents?: number;
  differenceCents?: number;
  unpriced?: number;
}

export interface Barcode {
  code: string;
  ingredientId: string;
  ingredient: string;
  /** One scan stands for this much (the pack the code is on); absent in answers kept before codes knew their pack. */
  packQty?: number | null;
  packUnit?: string | null;
}

/** What /me said the person's roles allow (`rememberAccess`), else a guess from the role name; the server's can() decides. */
export const countsStock = (role: string) => mayDo(role, "stock", "count", () => role !== "viewer");
export const setsUpStock = (role: string) =>
  mayDo(role, "stock", "setup", () => role === "owner" || role === "admin" || role === "manager");
export const seesNumbers = (role: string) =>
  mayDo(role, "price", "read", () => role === "owner" || role === "admin" || role === "manager" || role === "viewer");

export interface SuggestedLine {
  ingredientId: string;
  itemId: string;
  name: string;
  sku: string | null;
  unit: string;
  total: number;
  onOrder: number;
  minQty: number | null;
  parQty: number | null;
  need: number;
  packs: number;
  packQty: number;
  packUnit: string;
  packLabel: string;
  packPriceCents?: number | null;
  /** All the packs to order (several when the ingredient is sold in several sizes), largest first. */
  picks: SuggestedPick[];
  /** What the packs hold beyond the need. */
  over: number;
  /** Why the line is here: low stock, planned production, or both (`lowQty` and `productionQty` add up to `need`). */
  kind: "low_stock" | "production" | "both";
  lowQty: number;
  productionQty: number;
  /** The plans that take it, soonest first; `qty` is what one takes, in the stock unit. */
  plans: { id: string; recipeId: string; recipeName: string; day: string; servings: number; qty: number; overdue: boolean }[];
  /** The day the first plan needs it; the day to order by when the supplier's lead time is known; true when that day has passed. */
  neededBy: string | null;
  orderBy: string | null;
  late: boolean;
}
export interface SuggestedPick {
  packs: number;
  packQty: number;
  packUnit: string;
  packLabel: string;
  packPriceCents?: number | null;
}
export interface Suggestion {
  vendorId: string | null;
  vendorName: string;
  leadTimeDays: number | null;
  lines: SuggestedLine[];
  totalCents?: number;
}
export interface OrderLine {
  id: string;
  ingredientId: string;
  name: string;
  sku: string | null;
  packs: number;
  packQty: number;
  packUnit: string;
  receivedPacks: number;
  packPriceCents?: number | null;
}
export interface TopUp {
  ingredientId: string;
  name: string;
  packQty: number;
  packUnit: string;
  packPriceCents: number;
  reason: "low" | "keeps";
  shelfLifeDays: number | null;
}
export interface OrderAdvice {
  totalCents: number;
  conditions: {
    minOrderCents: number | null;
    deliveryCostCents: number | null;
    freeDeliveryCents: number | null;
    deliveryDays: string[];
    orderDeadline: string | null;
    orderDaysBefore?: number | null;
    orderByTime?: string | null;
    paymentDays: number | null;
  };
  underMinimumCents: number | null;
  toFreeDeliveryCents: number | null;
  topUps: TopUp[];
  /** The last moment to send this order for the supplier's next delivery, on the business's clock. */
  deadline?: { at: number; orderDay: string; time: string | null; deliveryDay: string; today: boolean } | null;
}
export interface Order {
  id: string;
  siteId: string;
  vendorId: string | null;
  vendorName: string;
  status: "draft" | "ordered" | "received" | "cancelled";
  note: string | null;
  sentVia: string | null;
  createdAt: number;
  orderedAt: number | null;
  closedAt: number | null;
  lines: OrderLine[];
  totalCents?: number;
  /** On a draft: production plans changed after it was made. */
  plansChanged?: boolean;
  /** On a draft with a supplier, for whoever sees prices: what the supplier's delivery conditions say about the saved order. */
  advice?: OrderAdvice;
  siteName?: string;
  /** The orders of other sites that go out with this one as one order to the supplier. */
  together?: (Order & { siteName: string })[];
  /** On a draft with a supplier: where its orders are mailed, when an address is saved. */
  vendorEmail?: string | null;
  /** On a draft: drafts for the same supplier at other sites that could go out with it. */
  canJoin?: { id: string; siteId: string; siteName: string; lines: number }[];
}
/** What open plans take that the suggestions cannot count (GET /kitchen/stock/orders/plan-notes). */
export interface PlanNoteIssuePlan {
  id: string;
  recipeName: string;
  day: string;
  servings: number;
  overdue: boolean;
}
export interface PlanNotes {
  notCounted: {
    ingredientId: string;
    name: string;
    vendorName: string | null;
    amounts: { qty: number; unit: string }[];
    plans: PlanNoteIssuePlan[];
  }[];
  prepShort: { ingredientId: string; name: string; unit: string; have: number; need: number; short: number; plans: PlanNoteIssuePlan[] }[];
}
