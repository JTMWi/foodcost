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
export async function api<T>(path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { credentials: "same-origin" });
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
}

/** Owners and admins run the business: their last tab is called "Admin", everyone else's "You". Only hides; the server decides. */
export const runsBusiness = (role: string) => mayDo(role, "settings", "write", () => role === "owner" || role === "admin");
export const seesRental = (role: string) => mayDo(role, "rental", "read", () => role === "owner" || role === "admin" || role === "manager");
