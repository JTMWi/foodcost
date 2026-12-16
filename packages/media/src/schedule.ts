import { InputError } from "@foodcost/db";

/**
 * Which built menu a screen shows now (ADR 0029, phase 6). A schedule is a list of entries; the first entry whose day and window
 * hold the moment wins. Windows are typed like opening hours ("11:30-14:30, 18:00-23:00"); a window that ends at or before its start
 * ends the next day, so "18:00-02:00" on Friday also holds early Saturday. Times are the site's own wall clock, so a daylight-saving
 * day needs no special case: the hour that does not exist is never in a window the owner can type for it, and the hour that happens
 * twice shows the same menu both times. Pure: no database.
 */
export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

export interface Window {
  from: number;
  to: number;
}
export interface ScheduleEntry {
  menuId: string;
  days: Day[];
  windows: string;
}
export interface Outside {
  /** `picture`: the schedule's own picture fills the screen (a blank screen until one is uploaded). */
  kind: "nothing" | "notice" | "picture";
  notice: string;
  /** The fallback: a menu to show when no line holds the moment. Left out when none is chosen; it comes before the picture and the notice. */
  menuId?: string;
  /** The uploaded picture and its size in pixels. Never taken from a save's body: the upload sets it (`setSchedulePicture`). */
  picture?: { imageId: string; width: number; height: number };
}

const minutes = (text: string): number | null => {
  const m = /^(\d{1,2})(?:[:.h](\d{2}))?h?$/i.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2] ?? 0);
  if (min > 59 || h > 24 || (h === 24 && min > 0)) return null;
  return (h * 60 + min) % 1440;
};

/** "11:30-14:30, 18:00-23:00" as minutes; an empty text is the whole day. */
export function parseWindows(text: unknown, field = "windows"): Window[] {
  const raw = String(text ?? "").trim();
  if (!raw) return [{ from: 0, to: 1440 }];
  const parts = raw
    .split(/[,;]|\band\b/i)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length > 4) throw new InputError("Give at most 4 times for one entry.", field);
  return parts.map((part) => {
    const sides = part.split(/\s*(?:-|–|—|\bto\b|\buntil\b)\s*/i);
    const from = sides.length === 2 ? minutes(sides[0]!) : null;
    const to = sides.length === 2 ? minutes(sides[1]!) : null;
    if (from === null || to === null)
      throw new InputError(`"${part}" isn't a time. Write it like 11:30-14:30, 18:00-23:00, or leave it empty for the whole day.`, field, {
        key: '"{{part}}" isn\'t a time. Write it like 11:30-14:30, 18:00-23:00, or leave it empty for the whole day.',
        values: { part },
      });
    return { from, to: to === 0 && from > 0 ? 1440 : to };
  });
}

export function cleanEntries(input: unknown, menuIds: ReadonlySet<string>): ScheduleEntry[] {
  if (!Array.isArray(input)) throw new InputError("Add at least one line to the schedule.", "entries");
  if (input.length > 20) throw new InputError("A schedule has at most 20 lines.", "entries");
  return input.map((raw, i) => {
    const e = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const menuId = String(e.menuId ?? "");
    if (!menuIds.has(menuId))
      throw new InputError(`Line ${i + 1}: choose one of your menus.`, "entries", {
        key: "Line {{v1}}: choose one of your menus.",
        values: { v1: i + 1 },
      });
    const days = Array.isArray(e.days) ? DAYS.filter((d) => (e.days as unknown[]).includes(d)) : [];
    if (days.length === 0)
      throw new InputError(`Line ${i + 1}: choose at least one day.`, "entries", {
        key: "Line {{v1}}: choose at least one day.",
        values: { v1: i + 1 },
      });
    const windows = String(e.windows ?? "").trim();
    parseWindows(windows, "entries");
    return { menuId, days, windows };
  });
}

/**
 * With `menuIds` (a save) a fallback menu must be one of the business's menus, and a picture in the body is dropped (the save keeps the
 * stored one); without (a read) both are kept as stored.
 */
export function cleanOutside(input: unknown, menuIds?: ReadonlySet<string>): Outside {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const notice = String(o.notice ?? "").trim();
  if (notice.length > 200) throw new InputError("Keep the notice to 200 characters.", "notice");
  const menuId = typeof o.menuId === "string" && o.menuId ? o.menuId : null;
  if (menuId && menuIds && !menuIds.has(menuId))
    throw new InputError("Choose one of your menus to show when nothing is scheduled, or none.", "outside");
  const shown: Outside =
    o.kind === "picture"
      ? { kind: "picture", notice: "" }
      : o.kind === "notice" && notice
        ? { kind: "notice", notice }
        : { kind: "nothing", notice: "" };
  const p = !menuIds && o.picture && typeof o.picture === "object" ? (o.picture as Record<string, unknown>) : null;
  const size = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
  const picture =
    p && typeof p.imageId === "string" && p.imageId ? { imageId: p.imageId, width: size(p.width), height: size(p.height) } : null;
  return { ...shown, ...(menuId ? { menuId } : {}), ...(picture ? { picture } : {}) };
}

/**
 * The menu to show when no line of `schedule` holds the moment: its own fallback, or, when it has none, the one fallback
 * the business set on its schedules (two different ones are no answer). Null: show the schedule's notice or a blank screen.
 */
/** The schedule's own picture for when nothing is scheduled, when that is what it shows then. */
export function fallbackPicture(schedule: { outside: Outside }): NonNullable<Outside["picture"]> | null {
  return schedule.outside.kind === "picture" ? (schedule.outside.picture ?? null) : null;
}

export function fallbackMenu(schedule: { outside: Outside }, all: { outside: Outside }[]): string | null {
  if (schedule.outside.menuId) return schedule.outside.menuId;
  const set = new Set(all.flatMap((s) => (s.outside.menuId ? [s.outside.menuId] : [])));
  return set.size === 1 ? [...set][0]! : null;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
/** Weekday (0 = Monday) and minute of the day on the site's wall clock. */
export function wallClock(at: number, timeZone: string): { day: number; minute: number } {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-GB", { timeZone, weekday: "short", hourCycle: "h23", hour: "2-digit", minute: "2-digit" });
    formatters.set(timeZone, f);
  }
  const parts: Record<string, string> = {};
  for (const p of f.formatToParts(new Date(at))) parts[p.type] = p.value;
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(parts.weekday!);
  return { day, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** The menu to show at `at`, or null when no entry holds the moment. */
export function pickMenu(entries: ScheduleEntry[], at: number, timeZone: string): string | null {
  const now = wallClock(at, timeZone);
  const yesterday = (now.day + 6) % 7;
  for (const e of entries) {
    const days = e.days.map((d) => DAYS.indexOf(d));
    const windows = parseWindows(e.windows);
    for (const w of windows) {
      const overnight = w.to <= w.from;
      if (days.includes(now.day) && (overnight ? now.minute >= w.from : now.minute >= w.from && now.minute < w.to)) return e.menuId;
      if (overnight && days.includes(yesterday) && now.minute < w.to) return e.menuId;
    }
  }
  return null;
}
