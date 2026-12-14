/** What the tasks screens share (ADR 0022). */
export const LEVELS = ["staff", "cook", "chef", "manager", "owner"] as const;
export type Level = (typeof LEVELS)[number];
export const rankOf = (level: string): number => LEVELS.indexOf(level as Level);

export interface Step {
  id: string;
  text: string;
}
export interface Media {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "picture" | "video";
}
export interface TaskView {
  id: string;
  title: string;
  instructions: string | null;
  level: Level;
  minutes: number | null;
  archived: boolean;
  steps: Step[];
  media: Media[];
}
export interface Given {
  id: string;
  taskId: string;
  title: string;
  instructions: string | null;
  level: Level;
  minutes: number | null;
  siteId: string;
  shiftId: string | null;
  staffId: string | null;
  staffName: string | null;
  day: string;
  startMin: number | null;
  /** The department it is for, if any: its id and its name on the business's list. */
  department?: string | null;
  departmentName?: string | null;
  note: string | null;
  steps: (Step & { done: boolean })[];
  media: Media[];
  completedAt: number | null;
  mine: boolean;
  canTick: boolean;
  canComplete: boolean;
}
export interface Department {
  id: string;
  name: string;
}
export interface DayAnswer {
  from: string;
  to: string;
  me: { level: Level; staffId: string | null; plans: boolean };
  tasks: Given[];
}

const HIDE = "shifts.tasks.hideLower";
/** Whether this device hides the tasks of lower levels from the list. A choice of the person, kept on the device. */
export function loadHideLower(): boolean {
  try {
    return window.localStorage.getItem(HIDE) === "1";
  } catch {
    return false;
  }
}
export function saveHideLower(on: boolean) {
  try {
    window.localStorage.setItem(HIDE, on ? "1" : "0");
  } catch {
    // Storage is not there (private browsing): the choice lasts until the page is closed.
  }
}

/** The tasks to show: those of the person's own level and above, or all when lower ones are not hidden. Their own always stay. */
export function shownTasks(tasks: Given[], level: Level, hideLower: boolean): Given[] {
  return hideLower ? tasks.filter((g) => g.mine || rankOf(g.level) >= rankOf(level)) : tasks;
}

export const clock = (min: number) => `${String(Math.floor((min % 1440) / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
export const mediaSrc = (id: string) => `/api/kitchen/tasks/media/${id}`;
