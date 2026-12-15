import { useEffect, useState } from "react";
import { Actions, Body, Button, FilterChips, Line, LinkLine, Notice, ScreenHeader, TextField, textsOf, unitShort } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { money, parseNumber, shortDate, signedPercent } from "../format.ts";
import en from "../locales/en/priceHistory.json";

const t = textsOf("web", en);

interface Point {
  at: number | null;
  priceCents: number | null;
  packQty: number | null;
  packUnit: string | null;
  unitPrice: { cents: number; per: string } | null;
  source: string | null;
}
interface Change {
  ingredientId: string;
  name: string;
  from: Point;
  to: Point;
  percent: number | null;
  lastChange: number;
}
interface Alerts {
  thresholdPercent: number;
  windowDays: number;
  ingredients: Change[];
  recipes: { id: string; name: string }[];
  menuItems: { id: string; name: string }[];
  editable: boolean;
}
interface Trend {
  points: { at: number; cents: number | null; incomplete: boolean }[];
  movers?: { name: string; changeCents: number }[];
  days: number;
}

const perUnit = (p: Point, currency: string) =>
  p.unitPrice
    ? `${money(p.unitPrice.cents, currency)} / ${unitShort(p.unitPrice.per)}`
    : p.priceCents != null
      ? money(p.priceCents, currency)
      : t("priceHistory.noPrice");

/** On the price list: prices that rose by the alert percentage in the last 30 days. */
export function PriceAlertNotice({ go }: { go: (path: string) => void }) {
  const [a, setA] = useState<Alerts | null>(null);
  useEffect(() => {
    api<Alerts>("/kitchen/price-alerts").then(setA, () => {});
  }, []);
  if (!a || a.ingredients.length === 0) return null;
  const names = a.ingredients
    .slice(0, 3)
    .map((x) => `${x.name} (${signedPercent(x.percent!)})`)
    .join(", ");
  const recipes = a.recipes.length ? t("priceHistory.nRecipes", { count: a.recipes.length }) : "";
  const dishes = a.menuItems.length ? t("priceHistory.nDishes", { count: a.menuItems.length }) : "";
  const reach = recipes && dishes ? t("priceHistory.and", { recipes, dishes }) : recipes || dishes;
  const about = { thresholdPercent: a.thresholdPercent, windowDays: a.windowDays, names };
  return (
    <Notice>
      {a.ingredients.length > 3
        ? t("priceHistory.andMore", { ...about, more: a.ingredients.length - 3 })
        : t("priceHistory.upOrMoreInTheLast", about)}{" "}
      {reach ? `${t("priceHistory.costMoreBecauseOfIt", { reach, count: a.recipes.length + a.menuItems.length })} ` : ""}
      <a
        href="#prices/changes"
        onClick={(e) => {
          e.preventDefault();
          go("prices/changes");
        }}
      >
        {t("priceHistory.seeAllPriceChanges")}
      </a>
    </Notice>
  );
}

