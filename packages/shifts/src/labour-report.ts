import type { CompanyScope } from "@foodcost/db";
import { csvOf } from "./dimona.ts";
import { weekLabour } from "./labour.ts";
import { addDays, dayOf, mondayOf } from "./time.ts";

/*
 * Labour against sales, week by week and site by site (plan phase 3): what the back office overview and the CSV read. Money follows the
 * rules of `weekLabour`: an amount over fewer than three paid people is left out unless the reader may read contracts.
 */
export interface LabourWeekLine {
  week: string;
  siteId: string;
  site: string;
  plannedMinutes: number;
  plannedCents: number | null;
  workedMinutes: number;
  workedCents: number | null;
  salesCents: number | null;
  plannedPercent: number | null;
  workedPercent: number | null;
}

export async function labourReport(
  scope: CompanyScope,
  opts: { from: unknown; to: unknown; showSmall: boolean; siteId?: string },
): Promise<LabourWeekLine[]> {
  const from = mondayOf(dayOf(opts.from, "from"));
  const to = dayOf(opts.to, "to");
  const sites = (await scope.selectFrom("sites").select(["id", "name"]).orderBy("name").execute()).filter(
    (s) => !opts.siteId || s.id === opts.siteId,
  );
  const lines: LabourWeekLine[] = [];
  // At most two years of weeks, so a wrong date can't ask for the whole calendar.
  for (let week = from, n = 0; week <= to && n < 105; week = addDays(week, 7), n++) {
    for (const site of sites) {
      const w = await weekLabour(scope, week, { siteId: site.id, showSmall: opts.showSmall });
      if (w.minutes === 0 && w.sales.worked.minutes === 0 && w.sales.cents === null) continue;
      lines.push({
        week,
        siteId: site.id,
        site: site.name,
        plannedMinutes: w.minutes,
        plannedCents: w.cents,
        workedMinutes: w.sales.worked.minutes,
        workedCents: w.sales.worked.cents,
        salesCents: w.sales.cents,
        plannedPercent: w.sales.plannedPercent,
        workedPercent: w.sales.worked.percent,
      });
    }
  }
  return lines;
}

export const LABOUR_HEADER = [
  "Week from",
  "Site",
  "Planned (hours)",
  "Planned wages",
  "Worked (hours, approved timesheets)",
  "Worked wages",
  "Sales (VAT included)",
  "Planned wages (% of sales)",
  "Worked wages (% of sales)",
];
const hours = (m: number) => (m / 60).toFixed(2);
const euros = (c: number | null) => (c === null ? "" : (c / 100).toFixed(2));
const pct = (p: number | null) => (p === null ? "" : p.toFixed(1));

/** The report as a file's text. Estimates, never payroll. `semicolon` for spreadsheets with a decimal comma. */
export async function labourCsv(
  scope: CompanyScope,
  opts: { from: unknown; to: unknown; showSmall: boolean; siteId?: string; semicolon?: boolean },
): Promise<string> {
  const rows = (await labourReport(scope, opts)).map((l) => [
    l.week,
    l.site,
    hours(l.plannedMinutes),
    euros(l.plannedCents),
    hours(l.workedMinutes),
    euros(l.workedCents),
    euros(l.salesCents),
    pct(l.plannedPercent),
    pct(l.workedPercent),
  ]);
  const comma = (r: string[]) => (opts.semicolon ? r.map((v, i) => (i >= 2 ? v.replace(".", ",") : v)) : r);
  return csvOf([LABOUR_HEADER, ...rows.map(comma)], opts.semicolon);
}
