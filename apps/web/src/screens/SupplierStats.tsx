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
  useEffect(() => {
    setData(null);
    api<Answer>(`/kitchen/reports/suppliers/prices?period=${period}`).then(setData, (e: Error) => setError(e.message));
  }, [period]);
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
        <Actions>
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
