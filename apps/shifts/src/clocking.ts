import { dateLocale } from "@foodcost/ui";
/* What the clock, timesheet and attendance screens share (ADR 0024): shapes the server answers with, and how times show. */
export interface ClockStatus {
  status: "out" | "in" | "break";
  since: number | null;
  siteId: string | null;
  shiftId: string | null;
  day: string | null;
  workedMin: number;
  todayMin: number;
  forgotten: boolean;
}
export interface MyClock {
  /** Null when this login isn't linked to anyone in the staff list. */
  me: { id: string; name: string } | null;
  status?: ClockStatus;
  sites?: {
    id: string;
    name: string;
    place?: { own: "anywhere" | "place" | "off"; circle: boolean; code: boolean; tag: boolean; ip: boolean };
  }[];
  openTasks?: number;
  canClock?: boolean;
}
export type BoardStatus = "in" | "break" | "done" | "waiting" | "late" | "missed" | "absent";
export interface BoardRow {
  staffId: string;
  name: string;
  siteId: string | null;
  shift: { id: string; positionId: string | null; startMin: number; endMin: number } | null;
  status: BoardStatus;
  since: number | null;
  workedMin: number;
  stillIn: boolean;
  fromDay: string | null;
  noShift: boolean;
  absence: string | null;
  events: { id: string; type: string; at: number; corrected: boolean; source?: string; outside?: boolean }[];
}
export interface DayLine {
  day: string;
  plannedMin: number;
  workedMin: number;
  shifts: { id: string; siteId: string; startMin: number; endMin: number; breakMin: number }[];
  sessions: { siteId: string | null; inAt: number; outAt: number | null; breakMin: number; workedMin: number; corrected: boolean }[];
  absence: string | null;
  flags: ("no_clock" | "no_shift" | "open")[];
}
export interface Timesheet {
  staffId: string;
  name: string;
  weekStart: string;
  weekEnd: string;
  status: "open" | "approved";
  remark: string | null;
  approvedBy: string | null;
  approvedAt: number | null;
  lines: DayLine[];
  plannedMin: number;
  workedMin: number;
  notReady: string | null;
}
export interface Attendance {
  staffId: string;
  name: string;
  shifts: number;
  cancelled: number;
  noShow: number;
  sick: number;
  other: number;
  earlyIn: number;
  lateIn: number;
  earlyOut: number;
  lateOut: number;
}

/** A moment as a time of day on this device's clock: "09:12". */
export const timeOfDay = (ms: number): string =>
  new Intl.DateTimeFormat(dateLocale(), { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);
/** Minutes as hours and minutes: 458 is "7:38". */
export function duration(min: number): string {
  const m = Math.max(0, Math.round(min));
  return `${Math.trunc(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}
/** "09:12" for the time input of a moment. */
export const inputTime = timeOfDay;
