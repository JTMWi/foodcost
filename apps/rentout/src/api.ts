import { mayDo, textsOf, serverText, type Say } from "@foodcost/ui";
import en from "./locales/en/api.json";

const t = textsOf("rentout", en);

/** Talks to the server (the same one as the other apps, so the same sign-in). */
export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** status 0: the server couldn't be reached. */
export async function api<T>(path: string, send?: { method: "POST" | "PUT" | "DELETE"; body?: unknown }): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      credentials: "same-origin",
      ...(send
        ? {
            method: send.method,
            ...(send.body !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(send.body) } : {}),
          }
        : {}),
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
    roles?: string[];
    permissions?: string[];
    currency: string;
    /** The business's look (ADR 0047); handed to `rememberLook`. */
    look?: unknown;
  } | null;
}
export interface Apps {
  rental?: boolean;
}
export interface Overview {
  assets: number;
  bookings: number;
  handoversToday: number;
  returnsToday: number;
  overdue: number;
  requests: number;
  toClose: number;
  damageOpen: number;
}

/** Owners and admins run the business: their last tab is called "Admin", everyone else's "You". Only hides; the server decides. */
export const runsBusiness = (role: string) => mayDo(role, "settings", "write", () => role === "owner" || role === "admin");
export const seesRental = (role: string) => mayDo(role, "rental", "read", () => role === "owner" || role === "admin" || role === "manager");
export const mayWriteRental = (role: string) =>
  mayDo(role, "rental", "write", () => role === "owner" || role === "admin" || role === "manager");
export const mayHandoverRental = (role: string) =>
  mayDo(role, "rental", "handover", () => role === "owner" || role === "admin" || role === "manager");
export const mayPriceRental = (role: string) =>
  mayDo(role, "rental", "price", () => role === "owner" || role === "admin" || role === "manager");

export type Kind = "single" | "quantity";
export type Per = "hour" | "day" | "weekend" | "week";
export const PERIODS: Per[] = ["hour", "day", "weekend", "week"];
export interface Rate {
  per: Per;
  priceCents: number;
  minPeriods: number;
}
export interface Asset {
  id: string;
  siteId: string;
  name: string;
  category: string | null;
  kind: Kind;
  quantity: number;
  serialNumber: string | null;
  bufferMinutes: number;
  note: string | null;
  archivedAt: number | null;
  purchaseValueCents?: number | null;
  replacementValueCents?: number | null;
  rates?: Rate[];
}
export interface Site {
  id: string;
  name: string;
}
export interface Free {
  assetId: string;
  name: string;
  category: string | null;
  kind: Kind;
  siteId: string;
  total: number;
  free: number;
}
export interface Block {
  id: string;
  assetId: string;
  from: number;
  to: number;
  qty: number;
  reason: string | null;
}
export interface Calendar {
  assetId: string;
  total: number;
  timeZone: string;
  days: { day: string; free: number }[];
}

export type Status = "request" | "confirmed" | "out" | "returned" | "closed" | "cancelled";
export interface CustomerLine {
  id: string;
  kind: "person" | "business";
  name: string;
  vatNumber: string | null;
  archivedAt: number | null;
}
export interface CustomerDetails extends CustomerLine {
  email: string | null;
  phone: string | null;
  address: string | null;
  note: string | null;
}
export interface BookingLine {
  id: string;
  number: string;
  customerId: string;
  customerName: string;
  siteId: string;
  from: number;
  to: number;
  status: Status;
  delivery: "pickup" | "delivery";
  items: number;
  /** Only for someone who takes bookings or sets prices. */
  totalCents?: number;
}
export interface BookingItem {
  id: string;
  assetId: string;
  assetName: string;
  qty: number;
  priceCents?: number;
  typed?: boolean;
}
export interface BookingFull extends BookingLine {
  note: string | null;
  deliveryFeeCents?: number;
  lines: BookingItem[];
}
