import { InputError, type CompanyScope } from "@foodcost/db";
import { listYears } from "./books.ts";
import { isVatCode } from "./vat.ts";

/*
 * Figures across the parts (ADR 0035, phase 8). Two readers that change nothing:
 * `monthlyFigures` reads the books alone (income, food and drink bought, staff costs, other costs, result per month, from the posted
 * entries) so a business can see its food cost and staff cost against what it took; `tillAgainstBooks` sets what the till closed
 * against what was booked as takings, per month, and names the days with till sales and no takings entry yet. It is offered only
 * while the till is on. Percentages are worked out by the screen from these amounts, and only where the income is above zero.
 */
export interface MonthFigures {
  month: string;
  revenueCents: number;
  /** Purchases of food and drink for resale, with the change in stock (600, 601, 604). */
  foodCents: number;
  /** Wages, employer's social security and other staff costs (62x). */
  staffCents: number;
  /** The rest of class 6. */
  otherCostsCents: number;
  /** Revenue less all costs. */
  resultCents: number;
}

const FOOD = /^60[014]/;

export async function monthlyFigures(scope: CompanyScope, yearId: string): Promise<{ months: MonthFigures[] }> {
  const rows = await scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .innerJoin("ledger_accounts", "ledger_accounts.id", "ledger_lines.account_id")
    .select([
      "ledger_entries.date as date",
      "ledger_accounts.code as code",
      "ledger_lines.debit_cents as d",
      "ledger_lines.credit_cents as c",
    ])
    .where("ledger_entries.year_id", "=", yearId)
    .where("ledger_entries.status", "=", "posted")
    .execute();
  const by = new Map<string, MonthFigures>();
  for (const r of rows) {
    const klass = r.code[0];
    if (klass !== "6" && klass !== "7") continue;
    const month = r.date.slice(0, 7);
    const m = by.get(month) ?? { month, revenueCents: 0, foodCents: 0, staffCents: 0, otherCostsCents: 0, resultCents: 0 };
    const net = Number(r.d) - Number(r.c);
    if (klass === "7") m.revenueCents -= net;
    else if (FOOD.test(r.code)) m.foodCents += net;
    else if (r.code.startsWith("62")) m.staffCents += net;
    else m.otherCostsCents += net;
    by.set(month, m);
  }
  const months = [...by.values()].sort((a, b) => a.month.localeCompare(b.month));
  for (const m of months) m.resultCents = m.revenueCents - m.foodCents - m.staffCents - m.otherCostsCents;
  return { months };
}

export interface TillMonth {
  month: string;
  /** What the till closed in the month, with VAT, refunds taken off. */
  tillCents: number;
  /** What the takings entries of the month hold (income and output VAT). */
  bookedCents: number;
  differenceCents: number;
}
export interface TillAgainstBooks {
  months: TillMonth[];
  /** Days with till sales and no takings entry, oldest first (at most 62). */
  unbookedDays: string[];
}

export async function tillAgainstBooks(scope: CompanyScope, yearId: string): Promise<TillAgainstBooks> {
  const year = (await listYears(scope)).find((y) => y.id === yearId);
  if (!year) throw new InputError("That financial year does not exist.");
  const events = await scope
    .selectFrom("events")
    .select(["business_date", "payload"])
    .where("type", "=", "till.sale")
    .where("training", "=", 0)
    .where("business_date", ">=", year.start)
    .where("business_date", "<=", year.end)
    .execute();
  const till = new Map<string, number>();
  const tillDays = new Map<string, number>();
  for (const e of events) {
    let p: { kind?: string; lines?: { totalCents?: number; vatCode?: string }[] };
    try {
      p = JSON.parse(e.payload);
    } catch {
      continue;
    }
    const sign = p.kind === "refund" ? -1 : 1;
    const day = e.business_date;
    if (!day) continue;
    for (const l of p.lines ?? []) {
      if (!isVatCode(l.vatCode) || typeof l.totalCents !== "number") continue;
      till.set(day.slice(0, 7), (till.get(day.slice(0, 7)) ?? 0) + sign * l.totalCents);
      tillDays.set(day, (tillDays.get(day) ?? 0) + sign * l.totalCents);
    }
  }
  const booked = new Map<string, number>();
  const bookedDays = new Set<string>();
  const lines = await scope
    .selectFrom("ledger_lines")
    .innerJoin("ledger_entries", "ledger_entries.id", "ledger_lines.entry_id")
    .innerJoin("ledger_accounts", "ledger_accounts.id", "ledger_lines.account_id")
    .select([
      "ledger_entries.date as date",
      "ledger_entries.source_id as source_id",
      "ledger_accounts.code as code",
      "ledger_lines.debit_cents as d",
      "ledger_lines.credit_cents as c",
    ])
    .where("ledger_entries.year_id", "=", yearId)
    .where("ledger_entries.status", "=", "posted")
    .where("ledger_entries.source", "=", "takings")
    .execute();
  for (const l of lines) {
    if (l.source_id) bookedDays.add(l.source_id);
    if (l.code[0] !== "7" && l.code !== "451") continue;
    booked.set(l.date.slice(0, 7), (booked.get(l.date.slice(0, 7)) ?? 0) + Number(l.c) - Number(l.d));
  }
  const months = [...new Set([...till.keys(), ...booked.keys()])].sort().map((month) => {
    const tillCents = till.get(month) ?? 0;
    const bookedCents = booked.get(month) ?? 0;
    return { month, tillCents, bookedCents, differenceCents: tillCents - bookedCents };
  });
  const unbookedDays = [...tillDays.entries()]
    .filter(([day, cents]) => cents !== 0 && !bookedDays.has(day))
    .map(([day]) => day)
    .sort()
    .slice(0, 62);
  return { months, unbookedDays };
}
