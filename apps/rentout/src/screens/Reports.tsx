import { useState } from "react";
import { EmptyState, Actions, Body, Button, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/reports.json";

const t = textsOf("rentout", en);
const money = (currency: string, cents: number) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
const day = (d: Date) => d.toLocaleDateString("sv-SE");
const dayStart = (iso: string) => new Date(`${iso}T00:00:00`).getTime();

interface Row {
  assetId: string;
  name: string;
  bookings: number;
  heldDays: number;
  utilisationPercent: number;
  idleDays: number;
  revenueCents?: number;
  damageCostCents?: number;
}
interface Report {
  assets: Row[];
  totals: { bookings: number; heldDays: number; revenueCents?: number; damageCostCents?: number };
  deposits: { count: number; heldCents?: number };
  damageOpen: number;
}

/** Utilisation, revenue and idle days per item over a period. Money shows only for someone who sees booking money. */
export function Reports({ currency }: { currency: string }) {
  const today = new Date();
  const [from, setFrom] = useState(day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29)));
  const [to, setTo] = useState(day(today));
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The last day is included: the report runs up to the start of the day after it.
  const query = () => `from=${dayStart(from)}&to=${dayStart(to) + 86_400_000}`;

  async function show() {
    setError(null);
    try {
      setReport(await api<Report>(`/rental/reports?${query()}`));
    } catch (e) {
      setReport(null);
      setError(e instanceof Error ? e.message : "");
    }
  }
  const withMoney = report?.totals.revenueCents !== undefined;
  return (
    <>
      <ScreenHeader title={t("reports.title")} action={<a href="#bookings">{t("reports.back")}</a>} />
      <Body>
        <p>{t("reports.intro")}</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void show();
          }}
        >
          <TextField label={t("reports.from")} type="date" value={from} onChange={setFrom} />
          <TextField label={t("reports.to")} type="date" value={to} onChange={setTo} />
          <Actions>
            <Button type="submit">{t("reports.show")}</Button>
          </Actions>
        </form>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {report && report.assets.length === 0 ? <EmptyState>{t("reports.empty")}</EmptyState> : null}
        {report && report.assets.length > 0 ? (
          <>
            <ul className="fc-lines">
              {report.assets.map((a) => (
                <li key={a.assetId}>
                  {t("reports.item", {
                    name: a.name,
                    rentals: a.bookings,
                    held: a.heldDays,
                    percent: a.utilisationPercent,
                    idle: a.idleDays,
                  })}
                  {a.revenueCents !== undefined
                    ? ` · ${t("reports.money", { revenue: money(currency, a.revenueCents), damage: money(currency, a.damageCostCents ?? 0) })}`
                    : ""}
                </li>
              ))}
            </ul>
            <p>{t("reports.totals", { rentals: report.totals.bookings, held: report.totals.heldDays })}</p>
            {withMoney ? (
              <p>
                {t("reports.totalsMoney", {
                  revenue: money(currency, report.totals.revenueCents ?? 0),
                  damage: money(currency, report.totals.damageCostCents ?? 0),
                })}
              </p>
            ) : null}
            {report.deposits.count > 0 ? (
              <p>
                {report.deposits.heldCents !== undefined
                  ? t("reports.depositsMoney", { count: report.deposits.count, amount: money(currency, report.deposits.heldCents) })
                  : t("reports.deposits", { count: report.deposits.count })}
              </p>
            ) : null}
            {report.damageOpen > 0 ? <p>{t("reports.damageOpen", { count: report.damageOpen })}</p> : null}
            <Actions>
              <a href={`/api/rental/reports?${query()}&format=csv`}>{t("reports.download")}</a>
            </Actions>
          </>
        ) : null}
      </Body>
    </>
  );
}
