import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, SelectField, textsOf } from "@foodcost/ui";
import { api, type BookingFull } from "../api.ts";
import en from "../locales/en/invoice.json";

const t = textsOf("rentout", en);
const money = (currency: string, cents: number) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);

interface Preview {
  may: boolean;
  accountingOn: boolean;
  billable: boolean;
  vatPercent: number;
  rates: number[];
  netCents: number;
  vatCents: number;
  totalCents: number;
  lines: { description: string; netCents: number }[];
  depositCents: number;
  made: { id: string; number: string | null; totalCents: number } | null;
}

/** The invoice of a booking: what goes on it, the VAT rate, and a button that makes it once. Shown only to someone who may write bookings. */
export function InvoicePanel({ booking, currency }: { booking: BookingFull; currency: string }) {
  const [p, setP] = useState<Preview | null>(null);
  const [percent, setPercent] = useState("21");
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const id = booking.id;
  useEffect(() => {
    api<Preview>(`/rental/bookings/${id}/invoice?vatPercent=${percent}`).then(setP, () => setP(null));
  }, [id, percent, tick, booking.status]);

  if (!p || booking.status === "cancelled") return null;
  async function make() {
    setError(null);
    try {
      await api(`/rental/bookings/${id}/invoice`, { method: "POST", body: { vatPercent: Number(percent) } });
      setTick((n) => n + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    }
  }
  return (
    <section aria-label={t("invoice.title")}>
      <h3>{t("invoice.title")}</h3>
      {p.made ? (
        <Notice tone="info">
          {p.made.number
            ? t("invoice.made", { number: p.made.number, amount: money(currency, p.made.totalCents) })
            : t("invoice.madeNoNumber", { amount: money(currency, p.made.totalCents) })}
        </Notice>
      ) : !p.accountingOn ? (
        <Notice tone="info">{t("invoice.accountingOff")}</Notice>
      ) : !p.billable ? (
        <Notice tone="info">{t("invoice.notYet")}</Notice>
      ) : (
        <>
          <Body>{t("invoice.prices")}</Body>
          <ul>
            {p.lines.map((l) => (
              <li key={l.description}>
                {l.description}: {money(currency, l.netCents)}
              </li>
            ))}
          </ul>
          <SelectField
            label={t("invoice.rate")}
            value={percent}
            onChange={setPercent}
            options={p.rates.map((r) => ({ value: String(r), label: t("invoice.rateOption", { percent: r }) }))}
          />
          <Body>{t("invoice.net", { amount: money(currency, p.netCents) })}</Body>
          <Body>{t("invoice.vat", { percent: p.vatPercent, amount: money(currency, p.vatCents) })}</Body>
          <Body>{t("invoice.total", { amount: money(currency, p.totalCents) })}</Body>
          {p.depositCents > 0 ? <Body>{t("invoice.deposit", { amount: money(currency, p.depositCents) })}</Body> : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {p.may ? (
            <Actions>
              <Button onClick={() => void make()}>{t("invoice.make")}</Button>
            </Actions>
          ) : null}
        </>
      )}
    </section>
  );
}
