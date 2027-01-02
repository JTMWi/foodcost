import { textsOf } from "@foodcost/ui";
import { api, type Apps } from "./api.ts";
import en from "./locales/en/overview.json";

const t = textsOf("admin", en);

/** What the overview says under an entry: how things stand, and whether someone should look. */
export interface Status {
  text: string;
  attention: boolean;
}

/** A screen that was last seen longer ago than this is said to be silent. */
const SILENT_MS = 3600_000;

const backupWords = () => ({
  broken: t("overview.backup_broken"),
  failed: t("overview.backup_failed"),
  overdue: t("overview.backup_overdue"),
  copyFailed: t("overview.backup_copyFailed"),
});
const appWords = () => ({
  kitchen: t("overview.app_kitchen"),
  stock: t("overview.app_stock"),
  inventory: t("overview.app_inventory"),
  shifts: t("overview.app_shifts"),
  tasks: t("overview.app_tasks"),
  screens: t("overview.app_screens"),
  till: t("overview.app_till"),
  accounting: t("overview.app_accounting"),
  floor: t("overview.app_floor"),
  quotes: t("overview.app_quotes"),
  requests: t("overview.app_requests"),
  mealplan: t("overview.app_mealplan"),
  foodsafety: t("overview.app_foodsafety"),
  online: t("overview.app_online"),
});
const join = (parts: string[]) => parts.filter(Boolean).join(" · ");

/**
 * The state of each entry the person sees, read from the routes its own screen uses (each asks its own permission,
 * so nothing is shown that the screen would not show). An entry whose route fails simply has no line.
 */
export async function loadStatus(entries: string[], apps: Apps, now = Date.now()): Promise<Record<string, Status>> {
  const out: Record<string, Status> = {};
  const has = (id: string) => entries.includes(id);
  const tryFor = async (id: string, read: () => Promise<Status>) => {
    if (!has(id)) return;
    try {
      out[id] = await read();
    } catch {
      // No line: the card still opens the screen, which says what is wrong.
    }
  };
  await Promise.all([
    tryFor("team", async () => {
      const r = await api<{ members: unknown[]; invitations: unknown[] }>("/kitchen/team");
      const waiting = r.invitations.length;
      return {
        text: join([t("overview.people", { count: r.members.length }), waiting ? t("overview.invitations", { count: waiting }) : ""]),
        attention: false,
      };
    }),
    tryFor("screens", async () => {
      const { screens } = await api<{ screens: { paired?: boolean; lastSeenAt: number | null }[] }>("/kitchen/screens");
      if (screens.length === 0) return { text: t("overview.noScreens"), attention: false };
      const notPaired = screens.filter((s) => s.paired === false).length;
      const silent = screens.filter((s) => s.paired !== false && (s.lastSeenAt == null || now - s.lastSeenAt > SILENT_MS)).length;
      return {
        text: join([
          t("overview.screens", { count: screens.length }),
          notPaired ? t("overview.notPaired", { count: notPaired }) : "",
          silent ? t("overview.silent", { count: silent }) : "",
        ]),
        attention: notPaired + silent > 0,
      };
    }),
    tryFor("backups", async () => {
      const { notice } = await api<{ notice: "broken" | "failed" | "overdue" | "copyFailed" | null }>("/kitchen/backups/health");
      return notice ? { text: backupWords()[notice], attention: true } : { text: t("overview.backupFine"), attention: false };
    }),
    tryFor("twoStep", async () => {
      const r = await api<{ twoStep: boolean; without: string[] }>("/kitchen/backoffice/two-step");
      const without = r.without.length;
      return {
        text: join([
          r.twoStep ? t("overview.twoStepOn") : t("overview.twoStepOff"),
          without ? t("overview.twoStepWithout", { count: without }) : "",
        ]),
        attention: false,
      };
    }),
    tryFor("labour", async () => {
      const r = await api<{ lines: { salesCents: number | null; plannedPercent: number | null; workedPercent: number | null }[] }>(
        "/kitchen/roster/labour/last-week",
      );
      // Sites with sales typed or from the till; one line for them all, from the figures the server already gave as percentages.
      const shown = r.lines.filter((l) => l.salesCents !== null && (l.workedPercent ?? l.plannedPercent) !== null);
      if (shown.length === 0) return { text: t("overview.labourNone"), attention: false };
      const high = Math.max(...shown.map((l) => l.workedPercent ?? l.plannedPercent!));
      const low = Math.min(...shown.map((l) => l.workedPercent ?? l.plannedPercent!));
      const range = low === high ? `${low}` : `${low} to ${high}`;
      return { text: t("overview.labourShare", { share: range.replace(/\./g, ",") }), attention: false };
    }),
    tryFor("notifications", async () => {
      const r = await api<{ available: boolean; enabled: boolean }>("/kitchen/push/settings");
      return {
        text: !r.available ? t("overview.pushNotHere") : r.enabled ? t("overview.pushOn") : t("overview.pushOff"),
        attention: false,
      };
    }),
  ]);
  if (has("apps")) {
    // A part the answer does not name is on (ADR 0034).
    const on = (
      [
        "kitchen",
        "stock",
        "inventory",
        "till",
        "shifts",
        "tasks",
        "screens",
        "accounting",
        "floor",
        "quotes",
        "requests",
        "mealplan",
        "foodsafety",
        "online",
      ] as const
    )
      .filter((a) =>
        a === "accounting" || a === "quotes" || a === "requests" || a === "mealplan" || a === "online"
          ? apps[a] === true
          : apps[a] !== false,
      )
      .map((a) => appWords()[a]);
    out.apps = { text: t("overview.apps", { list: on.join(", ") }), attention: false };
  }
  return out;
}
