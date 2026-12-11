import { useEffect, useState } from "react";
import { Actions, Body, Button, FilterChips, Line, LinkLine, Notice, ScreenHeader, TextField } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { money, parseNumber, shortDate, signedPercent } from "../format.ts";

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
    ? `${money(p.unitPrice.cents, currency)} / ${p.unitPrice.per}`
    : p.priceCents != null
      ? money(p.priceCents, currency)
      : "no price";
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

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
  const reach = [
    a.recipes.length ? plural(a.recipes.length, "recipe", "recipes") : "",
    a.menuItems.length ? plural(a.menuItems.length, "dish", "dishes") : "",
  ]
    .filter(Boolean)
    .join(" and ");
  return (
    <Notice>
      Up {a.thresholdPercent}% or more in the last {a.windowDays} days: {names}
      {a.ingredients.length > 3 ? ` and ${a.ingredients.length - 3} more` : ""}.
      {reach ? ` ${reach} ${a.recipes.length + a.menuItems.length === 1 ? "costs" : "cost"} more because of it.` : ""}{" "}
      <a
        href="#prices/changes"
        onClick={(e) => {
          e.preventDefault();
          go("prices/changes");
        }}
      >
        See all price changes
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
    if (v == null || v <= 0) return setError("Enter a percentage above 0, for example 10.");
    try {
      const r = await api<{ thresholdPercent: number }>("/kitchen/price-alerts/threshold", { method: "PUT", body: { percent: v } });
      setSaved(`Saved. Rises of ${r.thresholdPercent}% or more are flagged.`);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Something went wrong.");
    }
  }
  const limit = alerts?.thresholdPercent ?? 10;
  return (
    <>
      <ScreenHeader kicker="Prices" title="Price changes" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <FilterChips
          label="Period"
          value={days}
          onChange={setDays}
          options={[
            { value: "30", label: "30 days" },
            { value: "90", label: "90 days" },
            { value: "365", label: "A year" },
          ]}
        />
        {(list ?? []).map((c) => (
          <LinkLine
            key={c.ingredientId}
            href={`#prices/${c.ingredientId}`}
            onOpen={() => go(`prices/${c.ingredientId}`)}
            status={c.percent != null && c.percent >= limit ? "bad" : "good"}
            label={<strong>{c.name}</strong>}
            sub={`${perUnit(c.from, currency)} → ${perUnit(c.to, currency)}, last changed ${shortDate(c.lastChange)}`}
            value={c.percent == null ? "New price" : signedPercent(c.percent)}
          />
        ))}
        {list && list.length === 0 ? <p>No prices changed in this period.</p> : null}
        {list === null && !error ? <p>Loading…</p> : null}
        {alerts?.editable ? (
          <>
            <h2 className="fc-h2">When to flag a rise</h2>
            {saved ? <Notice>{saved}</Notice> : null}
            <TextField label="Flag rises of this many percent or more" value={threshold} onChange={setThreshold} inputMode="decimal" />
            <Actions>
              <Button variant="secondary" onClick={() => void saveThreshold()}>
                Save
              </Button>
            </Actions>
          </>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("prices")}>
            Back to prices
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
      <h2 className="fc-h2">Price history</h2>
      {[...points].reverse().map((p, i) => (
        <Line
          key={i}
          label={p.at == null ? "Before" : shortDate(p.at)}
          sub={
            p.priceCents != null && p.packQty && p.packUnit ? `${money(p.priceCents, currency)} for ${p.packQty} ${p.packUnit}` : undefined
          }
          value={perUnit(p, currency)}
        />
      ))}
    </>
  );
}

/** On a recipe or dish: what it cost at the start of the period and now. */
export function CostTrend({ path, currency, per }: { path: string; currency: string; per: string }) {
  const [t, setT] = useState<Trend | null>(null);
  useEffect(() => {
    api<Trend>(path).then(setT, () => {});
  }, [path]);
  if (!t || t.points.length < 2) return null;
  const first = t.points[0]!;
  const last = t.points.at(-1)!;
  if (first.cents == null || last.cents == null || Math.abs(last.cents - first.cents) < 0.5) return null;
  const pct = first.cents ? ((last.cents - first.cents) / first.cents) * 100 : null;
  const mover = t.movers?.[0];
  return (
    <>
      <h2 className="fc-h2">Cost over {t.days} days</h2>
      <Line
        status={last.cents > first.cents ? "bad" : "good"}
        label={`${money(first.cents, currency)} → ${money(last.cents, currency)} ${per}`}
        {...(mover
          ? { sub: `Moved most by ${mover.name} (${mover.changeCents > 0 ? "+" : "−"}${money(Math.abs(mover.changeCents), currency)})` }
          : {})}
        value={pct == null ? "" : signedPercent(pct)}
      />
    </>
  );
}
