import { mayDo, textsOf, serverText, type Say } from "@foodcost/ui";
import en from "./locales/en/api.json";

const t = textsOf("shifts", en);
/** Talks to the server (the same one as the other apps, so the same sign-in). */
export class ApiError extends Error {
  readonly status: number;
  readonly field: string | null;
  constructor(status: number, message: string, field: string | null = null) {
    super(message);
    this.status = status;
    this.field = field;
  }
}

/** status 0: the server couldn't be reached. */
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
      typeof data.field === "string" ? data.field : null,
    );
  return data as T;
}

/** What a failed save says, and the field it is about (shown under that field). */
export const problemOf = (e: unknown): { message: string; field: string | null } =>
  e instanceof ApiError ? { message: e.message, field: e.field } : { message: t("api.somethingWentWrongTryAgain"), field: null };

export interface Me {
  user: { id: string; name: string };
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
  } | null;
}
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
}

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];
export interface Site {
  id: string;
  name: string;
  timeZone: string;
  establishmentNumber: string | null;
  /** One text per weekday, such as "11:30-14:30, 18:00-23:00"; "" when closed. */
  hours: Record<Day, string>;
  /** Whether staff see when their colleagues at this site work. */
  staffSeeColleagues: boolean;
  archived: boolean;
}
export interface Position {
  id: string;
  name: string;
  archived: boolean;
  /** Its colour on the roster, 1 to 10 (`sh-pos--<n>` in the styles). */
  color: number;
  people: number;
}
export type ContractKind = "fixed" | "student" | "flexi" | "extra";
export interface Contract {
  id: string;
  kind: ContractKind;
  startsOn: string;
  endsOn: string | null;
  weeklyHours: number | null;
  hourlyWageCents: number | null;
  siteId: string | null;
  variableRoster: boolean;
  written: boolean;
  viaAgency: boolean;
}
export interface Person {
  id: string;
  name: string;
  legalName: string | null;
  email: string | null;
  phone: string | null;
  birthDate: string | null;
  userId: string | null;
  archived: boolean;
  positionIds: string[];
  /** Only for owners and admins. */
  contract?: Contract | null;
  contracts?: Contract[];
}
export type Authority = "plan" | "timeoff" | "swaps" | "timesheets";
export const AUTHORITIES: Authority[] = ["plan", "timeoff", "swaps", "timesheets"];
/** One manager of a person (ADR 0036): the main one decides everything, another only what is listed. */
export interface ManagerLink {
  managerId: string;
  main: boolean;
  authorities: Authority[];
}
export interface TeamView {
  managers: { id: string; name: string; main: boolean; authorities: Authority[] }[];
  team: { id: string; name: string }[];
}
export interface Login {
  userId: string;
  name: string;
  email: string;
}
export interface PeopleList {
  people: Person[];
  /** Only for those who may change people. */
  logins?: Login[];
}

/** What /me said the person's roles allow (`rememberAccess`), else a guess from the role name; the server's can() decides. */
export const seesPeople = (role: string) =>
  mayDo(role, "staff", "read", () => role === "owner" || role === "admin" || role === "manager" || role === "viewer");
/** Business settings (`settings write`): owners and admins. */
export const changesSettings = (role: string) => mayDo(role, "settings", "write", () => role === "owner" || role === "admin");
/** Planning and publishing the roster: owners, admins and managers. Viewers read it. */
export const plansRoster = (role: string) =>
  mayDo(role, "roster", "write", () => role === "owner" || role === "admin" || role === "manager");
/** Today's clock, timesheets and attendance: owners, admins and managers (`clock correct`). */
export const correctsClock = (role: string) =>
  mayDo(role, "clock", "correct", () => role === "owner" || role === "admin" || role === "manager");
/** Who gets the whole window on a monitor: the people who may open the back office (owners, admins, managers). */
export const worksAtDesk = (role: string) =>
  mayDo(role, "backoffice", "enter", () => role === "owner" || role === "admin" || role === "manager");
/** Setting who reports to whom: whoever changes people, and whoever arranges teams (their own, the server checks). */
export const arrangesPeople = (role: string) =>
  mayDo(role, "staff", "arrange", () => role === "owner" || role === "admin" || role === "manager");
export const changesPeople = (role: string) => mayDo(role, "staff", "write", () => role === "owner" || role === "admin");
/** The wage estimate of a week on the roster: owners and admins, and whoever an owner gave `labour read`. */
export const seesLabour = (role: string) => mayDo(role, "labour", "read", () => role === "owner" || role === "admin");
