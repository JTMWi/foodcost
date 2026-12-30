import type { EventAnswer, TillEvent } from "./events.ts";
import type { MenuVersion } from "./menu-version.ts";
import type { GiftCardBalance } from "./gift-card.ts";
import type { HookAnswer, HookAsk } from "./hooks.ts";
import type { KitchenState } from "./kitchen-state.ts";
import type { TillSettings } from "./settings.ts";
import type { TillStaff } from "./staff.ts";
import { CONTRACT_VERSION } from "./index.ts";

/**
 * The till's side of the routes under `/api/till/v1`, as plain calls: what a hub, a test or the simulator uses to talk to Foodcost.
 * It needs nothing but `fetch`, which is handed in so a test can pass the server's own.
 */
export type Fetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<Response>;

/** An answer that was not a yes: the status and what the server said. */
export class TillRefused extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Pairing {
  /** The six characters to type in the back office, under Till. */
  code: string;
  /** Kept by the hub to collect its token; never shown. */
  secret: string;
  contract: string;
}
export type PairingState = { state: "waiting" } | { state: "expired" } | { state: "paired"; token: string };

export interface TillClient {
  /**
   * Asks for a code to show. Needs no token. `registered: false` (0.10.0) says that this hub is a till that is not a registered
   * cash register: Foodcost then keeps the site's fiscal mode as it is and sends the hub no national numbers. Left out: registered.
   */
  pair(options?: { registered?: boolean }): Promise<Pairing>;
  /** Whether the code was typed yet. The token is in the answer exactly once: keep it. */
  poll(secret: string): Promise<PairingState>;
  site(token: string): Promise<TillSettings>;
  /** A published menu version, or null when the site has none (or not that number). */
  menu(token: string, number: number | "latest"): Promise<MenuVersion | null>;
  /** The people who may work on the till. */
  staff(token: string): Promise<TillStaff>;
  /** What is sold out, and how far the kitchen is with the open orders. */
  kitchen(token: string): Promise<KitchenState>;
  /** How much is on a gift card; a code Foodcost does not know answers 404 as a TillRefused. */
  giftCard(token: string, code: string): Promise<GiftCardBalance>;
  /** Asks a connected partner through Foodcost (0.13.0). Never throws for a partner that is late or down: that is `unavailable`. */
  askHook(token: string, ask: HookAsk): Promise<HookAnswer>;
  /** Sends events, oldest first; one answer per event in the same order. */
  send(token: string, events: TillEvent[]): Promise<EventAnswer>;
}

/** `server` is the address people open Foodcost at, such as "https://foodcost.example". */
export function tillClient(server: string, fetcher: Fetch = (url, init) => fetch(url, init)): TillClient {
  const root = `${server.replace(/\/+$/, "")}/api/till/v1`;
  async function call<T>(path: string, init: { method?: string; token?: string; body?: unknown } = {}, missing?: T): Promise<T> {
    const text = init.body === undefined ? undefined : JSON.stringify(init.body);
    const res = await fetcher(`${root}${path}`, {
      method: init.method ?? "GET",
      headers: {
        // Tells the server which contract this till reads, so it never answers with something an older one refuses.
        "x-till-contract": CONTRACT_VERSION,
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        // The length is the bytes, not the characters: a name with an accent is longer than it looks.
        ...(text === undefined
          ? {}
          : { "content-type": "application/json", "content-length": String(new TextEncoder().encode(text).length) }),
      },
      ...(text === undefined ? {} : { body: text }),
    });
    if (res.status === 404 && missing !== undefined) return missing;
    const answer = (await res.json().catch(() => ({}))) as { error?: unknown };
    if (!res.ok) throw new TillRefused(res.status, typeof answer.error === "string" ? answer.error : `The server answered ${res.status}.`);
    return answer as T;
  }
  return {
    pair: (options) =>
      call<Pairing>("/pair", {
        method: "POST",
        ...(options?.registered === undefined ? {} : { body: { registered: options.registered } }),
      }),
    poll: (secret) => call<PairingState>("/pair/poll", { method: "POST", body: { secret } }),
    site: (token) => call<TillSettings>("/site", { token }),
    menu: (token, number) => call<MenuVersion | null>(`/menu/${number}`, { token }, null),
    staff: (token) => call<TillStaff>("/staff", { token }),
    kitchen: (token) => call<KitchenState>("/kitchen", { token }),
    giftCard: (token, code) => call<GiftCardBalance>("/giftcards/check", { method: "POST", token, body: { code } }),
    askHook: (token, ask) => call<HookAnswer>("/hooks/ask", { method: "POST", token, body: ask }),
    send: (token, events) => call<EventAnswer>("/events", { method: "POST", token, body: { events } }),
  };
}