/** All price changes in a window, biggest first. */
export function PriceChanges({ currency, go }: { currency: string; go: (path: string) => void }) {
  const [days, setDays] = useState<"30" | "90" | "365">("30");
  const [list, setList] = useState<Change[] | null>(null);
  const [alerts, setAlerts] = useState<Alerts | null>(null);
  const [threshold, setThreshold] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    setList(null);
    api<Change[]>(`/kitchen/price-changes?days=${days}`).then(setList, (e: Error) => setError(e.message));
  }, [days]);
  useEffect(() => {
    api<Alerts>("/kitchen/price-alerts").then(
      (a) => {
        setAlerts(a);
        setThreshold(String(a.thresholdPercent));
      },
      () => {},
    );
  }, []);
  async function saveThreshold() {
    const v = parseNumber(threshold);
    if (v == null || v <= 0) return setError(t("priceHistory.enterAPercentageAbove0For"));
    try {
      const r = await api<{ thresholdPercent: number }>("/kitchen/price-alerts/threshold", { method: "PUT", body: { percent: v } });
      setSaved(t("priceHistory.savedRisesOfOrMoreAre", { thresholdPercent: r.thresholdPercent }));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : t("priceHistory.somethingWentWrong"));
    }
  }
  const limit = alerts?.thresholdPercent ?? 10;
  return (
    <>
      <ScreenHeader kicker={t("priceHistory.prices")} title={t("priceHistory.priceChanges")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <FilterChips
          label={t("priceHistory.period")}
          value={days}
          onChange={setDays}
          options={[
            { value: "30", label: t("priceHistory.30Days") },
            { value: "90", label: t("priceHistory.90Days") },
            { value: "365", label: t("priceHistory.aYear") },
          ]}
        />
        {(list ?? []).map((c) => (
          <LinkLine
            key={c.ingredientId}
            href={`#prices/${c.ingredientId}`}
            onOpen={() => go(`prices/${c.ingredientId}`)}
            status={c.percent != null && c.percent >= limit ? "bad" : "good"}
            label={<strong>{c.name}</strong>}
            sub={t("priceHistory.lastChanged", {
              from: perUnit(c.from, currency),
              to: perUnit(c.to, currency),
              lastChange: shortDate(c.lastChange),
            })}
            value={c.percent == null ? t("priceHistory.newPrice") : signedPercent(c.percent)}
          />
        ))}
        {list && list.length === 0 ? <p>{t("priceHistory.noPricesChangedInThisPeriod")}</p> : null}
        {list === null && !error ? <p>{t("priceHistory.loading")}</p> : null}
        {alerts?.editable ? (
          <>
            <h2 className="fc-h2">{t("priceHistory.whenToFlagARise")}</h2>
            {saved ? <Notice toast>{saved}</Notice> : null}
            <TextField label={t("priceHistory.flagRisesOfThisManyPercent")} value={threshold} onChange={setThreshold} inputMode="decimal" />
            <Actions>
              <Button variant="secondary" onClick={() => void saveThreshold()}>
                {t("priceHistory.save")}
              </Button>
            </Actions>
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("priceHistory.backToPrices")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** On the ingredient form: each price it has had. */
export function PriceHistoryBlock({ id, currency }: { id: string; currency: string }) {
  const [points, setPoints] = useState<Point[] | null>(null);
  useEffect(() => {
    api<{ points: Point[] }>(`/kitchen/ingredients/${id}/price-history`).then(
      (h) => setPoints(h.points),
      () => {},
    );
  }, [id]);
  if (!points || points.length < 2) return null;
  return (
    <>
      <h2 className="fc-h2">{t("priceHistory.priceHistory")}</h2>
      {[...points].reverse().map((p, i) => (
        <Line
          key={i}
          label={p.at == null ? t("priceHistory.before") : shortDate(p.at)}
          sub={
            p.priceCents != null && p.packQty && p.packUnit
              ? t("priceHistory.for", { priceCents: money(p.priceCents, currency), packQty: p.packQty, packUnit: unitShort(p.packUnit) })
              : undefined
          }
          value={perUnit(p, currency)}
        />
      ))}
    </>
  );
}

/** On a recipe or dish: what it cost at the start of the period and now. */
export function CostTrend({ path, currency, per }: { path: string; currency: string; per: "serving" | "portion" }) {
  const [trend, setTrend] = useState<Trend | null>(null);
  useEffect(() => {
    api<Trend>(path).then(setTrend, () => {});
  }, [path]);
  if (!trend || trend.points.length < 2) return null;
  const first = trend.points[0]!;
  const last = trend.points.at(-1)!;
  if (first.cents == null || last.cents == null || Math.abs(last.cents - first.cents) < 0.5) return null;
  const pct = first.cents ? ((last.cents - first.cents) / first.cents) * 100 : null;
  const mover = trend.movers?.[0];
  return (
    <>
      <h2 className="fc-h2">{t("priceHistory.costOverDays", { days: trend.days })}</h2>
      <Line
        status={last.cents > first.cents ? "bad" : "good"}
        label={t(per === "serving" ? "priceHistory.fromToPerServing" : "priceHistory.fromToPerPortion", {
          from: money(first.cents, currency),
          to: money(last.cents, currency),
        })}
        {...(mover
          ? {
              sub: t("priceHistory.movedMostBy", {
                name: mover.name,
                value: mover.changeCents > 0 ? "+" : "−",
                money: money(Math.abs(mover.changeCents), currency),
              }),
            }
          : {})}
        value={pct == null ? "" : signedPercent(pct)}
      />
    </>
  );
}
