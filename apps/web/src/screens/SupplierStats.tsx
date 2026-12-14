import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  ChangeBar,
  FilterChips,
  Line,
  LinkLine,
  Notice,
  ScreenHeader,
  textsOf,
  unitShort,
} from "@foodcost/ui";
import { api, editsPrices } from "../api.ts";
import { money, signedPercent } from "../format.ts";
import en from "../locales/en/supplierStats.json";

const t = textsOf("web", en);

type Period = "30" | "90" | "365" | "year";
interface Item {
  ingredientId: string;
  name: string;
  percent: number;
  from: { cents: number; per: string };
  to: { cents: number; per: string };
  changes: number;
}
interface Supplier {
  vendorId: string | null;
  name: string;
  products: number;
  up: number;
  down: number;
  same: number;
  averagePercent: number;
  changes: number;
  items: Item[];
}
/** What was bought, the weighted price change and how orders came in (supplier statistics, phase 4). */
interface OverviewRow {
  vendorId: string | null;
  name: string;
  spend: { invoices: number; goodsCents: number; chargesCents: number } | null;
  weighted: { percent: number; coveredCents: number } | null;
  averagePercent: number | null;
  reliability: {
    orders: number;
    lines: number;
    linesShort: number;
    fillPercent: number | null;
    averageDays: number | null;
  } | null;
}
interface Answer {
  period: Period;
  suppliers: Supplier[];
  previous: { suppliers: Supplier[] } | null;
}

