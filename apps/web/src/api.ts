import { mayDo, productName, textsOf, serverText, type Say } from "@foodcost/ui";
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
    );
  }
  return data as T;
}

export interface Me {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  companies: { id: string; name: string }[];
  /** Sent only for someone in no business: true for the person who starts a new install, who makes the first business. */
  mayCreateCompany?: boolean;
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

/**
 * What a person's roles allow, by what /me said (`rememberAccess` in `@foodcost/ui`); the server's `can()` is what decides.
 * Before /me has answered, and in screen tests, the guess from the role name is used.
 */
export const seesCosts = (role: string) => mayDo(role, "cost", "read", () => role !== "cook" && role !== "kitchen_help" && role !== "chef");
/** Who gets what ingredients cost at all: without it the server sends no price, and the list shows none (not "no price yet"). */
export const seesPrices = (role: string) =>
  mayDo(role, "price", "read", () => role !== "cook" && role !== "kitchen_help" && role !== "chef");
/** Who may download reports (the allergen file among them). */
export const readsReports = (role: string) =>
  mayDo(role, "report", "read", () => role !== "cook" && role !== "kitchen_help" && role !== "chef");
export const editsPrices = (role: string) =>
  mayDo(role, "price", "write", () => role === "owner" || role === "admin" || role === "manager");
/** May say an ingredient contains none (ADR 0028); the server decides, this only shows or hides the button. */
export const confirmsAllergens = (role: string) =>
  mayDo(role, "allergen", "confirm", () => role === "owner" || role === "admin" || role === "manager");
/** Makes and arranges cookbooks: owners, admins, managers and chefs; cooks only read them. */
/** Who plans meals (`mealplan write`); the server decides, this shows the buttons. */
export const plansMeals = (role: string) =>
  mayDo(role, "mealplan", "write", () => role === "owner" || role === "admin" || role === "manager");
export const organizesCookbooks = (role: string) =>
  mayDo(role, "recipe", "organize", () => role === "owner" || role === "admin" || role === "manager" || role === "chef");
export const editsRecipes = (role: string) => mayDo(role, "recipe", "write", () => role !== "viewer");
/** Makes a screen menu from picked dishes: the back office menus need `device write`. */
export const makesScreenMenus = (role: string) =>
  mayDo(role, "device", "write", () => role === "owner" || role === "admin" || role === "manager");
export const editsMenu = (role: string) => mayDo(role, "menu", "write", () => editsPricesGuess(role));
/**
 * The parts this business uses (ADR 0034), kept when the app loads them so that every helper below follows the switches:
 * with stock off nobody "counts stock" here, whatever their role allows. Not said means on.
 */
let parts: Apps | null = null;
export const setParts = (apps: Apps | null) => {
  parts = apps;
};
export const stockOn = () => parts?.stock !== false;
export const setsUpStock = (role: string) => stockOn() && mayDo(role, "stock", "setup", () => editsPricesGuess(role));
/** Who may plan production: the people who order, or who give tasks. */
export const plansProduction = (role: string) =>
  stockOn() && (mayDo(role, "stock", "setup", () => editsPricesGuess(role)) || mayDo(role, "task", "write", () => editsPricesGuess(role)));
/** Who may give tasks to people. */
export const givesTasks = (role: string) => mayDo(role, "task", "write", () => editsPricesGuess(role));
export const countsStock = (role: string) => stockOn() && mayDo(role, "stock", "count", () => role !== "viewer");
export const takesLoyalty = (role: string) =>
  mayDo(role, "loyalty", "redeem", () => role === "owner" || role === "admin" || role === "manager");
export const seesOrders = (role: string) => mayDo(role, "order", "read", () => role !== "viewer");
/** May book an order for the kitchen (a table or a name and its dishes, no prices). */
export const booksOrders = (role: string) => mayDo(role, "order", "book", () => role !== "viewer");
/** Sites whose orders are taken at our registered till (answer of `GET /kitchen/orders/at-till`); an answer that fails hides nothing. */
export interface AtTill {
  siteIds: string[];
  all: boolean;
}
export const noTillSites: AtTill = { siteIds: [], all: false };
export const sendsBack = (role: string) => mayDo(role, "order", "sendback", () => role !== "viewer");
const editsPricesGuess = (role: string) => role === "owner" || role === "admin" || role === "manager";

/** Where to download a cost report. Spreadsheets set to a decimal comma (as in Belgium) want semicolons. */
export function costReportHref(of: "recipes" | "menu", cookbook?: string): string {
  const comma = (1.5).toLocaleString().includes(",");
  // A recipe report may be of one cookbook (its id, or "none" for the recipes on no cookbook).
  const book = of === "recipes" && cookbook && cookbook !== "all" ? `&cookbook=${encodeURIComponent(cookbook)}` : "";
  return `/api/kitchen/reports/costs?of=${of}&format=csv${book}${comma ? "&sep=semicolon" : ""}`;
}

export const errorText = (e: unknown) => (e instanceof Error ? e.message : t("api.somethingWentWrongTryAgain"));

/** Which apps the business uses (ADR 0017): food costing (this app's four tabs), the inventory app, shift planning. */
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
  /** Guest loyalty cards; not said = on. */
  loyalty?: boolean;
  /** Equipment rental (RentOut); only an install made for it has it on. */
  rental?: boolean;
  /** The meal plan, an add-on of food costing; off until chosen. */
  mealplan?: boolean;
}

/** Owners and admins run the business: their last tab is called "Admin", everyone else's "You". */
export const runsBusiness = (role: string) => mayDo(role, "settings", "write", () => role === "owner" || role === "admin");

/** Who may open the back office at /admin/ (ADR 0029); the server decides, this shows the button. */
export const entersBackOffice = (role: string) =>
  mayDo(role, "backoffice", "enter", () => role === "owner" || role === "admin" || role === "manager");
