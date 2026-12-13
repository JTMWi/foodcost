/** What a paired screen asks the server (ADR 0029). The screen's token is a cookie the page can't read; nothing here handles it. */
export class Unpaired extends Error {}
export class Offline extends Error {}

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
  if (!res.ok) throw new Offline();
  return (await res.json()) as T;
}

export interface Config {
  name: string;
  mode: "kitchen" | "menu" | "display" | "other" | null;
  siteName: string;
  config: Record<string, unknown>;
  now: number;
}
