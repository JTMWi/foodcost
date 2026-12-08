/**
 * The one shape every till connection takes (ports and adapters). Lightspeed,
 * Odoo, SumUp, Unipage and a future till of our own each get an adapter that
 * implements TillAdapter; the rest of the app only talks to this interface.
 * No adapter is built yet: this fixes the contract so the menu, stock and
 * kitchen-display modules are designed against it. See ADR 0006.
 */

/** Belgian VAT rate codes as tills and GKS 2.0 use them: A 21%, B 12%, C 6%, D 0%, X exempt/outside scope. */
export type VatCode = "A" | "B" | "C" | "D" | "X";
export type SalesChannel = "dine_in" | "takeaway" | "delivery";
/** How an item is counted: per piece, or by weight or volume. */
export type QuantityType = "piece" | "weight_g" | "volume_ml";

export interface ChannelPrice {
  channel: SalesChannel;
  /** Integer cents, tax included or not as the company states. */
  priceCents: number;
  vatCode: VatCode;
}

/** A sellable item as we hand it to a till. */
export interface CatalogItem {
  /** Our stable id; never reused, so sales can always be traced back. */
  productId: string;
  name: string;
  /** Till department / category (e.g. "Drinks", "Mains"). */
  departmentId: string;
  quantityType: QuantityType;
  prices: ChannelPrice[];
  /** Kitchen station that prepares it, for the kitchen display. */
  stationId: string | null;
  /** Menu deals and combos: parts with their share of the price, so VAT can be split per rate. */
  components?: { productId: string; quantity: number; priceShareCents: number; vatCode: VatCode }[];
  active: boolean;
}

/** Our product id and the till's own id for it. */
export interface ProductMapping {
  productId: string;
  tillProductId: string;
}

export interface SaleLine {
  tillProductId: string;
  /** Filled in by the adapter from the mapping; null when the till sells something we don't know. */
  productId: string | null;
  quantity: number;
  unitPriceCents: number;
  vatCode: VatCode;
  /** Modifiers chosen at the till, e.g. "no onion", as the till names them. */
  modifiers: string[];
}

export interface Sale {
  /** The till's id for the ticket; with tillId it makes retries safe. */
  tillSaleId: string;
  tillId: string;
  siteId: string;
  channel: SalesChannel;
  /** When it happened (epoch ms) and the business day the till booked it on. */
  at: number;
  businessDate: string;
  lines: SaleLine[];
  totalCents: number;
  /** Training-mode tickets must never count in sales, stock or fiscal data. */
  training: boolean;
  /** Staff member at the till, when the till reports one (our staff id after mapping). */
  staffId: string | null;
}

export interface FiredOrder {
  tillOrderId: string;
  tillId: string;
  siteId: string;
  at: number;
  table: string | null;
  lines: SaleLine[];
  training: boolean;
}

export interface TillCapabilities {
  /** Can we push items and prices to the till, or is the till's own list the master? */
  pushCatalog: boolean;
  /** Does the till tell us when an order is sent to the kitchen (needed for a live KDS)? */
  liveOrders: boolean;
  /** Does it report sales as they happen (webhook) or only by polling? */
  saleWebhooks: boolean;
}

export interface TillAdapter {
  readonly name: string;
  readonly capabilities: TillCapabilities;
  /** Sends items and prices; returns the till's ids for new items. */
  pushCatalog(items: CatalogItem[]): Promise<ProductMapping[]>;
  /** Sales closed since a cursor (the adapter's own bookmark); for tills without webhooks and for catch-up. */
  pullSales(cursor: string | null): Promise<{ sales: Sale[]; cursor: string }>;
  /** Live feeds, where the till supports them. Return a function that stops listening. */
  onSale?(handler: (sale: Sale) => Promise<void>): () => void;
  onOrderFired?(handler: (order: FiredOrder) => Promise<void>): () => void;
}

/** Fills productId on every line from the mapping; unknown till products stay null so they can be flagged. */
export function mapLines(lines: Omit<SaleLine, "productId">[], mappings: ProductMapping[]): SaleLine[] {
  const byTill = new Map(mappings.map((m) => [m.tillProductId, m.productId]));
  return lines.map((l) => ({ ...l, productId: byTill.get(l.tillProductId) ?? null }));
}

/** Sales that should move stock and count in reports: training tickets are left out. */
export function countableSales(sales: Sale[]): Sale[] {
  return sales.filter((s) => !s.training);
}
