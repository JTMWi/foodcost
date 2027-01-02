/** What a paired screen asks the server (ADR 0029). The screen's token is a cookie the page can't read; nothing here handles it. */
export class Unpaired extends Error {}
export class Offline extends Error {}
/** The server understood and said no, in words for the person (a rule, a limit). */
export class Refused extends Error {}
/** The business switched store screens off (back office, Apps). The screen is still paired and goes on when they are on again. */
export class SwitchedOff extends Refused {}

export async function ask<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/screen${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: init.body !== undefined ? { "content-type": "application/json" } : {},
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new Offline();
  }
  if (res.status === 401) throw new Unpaired();
  if (res.status === 400 || res.status === 429 || res.status === 403) {
    const said = (await res.json().catch(() => ({}))) as { error?: unknown; appOff?: unknown };
    if (res.status === 403 && said.appOff === "screens") throw new SwitchedOff(typeof said.error === "string" ? said.error : "");
    throw new Refused(typeof said.error === "string" ? said.error : "");
  }
  if (!res.ok) throw new Offline();
  return (await res.json()) as T;
}

export interface Config {
  name: string;
  mode: "kitchen" | "prep" | "menu" | "display" | "clock" | "pictures" | "board" | "other" | null;
  siteName: string;
  config: Record<string, unknown>;
  now: number;
  /** A prep display only: whether there are orders it could help with (food costing is on). */
  canOrders?: boolean;
  /** The business's look (ADR 0047), as /api/me answers it to the apps. */
  look?: unknown;
  /** The business's template for customer screens (ADR 0050), for the wait time screen: its columns and style sheet. */
  template?: unknown;
}
