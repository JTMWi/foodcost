import { useState } from "react";
import { ButtonLink, Line, RecordGate, SelectField, textsOf, useRecord } from "@foodcost/ui";
import { api } from "../api.ts";
import { money } from "../format.ts";
import en from "../locales/en/mealplan.json";

const t = textsOf("web", en);

interface ShoppingLine {
  ingredientId: string;
  name: string;
  vendorName: string;
  groupName: string;
  unit: string;
  demand: number;
  have: number;
  onOrder: number;
  need: number;
  counted: boolean;
  picks: { packs: number; packQty: number; packUnit: string; packPriceCents?: number | null }[];
  other: { qty: number; unit: string }[];
  recipes: string[];
}
interface Shopping {
  lines: ShoppingLine[];
  left: string[];
  dishes: number;
  totalCents?: number;
}

const amount = (n: number, unit: string) => `${n.toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit}`;

/** The shopping list of the week on show: worked out by the server on every ask, grouped here as the person chooses. Nothing is saved. */
export function MealShopping({ siteId, from, currency }: { siteId: string; from: string; currency: string }) {
  const [by, setBy] = useState<"vendor" | "group" | "name">("vendor");
  const list = useRecord<Shopping>(
    () => api<Shopping>(`/kitchen/mealplan/shopping?siteId=${encodeURIComponent(siteId)}&from=${from}`),
    `mealplan-shopping-${siteId}-${from}`,
  );
  const comma = (1.5).toLocaleString().includes(",") ? "&sep=semicolon" : "";
  return (
    <section className="fc-mealplan__shopping" aria-label={t("mealplan.shop.title")}>
      <h2>{t("mealplan.shop.title")}</h2>
      <RecordGate record={list}>
        {(s) => {
          if (!s) return null;
          const buy = s.lines.filter((l) => l.need > 0 || l.other.length > 0);
          const key = (l: ShoppingLine) => (by === "vendor" ? l.vendorName : by === "group" ? l.groupName : "");
          const none = by === "vendor" ? t("mealplan.shop.noSupplier") : t("mealplan.shop.noGroup");
          const sections = [...new Set(buy.map(key))]
            .sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
            .map((k) => ({ name: k, lines: buy.filter((l) => key(l) === k) }));
          return (
            <>
              <p className="fc-line__sub">{t("mealplan.shop.intro", { count: s.dishes })}</p>
              <SelectField
                label={t("mealplan.shop.groupBy")}
                value={by}
                onChange={(v) => setBy(v as typeof by)}
                options={[
                  { value: "vendor", label: t("mealplan.shop.bySupplier") },
                  { value: "group", label: t("mealplan.shop.byGroup") },
                  { value: "name", label: t("mealplan.shop.byName") },
                ]}
              />
              {buy.length === 0 ? <p>{t("mealplan.shop.nothing")}</p> : null}
              {sections.map((sec) => (
                <div key={sec.name} className="fc-mealplan__shopgroup">
                  {by !== "name" ? <h3>{sec.name || none}</h3> : null}
                  {sec.lines.map((l) => {
                    const parts = [
                      t("mealplan.shop.needed", { amount: amount(l.demand, l.unit) }),
                      l.counted ? t("mealplan.shop.inStock", { amount: amount(l.have, l.unit) }) : t("mealplan.shop.notCounted"),
                      ...(l.onOrder > 0 ? [t("mealplan.shop.onOrder", { amount: amount(l.onOrder, l.unit) })] : []),
                      ...l.other.map((o) => t("mealplan.shop.other", { amount: amount(o.qty, o.unit) })),
                    ];
                    const value = l.picks.length
                      ? l.picks.map((p) => `${p.packs} × ${amount(p.packQty, p.packUnit)}`).join(" + ")
                      : l.need > 0
                        ? amount(l.need, l.unit)
                        : "";
                    return <Line key={l.ingredientId} label={<strong>{l.name}</strong>} sub={parts.join(" · ")} value={value} />;
                  })}
                </div>
              ))}
              {s.left.length ? <p className="fc-line__sub">{t("mealplan.shop.left", { names: s.left.join(", ") })}</p> : null}
              {s.totalCents != null ? <p>{t("mealplan.shop.total", { amount: money(s.totalCents, currency) })}</p> : null}
              {buy.length ? (
                <p className="fc-mealplan__shopactions">
                  <ButtonLink
                    variant="secondary"
                    href={`/api/kitchen/mealplan/shopping?siteId=${encodeURIComponent(siteId)}&from=${from}&format=csv${comma}`}
                    download
                  >
                    {t("mealplan.shop.download")}
                  </ButtonLink>
                </p>
              ) : null}
            </>
          );
        }}
      </RecordGate>
    </section>
  );
}