/** Price changes per supplier over a period (supplier statistics, phase 1). Only for people who read reports and see prices. */
export function SupplierStats({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [period, setPeriod] = useState<Period>("30");
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [overview, setOverview] = useState<OverviewRow[]>([]);
  useEffect(() => {
    setData(null);
    setOverview([]);
    api<Answer>(`/kitchen/reports/suppliers/prices?period=${period}`).then(setData, (e: Error) => setError(e.message));
    // The extra figures are worth showing when they come, and the page is whole without them.
    api<{ suppliers: OverviewRow[] }>(`/kitchen/reports/suppliers/overview?period=${period}`).then(
      (o) => setOverview(o.suppliers),
      () => {},
    );
  }, [period]);
  const facts = (o: OverviewRow) => (
    <>
      {o.spend ? (
        <p className="fc-line__sub">
          {t("supplierStats.bought", { count: o.spend.invoices, amount: money(o.spend.goodsCents, currency) })}
          {o.spend.chargesCents ? ` ${t("supplierStats.charges", { amount: money(o.spend.chargesCents, currency) })}` : ""}
        </p>
      ) : null}
      {o.weighted ? (
        <p className="fc-line__sub">
          {t("supplierStats.weighted", { percent: signedPercent(o.weighted.percent), amount: money(o.weighted.coveredCents, currency) })}
        </p>
      ) : null}
      {o.reliability ? (
        <p className="fc-line__sub">
          {[
            t("supplierStats.ordersReceived", { count: o.reliability.orders }),
            o.reliability.fillPercent != null ? t("supplierStats.cameIn", { percent: o.reliability.fillPercent }) : "",
            t("supplierStats.linesShort", { count: o.reliability.linesShort }),
            o.reliability.averageDays != null ? t("supplierStats.daysToDeliver", { count: o.reliability.averageDays }) : "",
          ]
            .filter(Boolean)
            .join(" ")}
        </p>
      ) : null}
    </>
  );
  const overviewOf = (s: Supplier) => (s.vendorId ? overview.find((o) => o.vendorId === s.vendorId) : undefined);
  // Bought from, or delivered by, someone the price list does not follow (a supplier name typed on an invoice).
  const others = overview.filter((o) => !o.vendorId || !(data?.suppliers ?? []).some((s) => s.vendorId === o.vendorId));
  const suppliers = data?.suppliers ?? [];
  // Every bar is drawn against the biggest average on the screen, so the suppliers can be compared by eye.
  const max = Math.max(0, ...suppliers.map((s) => Math.abs(s.averagePercent)));
  const nameOf = (s: Supplier) => s.name || (s.vendorId ? t("supplierStats.removedSupplier") : t("supplierStats.noSupplier"));
  const before = (s: Supplier) => {
    if (!data?.previous) return null;
    const p = data.previous.suppliers.find((x) => x.vendorId === s.vendorId);
    return p ? t("supplierStats.lastYear", { percent: signedPercent(p.averagePercent) }) : t("supplierStats.lastYearNothing");
  };
  return (
    <>
      <ScreenHeader kicker={t("supplierStats.prices")} title={t("supplierStats.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <p className="fc-lead">{t("supplierStats.lead")}</p>
        <FilterChips
          label={t("supplierStats.period")}
          value={period}
          onChange={setPeriod}
          options={[
            { value: "30", label: t("supplierStats.30Days") },
            { value: "90", label: t("supplierStats.90Days") },
            { value: "365", label: t("supplierStats.12Months") },
            { value: "year", label: t("supplierStats.thisYear") },
          ]}
        />
        {!data && !error ? <p>{t("supplierStats.loading")}</p> : null}
        {data && !suppliers.length ? <p>{t("supplierStats.nothingYet")}</p> : null}
        {suppliers.map((s) => (
          <section key={s.vendorId ?? ""} className="fc-compare" aria-label={nameOf(s)}>
            <Line
              status={s.averagePercent > 0 ? "attention" : "good"}
              label={<strong>{nameOf(s)}</strong>}
              sub={[
                t("supplierStats.products", { count: s.products, up: s.up, down: s.down, same: s.same }),
                s.changes ? t("supplierStats.standsOn", { count: s.changes }) : t("supplierStats.standsOnNone"),
                before(s),
              ]
                .filter(Boolean)
                .join(" ")}
              value={t("supplierStats.onAverage", { percent: signedPercent(s.averagePercent) })}
            />
            <ChangeBar value={s.averagePercent} max={max} />
            {overviewOf(s) ? facts(overviewOf(s)!) : null}
            <details className="fc-details">
              <summary>{t("supplierStats.showProducts", { name: nameOf(s) })}</summary>
              {s.items.map((i) => {
                const per = unitShort(i.to.per);
                const sub = i.changes
                  ? t("supplierStats.fromTo", { from: money(i.from.cents, currency), to: money(i.to.cents, currency), per })
                  : t("supplierStats.unchanged", { price: money(i.to.cents, currency), per });
                return editsPrices(role) ? (
                  <LinkLine
                    key={i.ingredientId}
                    href={`#prices/${i.ingredientId}`}
                    onOpen={() => go(`prices/${i.ingredientId}`)}
                    label={i.name}
                    sub={sub}
                    value={signedPercent(i.percent)}
                  />
                ) : (
                  <Line key={i.ingredientId} label={i.name} sub={sub} value={signedPercent(i.percent)} />
                );
              })}
            </details>
          </section>
        ))}
        {data && others.length ? <h2 className="fc-h2">{t("supplierStats.alsoBoughtFrom")}</h2> : null}
        {data
          ? others.map((o) => (
              <section key={o.vendorId ?? `name:${o.name}`} className="fc-compare" aria-label={o.name || t("supplierStats.noSupplier")}>
                <Line label={<strong>{o.name || t("supplierStats.noSupplier")}</strong>} value="" />
                {facts(o)}
              </section>
            ))
          : null}
        <Actions>
          {overview.length ? (
            <ButtonLink
              href={`/api/kitchen/reports/suppliers/overview?period=${period}&format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`}
              download
            >
              {t("supplierStats.downloadOverview")}
            </ButtonLink>
          ) : null}
          {suppliers.length ? (
            <ButtonLink
              href={`/api/kitchen/reports/suppliers/prices?period=${period}&format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`}
              download
            >
              {t("supplierStats.download")}
            </ButtonLink>
          ) : null}
          <Button variant="secondary" onClick={() => go("prices/suppliers")}>
            {t("supplierStats.compare")}
          </Button>
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("supplierStats.backToPrices")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
