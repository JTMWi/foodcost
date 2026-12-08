/** Talks to the server. Errors carry the server's plain message and, for form errors, the field. */
export class ApiError extends Error {
  readonly status: number;
  readonly field: string | null;
  constructor(status: number, message: string, field: string | null = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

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
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.");
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const message = String(data.error ?? data.message ?? "Something went wrong. Try again.");
    throw new ApiError(res.status, message, typeof data.field === "string" ? data.field : null);
  }
  return data as T;
}

export interface Me {
  user: { id: string; name: string; email: string; twoFactorEnabled: boolean };
  companies: { id: string; name: string }[];
  activeCompany: { id: string; name: string; role: string; currency: string } | null;
}

/** Roles that may see prices and costs; mirrors can(role, "cost", "read") on the server, which is what really decides. */
export const seesCosts = (role: string) => role !== "cook";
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
