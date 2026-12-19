import type { CompanyScope } from "@foodcost/db";
import { csvOf } from "./dimona.ts";
import { localOf } from "./local.ts";
import { timesheetsOfWeek } from "./timesheets.ts";
import { addDays, dayOf, formatTime, mondayOf } from "./time.ts";

/*
 * The hours export (ADR 0024): the sessions of approved weeks as CSV, one line per clock-in and clock-out. It is
 * what was worked, not what is paid: no wage and no payroll code is written, and no week that is not approved.
 */
export const HOURS_HEADER = ["Person", "Contract type", "Site", "Day", "Clocked in", "Clocked out", "Break (min)", "Worked (hours)"];

export async function hoursRows(
  scope: CompanyScope,
  opts: { from: unknown; to: unknown; staffIds?: readonly string[] | null; now?: number },
): Promise<string[][]> {
  const from = dayOf(opts.from, "from");
  const to = dayOf(opts.to, "to");
  const sites = new Map((await scope.selectFrom("sites").select(["id", "name", "time_zone"]).execute()).map((s) => [s.id, s] as const));
  const contracts = await scope.selectFrom("employment_contracts").select(["staff_id", "worker_type", "starts_on", "ends_on"]).execute();
  const rows: string[][] = [];
  for (let week = mondayOf(from); week <= to; week = addDays(week, 7)) {
    for (const sheet of await timesheetsOfWeek(scope, week, { now: opts.now })) {
      if (sheet.status !== "approved" || (opts.staffIds && !opts.staffIds.includes(sheet.staffId))) continue;
      for (const line of sheet.lines) {
        if (line.day < from || line.day > to) continue;
        const type =
          contracts.find((c) => c.staff_id === sheet.staffId && c.starts_on <= line.day && (!c.ends_on || c.ends_on >= line.day))
            ?.worker_type ?? "";
        for (const s of line.sessions) {
          const site = s.siteId ? sites.get(s.siteId) : null;
          const zone = site?.time_zone ?? "UTC";
          const at = (ms: number) => formatTime(localOf(ms, zone).minute);
          rows.push([
            sheet.name,
            type,
            site?.name ?? "",
            line.day,
            at(s.inAt),
            s.outAt === null ? "" : at(s.outAt),
            String(s.breakMin),
            (s.workedMin / 60).toFixed(2),
          ]);
        }
      }
    }
  }
  return rows;
}

/** The export as a file's text. `semicolon` for spreadsheets with a decimal comma. */
export async function hoursCsv(
  scope: CompanyScope,
  opts: { from: unknown; to: unknown; staffIds?: readonly string[] | null; semicolon?: boolean; now?: number },
): Promise<string> {
  const rows = await hoursRows(scope, opts);
  const comma = (r: string[]) => (opts.semicolon ? [...r.slice(0, 7), r[7]!.replace(".", ",")] : r);
  return csvOf([HOURS_HEADER, ...rows.map(comma)], opts.semicolon);
}
