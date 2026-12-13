import { t } from "./texts";

/** What `GET /my/home` answers: the person's own next shift, clock and hours (drawn by `@foodcost/ui/home`). */
export interface HomeData {
  me: { id: string; name: string } | null;
  next: { day: string; startMin: number; endMin: number; siteName: string } | null;
  clock: { status: "out" | "in" | "break"; since: number | null; todayMin: number };
  week: { from: string; to: string; workedMin: number; unapprovedMin: number; plannedMin: number };
  month: { workedMin: number; unapprovedMin: number };
  year: { year: number; workedMin: number; unapprovedMin: number };
  tasks: { open: number } | null;
}

export function greeting(name: string | null | undefined, hour: number): string {
  const first = name?.trim().split(/\s+/)[0];
  if (hour < 12) return first ? t("home.goodMorningName", { name: first }) : t("home.goodMorning");
  if (hour < 18) return first ? t("home.goodAfternoonName", { name: first }) : t("home.goodAfternoon");
  return first ? t("home.goodEveningName", { name: first }) : t("home.goodEvening");
}
