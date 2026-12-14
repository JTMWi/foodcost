import type { CompanyScope } from "@foodcost/db";
import { contractOn, quarterDays, quarterOf, workingDaysUntil } from "./checks.ts";
import { dimonaLines, type DimonaLine } from "./dimona.ts";
import { checkPeople, dimonaHidden, findingsFor } from "./findings.ts";
import type { PublishedPayload } from "./publish.ts";
import { rulesOf } from "./rules.ts";
import type { Told } from "./shifts.ts";
import { addDays } from "./time.ts";

/*
 * What a planner should not forget (plan phase 3): declarations that are due, the flexi-job OK for the next
 * quarter, papers that run out, shifts a check blocks. Worked out when asked for; nothing is stored or sent.
 */
export interface Reminders {
  /** Dimona lines to file, change or cancel that are due before the end of tomorrow, the overdue ones first. */
  dimona: DimonaLine[];
  /** People on a flexi-job whose OK for a quarter is not on file: this quarter, and the next from a month before it. */
  flexiOk: { staffId: string; name: string; quarter: string }[];
  /** Papers that run out within 30 days while the person's contract goes on. */
  expiring: { staffId: string; name: string; kind: string; to: string }[];
  /** Shifts in the next 14 days a check blocks. */
  blocked: number;
}
export async function reminders(scope: CompanyScope, opts: { country: string; today: string }): Promise<Reminders | null> {
  if (!rulesOf(opts.country)) return null;
  const { today } = opts;
  const soon = addDays(today, 14);
  // A business that hides the Dimona list is reminded of none.
  const lines = (await dimonaHidden(scope)) ? [] : await dimonaLines(scope, { from: addDays(today, -7), to: soon });
  const dimona = lines.filter((l) => l.status !== "filed" && l.due.day <= addDays(today, 1));
  const people = await checkPeople(scope);

  const quarters = [quarterOf(today)];
  const next = quarterOf(addDays(quarterDays(quarterOf(today)).to, 1));
  if (addDays(today, 31) >= quarterDays(next).from) quarters.push(next);
  const flexiOk: Reminders["flexiOk"] = [];
  const expiring: Reminders["expiring"] = [];
  for (const p of people) {
    for (const quarter of quarters) {
      const q = quarterDays(quarter);
      const first = quarter === quarters[0] ? today : q.from;
      const works = p.contracts.some(
        (c) => c.kind === "flexi" && !c.viaAgency && c.startsOn <= q.to && (c.endsOn === null || c.endsOn >= first),
      );
      const ok = p.documents.some((d) => d.kind === "flexi_ok" && d.from <= first && (d.to === null || d.to >= first));
      if (works && !ok) flexiOk.push({ staffId: p.id, name: p.name, quarter });
    }
    for (const d of p.documents) {
      if (d.kind === "flexi_ok" || d.to === null || d.to < today || d.to > addDays(today, 30)) continue;
      // Only where the person still works here the day after it runs out.
      if (contractOn(p.contracts, addDays(d.to, 1))) expiring.push({ staffId: p.id, name: p.name, kind: d.kind, to: d.to });
    }
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  const { blocked } = await findingsFor(scope, { country: opts.country, from: today, to: soon, today });
  return { dimona, flexiOk: flexiOk.sort(byName), expiring: expiring.sort((a, b) => a.to.localeCompare(b.to) || byName(a, b)), blocked };
}

/* ---- told late ---- */

export interface LateChange {
  eventId: string;
  /** When staff were told. */
  at: number;
  toldOn: string;
  shiftId: string;
  staffId: string;
  name: string;
  day: string;
  /** "late": a shift given or changed inside the notice; "owed": one taken away inside it, which the person may still be paid for. */
  kind: "late" | "owed";
  before: Told | null;
  after: Told | null;
  workingDays: number;
  notice: number;
}
const dayIn = (at: number, timeZone: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);

/**
 * Publishes that told someone with a changing part-time roster about a shift later than the notice the law asks:
 * read from the `roster.published` events, so it says what really happened, whatever the roster looks like now.
 */
export async function lateChanges(
  scope: CompanyScope,
  opts: { country: string; from: string; to: string; siteId?: string | null },
): Promise<LateChange[]> {
  const rules = rulesOf(opts.country);
  if (!rules) return [];
  const people = new Map((await checkPeople(scope)).map((p) => [p.id, p]));
  const zones = new Map((await scope.selectFrom("sites").select(["id", "time_zone"]).execute()).map((s) => [s.id, s.time_zone]));
  const events = await scope
    .selectFrom("events")
    .select(["id", "site_id", "payload", "at"])
    .where("type", "=", "roster.published")
    .where("business_date", "<=", opts.to)
    .orderBy("seq", "desc")
    .limit(2000)
    .execute();
  const out: LateChange[] = [];
  for (const e of events) {
    let p: PublishedPayload;
    try {
      p = JSON.parse(e.payload) as PublishedPayload;
    } catch {
      continue;
    }
    if (!Array.isArray(p?.changes) || p.to < opts.from || (opts.siteId && p.siteId !== opts.siteId)) continue;
    const toldOn = dayIn(Number(e.at), zones.get(p.siteId) ?? "Europe/Brussels");
    for (const c of p.changes) {
      // Each person the change touches: the one who lost the shift and the one who got it.
      const touched = new Map<string, { told: Told; kind: "late" | "owed" }>();
      if (c.before?.staffId && (c.kind === "removed" || c.after?.staffId !== c.before.staffId))
        touched.set(c.before.staffId, { told: c.before, kind: "owed" });
      if (c.after?.staffId) touched.set(c.after.staffId, { told: c.after, kind: "late" });
      for (const [staffId, t] of touched) {
        const day = t.told.day;
        if (day < opts.from || day > opts.to) continue;
        const person = people.get(staffId);
        const contract = person ? contractOn(person.contracts, day) : null;
        if (!person || !contract || contract.kind !== "fixed" || !contract.variableRoster || contract.viaAgency) continue;
        if (contract.weeklyMinutes === null || contract.weeklyMinutes >= rules("partTime.fullWeekMinutes", day)) continue;
        const notice = rules("notice.workingDays", day);
        const workingDays = workingDaysUntil(opts.country, toldOn, day);
        if (workingDays >= notice) continue;
        out.push({
          eventId: e.id,
          at: Number(e.at),
          toldOn,
          shiftId: c.shiftId,
          staffId,
          name: person.name,
          day,
          kind: t.kind,
          before: c.before,
          after: c.after,
          workingDays,
          notice,
        });
      }
    }
  }
  return out.sort((a, b) => b.day.localeCompare(a.day) || b.at - a.at || a.name.localeCompare(b.name));
}
