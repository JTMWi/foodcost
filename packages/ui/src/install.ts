/*
 * What this install is called and which app it opens with (ADR 0017). The same code runs as Foodcost, with
 * food costing in front, and under another name with only shift planning (Shifty) or rental alone (RentOut). The server says which
 * (`GET /api/setup`, set in its .env as PRODUCT_NAME and START_APP); the answer is asked once, before the first
 * screen is drawn, and kept on the device for when there is no signal.
 */
export interface Install {
  productName: string;
  startApp: "kitchen" | "shifts" | "rental" | "stock";
}

const KEPT = "foodcost.install";
let current: Install = { productName: "Foodcost", startApp: "kitchen" };

function parse(raw: unknown): Install | null {
  if (!raw || typeof raw !== "object") return null;
  const { productName, startApp } = raw as Record<string, unknown>;
  if (typeof productName !== "string" || !productName.trim()) return null;
  return {
    productName: productName.trim().slice(0, 40),
    startApp: startApp === "shifts" || startApp === "rental" || startApp === "stock" ? startApp : "kitchen",
  };
}

/** Asks the server; without an answer the last one this device got stands, and "Foodcost" before any. */
export async function loadInstall(): Promise<Install> {
  let found: Install | null;
  try {
    const res = await fetch("/api/setup", { credentials: "same-origin" });
    found = res.ok ? parse(await res.json()) : null;
  } catch {
    found = null;
  }
  try {
    if (found) localStorage.setItem(KEPT, JSON.stringify(found));
    else found = parse(JSON.parse(localStorage.getItem(KEPT) ?? "null"));
  } catch {
    /* private mode: nothing is kept */
  }
  if (found) current = found;
  return current;
}

export const install = (): Install => current;
/** The name on the screens: "Foodcost", "Shifty" or what the server was given. */
export const productName = (): string => current.productName;
/** For tests and the preview page. */
export function setInstall(next: Install): void {
  current = next;
}
