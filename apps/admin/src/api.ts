import { mayDo, productName, textsOf, serverText, type Say } from "@foodcost/ui";
import en from "./locales/en/api.json";

const t = textsOf("admin", en);
/** Talks to the server. Errors carry the server's plain message and, for form errors, the field. */
export class ApiError extends Error {
  readonly status: number;
  readonly field: string | null;
  /** Better Auth's error code (for example INVALID_PASSWORD), when the sign-in service sent one. */
  readonly code: string | null;
  /** The business asks for two-step sign-in to enter the back office, and this person has none. */
  readonly twoStepNeeded: boolean;
  constructor(status: number, message: string, field: string | null = null, code: string | null = null, twoStepNeeded = false) {
    super(message);
    this.twoStepNeeded = twoStepNeeded;
    this.status = status;
    this.field = field;
    this.code = code;
  }
}

/**
 * Asks the person for their password (the PasswordPrompt on screen); resolves with what they typed,
 * or null when they cancel. `problem` is the reason the last try failed.
 */
export type PasswordAsker = (problem: string | null, how: ReAuthHow) => Promise<string | null>;
/** What the server asks for before the actions that matter: the password, or (a login with none) a fresh provider sign-in. */
export interface ReAuthHow {
  method: "password" | "provider";
  provider: string | null;
  fresh: boolean;
}

/** Sends the person to their provider (Google) to sign in again, and back to this page. Never answers: the page is left. */
export async function signInAgainWith(provider: string): Promise<void> {
  const back = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const res = await api<{ url?: string }>("/auth/sign-in/social", {
    method: "POST",
    body: { provider, callbackURL: back, errorCallbackURL: back },
  });
  if (res.url) window.location.assign(res.url);
}
let askPassword: PasswordAsker | null = null;
export function setPasswordAsker(asker: PasswordAsker | null) {
  askPassword = asker;
}

/** Has the person type their password again (some actions need it within the last 10 minutes). False if they cancel. */
export async function confirmPassword(): Promise<boolean> {
  // If the server cannot say, ask for the password as before.
  const how = await api<ReAuthHow>("/kitchen/confirm-password").catch((): ReAuthHow => ({
    method: "password",
    provider: null,
    fresh: false,
  }));
  if (how.method === "provider" && how.fresh) {
    // No password to type: the sign-in with the provider made a minute ago is the proof.
    await api("/kitchen/confirm-password", { method: "POST", body: { provider: true } });
    return true;
  }
  let problem: string | null = null;
  for (;;) {
    const password = askPassword ? await askPassword(problem, how) : null;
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
    const message =
      data.error !== undefined
        ? serverText(String(data.error), data.say as Say | undefined)
        : String(data.message ?? t("api.somethingWentWrongTryAgain"));
    throw new ApiError(
      res.status,
      message,
      typeof data.field === "string" ? data.field : null,
      typeof data.code === "string" ? data.code : null,
      data.twoStepNeeded === true,
    );
  }
  return data as T;
}

export interface Me {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  companies: { id: string; name: string }[];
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
    /** The live templates per kind (ADR 0050); the apps hand them to `rememberTemplates`. */
    templates?: unknown;
  } | null;
}

/** What a person's roles allow, by what /me said (`rememberAccess` in `@foodcost/ui`); the server's `can()` is what decides. */
/** Who may open the back office at all (ADR 0029); each screen then asks for its own permission. */
export const entersBackOffice = (role: string) =>
  mayDo(role, "backoffice", "enter", () => role === "owner" || role === "admin" || role === "manager");
export const may = (role: string, area: string, action: string) => mayDo(role, area, action, () => role === "owner" || role === "admin");

/** Where a person turns two-step sign-in on for their own account: the phone app. */
export const TWO_STEP_SETUP = "/#account/two-step";

export const errorText = (e: unknown) => (e instanceof Error ? e.message : t("api.somethingWentWrongTryAgain"));

/** Which apps the business uses (ADR 0017): food costing, the Stock app, shift planning and the tasks add-on. */
export interface Apps {
  kitchen: boolean;
  inventory: boolean;
  shifts: boolean;
  tasks: boolean;
  /** The Dimona list in shift planning; a business that does not use it hides it. */
  dimona?: boolean;
  /** Stock, an add-on of food costing. Like the two below, a part the business can switch off; not said = on. */
  stock?: boolean;
  /** Store screens: paired screens, menus on screens, the clock kiosk. */
  screens?: boolean;
  /** Our own till, an add-on of food costing. */
  till?: boolean;
  /** Accounting: the books. Off until a business chooses it, so only `true` means on. */
  accounting?: boolean;
  /** The floor plan and reservations. Not said = on. */
  floor?: boolean;
  /** Quotes for customers. Off until a business chooses it, so only `true` means on. */
  quotes?: boolean;
  /** Price requests to suppliers. Off until a business chooses it, so only `true` means on. */
  requests?: boolean;
  mealplan?: boolean;
  /** Food safety records, an add-on of stock. Not said = on. */
  foodsafety?: boolean;
  /** Guest loyalty. Not said = on. */
  loyalty?: boolean;
  /** Ordering by guests through a page of the business. Off until a business chooses it, so only `true` means on. */
  online?: boolean;
  /** The template editor (ADR 0050, fifth step). Off until a business chooses it, or enters its licence code, so only `true` means on. */
  templates?: boolean;
  /** Equipment rental (RentOut, ADR 0044). Off until a RentOut install says so, so only `true` means on. */
  rental?: boolean;
}
