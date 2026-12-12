import { productName, textsOf } from "@foodcost/ui";
import en from "./locales/en/api.json";

const t = textsOf("web", en);
/** Talks to the server. Errors carry the server's plain message and, for form errors, the field. */
export class ApiError extends Error {
  readonly status: number;
  readonly field: string | null;
  /** Better Auth's error code (for example INVALID_PASSWORD), when the sign-in service sent one. */
  readonly code: string | null;
  constructor(status: number, message: string, field: string | null = null, code: string | null = null) {
    super(message);
    this.status = status;
    this.field = field;
    this.code = code;
  }
}

/**
 * Asks the person for their password (the PasswordPrompt on screen); resolves with what they typed,
 * or null when they cancel. `problem` is the reason the last try failed.
 */
export type PasswordAsker = (problem: string | null) => Promise<string | null>;
let askPassword: PasswordAsker | null = null;
export function setPasswordAsker(asker: PasswordAsker | null) {
  askPassword = asker;
}

/** Has the person type their password again (some actions need it within the last 10 minutes). False if they cancel. */
export async function confirmPassword(): Promise<boolean> {
  let problem: string | null = null;
  for (;;) {
    const password = askPassword ? await askPassword(problem) : null;
    if (password === null) return false;
    try {
      await api("/kitchen/confirm-password", { method: "POST", body: { password } });
      return true;
    } catch (e) {
      if (e instanceof ApiError && e.status === 400) {
        problem = e.message;
        continue;
      }
      throw e;
    }
  }
}

/** Downloads a file that needs the password again (backups): asks for it first when needed. */
export async function downloadWithPassword(href: string): Promise<void> {
  const { recent } = await api<{ recent: boolean }>("/kitchen/confirm-password");
  if (!recent && !(await confirmPassword())) return;
  window.location.assign(href);
}

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown; retried?: boolean; headers?: Record<string, string> } = {},
): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: init.method ?? "GET",
      credentials: "same-origin",
      headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
  } catch {
    throw new ApiError(0, t("api.canTReachTheServerCheck"));
  }
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // Not from foodcost (a proxy's error page, a captive portal): say so instead of a parser error.
    throw new ApiError(res.status, t("api.theServerGaveAnAnswerFoodcost", { product: productName() }));
  }
  if (res.status === 403 && data.reauth === true && !init.retried) {
    // The server wants the password again: ask, then send the same request once more.
    if (await confirmPassword()) return api<T>(path, { ...init, retried: true });
    throw new ApiError(403, t("api.notDoneThisNeedsYourPassword"));
  }
  if (!res.ok) {
    const message = String(data.error ?? data.message ?? t("api.somethingWentWrongTryAgain"));
    throw new ApiError(
      res.status,
      message,
      typeof data.field === "string" ? data.field : null,
      typeof data.code === "string" ? data.code : null,
    );
  }
  return data as T;
}

export interface Me {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  companies: { id: string; name: string }[];
  activeCompany: { id: string; name: string; role: string; currency: string; numberFormat?: string } | null;
}

/** Roles that may see prices and costs; mirrors can(role, "cost", "read") on the server, which is what really decides. */
export const seesCosts = (role: string) => role !== "cook" && role !== "kitchen_help" && role !== "chef";
export const editsPrices = (role: string) => role === "owner" || role === "admin" || role === "manager";
export const editsRecipes = (role: string) => role !== "viewer";
export const editsMenu = editsPrices;
export const setsUpStock = editsPrices;
export const countsStock = editsRecipes;

/** Where to download a cost report. Spreadsheets set to a decimal comma (as in Belgium) want semicolons. */
export function costReportHref(of: "recipes" | "menu"): string {
  const comma = (1.5).toLocaleString().includes(",");
  return `/api/kitchen/reports/costs?of=${of}&format=csv${comma ? "&sep=semicolon" : ""}`;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : t("api.somethingWentWrongTryAgain"));

/** Which apps the business uses (ADR 0017): food costing (this app's four tabs), the inventory app, shift planning. */
export interface Apps {
  kitchen: boolean;
  inventory: boolean;
  shifts: boolean;
  tasks: boolean;
}

/** Owners and admins run the business: their last tab is called "Admin", everyone else's "You". */
export const runsBusiness = (role: string) => role === "owner" || role === "admin";
