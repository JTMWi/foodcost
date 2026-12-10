import { useEffect, useState } from "react";
import { Actions, Body, Button, ButtonLink, FilterChips, Figure, Line, Notice, ScreenHeader, SelectField, TextField } from "@foodcost/ui";
import { api, ApiError, type StocktakeHead } from "../api.ts";
import type { Company } from "../App.tsx";
import { money, qty, signedMoney, signedQty } from "../format.ts";

type Tab = "value" | "usage" | "waste";
const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0 ? "The numbers need signal." : e instanceof Error ? e.message : "Something went wrong.";
/** Spreadsheets set to a decimal comma (as in Belgium) want semicolons. */
const csv = (path: string) =>
  `/api/kitchen/stock/reports/${path}${path.includes("?") ? "&" : "?"}format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const shortDay = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms);

/** What the stock is worth, where it went between two stocktakes, and what was thrown away. Managers and up. */
export function Numbers({ company, go }: { company: Company; go: (path: string) => void }) {
  const [tab, setTab] = useState<Tab>("value");
  return (
    <>
      <ScreenHeader kicker="Inventory" title="Numbers" />
      <Body>
        <FilterChips
          label="Show"
          value={tab}
          onChange={setTab}
          options={[
            { value: "value", label: "Worth" },
            { value: "usage", label: "Usage" },
            { value: "waste", label: "Thrown away" },
          ]}
        />
        {tab === "value" ? (
          <Worth currency={company.currency} />
        ) : tab === "usage" ? (
          <Usage currency={company.currency} />
        ) : (
          <Waste currency={company.currency} />
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            Back
          </Button>
        </Actions>
      </Body>
    </>
  );
}

interface ValueReport {
  sites: {
    id: string;
    name: string;
    valueCents: number;
    unpriced: number;
    locations: {
      id: string;
      name: string;
      valueCents: number;
      items: { itemId: string; name: string; qty: number; unit: string; valueCents: number | null }[];
    }[];
  }[];
  valueCents: number;
  unpriced: number;
}

function Worth({ currency }: { currency: string }) {
  const [v, setV] = useState<ValueReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<ValueReport>("/kitchen/stock/reports/value").then(setV, (e) => setError(errorText(e)));
  }, []);
  if (error) return <Notice tone="error">{error}</Notice>;
  if (!v) return <p>Loading…</p>;
  return (
    <>
      <Figure
        value={money(v.valueCents, currency)}
        caption={
          <>
            stock on hand at today's prices
            {v.unpriced ? (
              <span className="fc-block fc-muted">
                {v.unpriced} {v.unpriced === 1 ? "item has" : "items have"} no price and {v.unpriced === 1 ? "is" : "are"} left out
              </span>
            ) : null}
          </>
        }
      />
      {v.sites.map((s) => (
        <section key={s.id}>
          {v.sites.length > 1 ? (
            <h2 className="fc-h2">
              {s.name}: {money(s.valueCents, currency)}
            </h2>
          ) : null}
          {s.locations.map((l) => (
            <div key={l.id} className="inv-group">
              <Line total label={l.name} value={money(l.valueCents, currency)} />
              {l.items.map((i) => (
                <Line
                  key={i.itemId}
                  label={i.name}
                  sub={`${qty(i.qty)} ${i.unit}`}
                  value={i.valueCents == null ? "no price" : money(i.valueCents, currency)}
                />
              ))}
              {l.items.length === 0 ? <p className="fc-muted">Nothing kept here.</p> : null}
            </div>
          ))}
        </section>
      ))}
      <Actions>
        <ButtonLink href={csv("value")} download>
          Download as a spreadsheet (CSV)
        </ButtonLink>
      </Actions>
    </>
  );
}

interface UsageLine {
  itemId: string;
  name: string;
  unit: string;
  opening: number;
  received: number;
  closing: number;
  used: number;
  expected: number;
  wasted: number;
  gap: number;
  usedCents: number | null;
  gapCents: number | null;
  placesLeftOut: number;
}
interface UsageReport {
  from: StocktakeHead;
  to: StocktakeHead;
  items: UsageLine[];
  notInBoth: { itemId: string; name: string }[];
  usedCents: number;
  expectedCents: number;
  wastedCents: number;
  gapCents: number;
  unpriced: number;
}

function Usage({ currency }: { currency: string }) {
  const [takes, setTakes] = useState<StocktakeHead[] | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [u, setU] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ recent: StocktakeHead[] }>("/kitchen/stocktakes").then(
      (r) => {
        const done = r.recent.filter((t) => t.status === "finished");
        setTakes(done);
        if (done.length >= 2) {
          setFrom(done[1]!.id);
          setTo(done[0]!.id);
        }
      },
      (e) => setError(errorText(e)),
    );
  }, []);
  useEffect(() => {
    if (!from || !to) return;
    setU(null);
    setError(null);
    api<UsageReport>(`/kitchen/stock/reports/usage?from=${from}&to=${to}`).then(setU, (e) => setError(errorText(e)));
  }, [from, to]);
  if (!takes) return error ? <Notice tone="error">{error}</Notice> : <p>Loading…</p>;
  if (takes.length < 2)
    return (
      <p className="fc-lead">
        Usage is worked out between two stocktakes. Finish {takes.length ? "one more" : "two"} to see what was used and what the records
        can't explain.
      </p>
    );
  const options = takes.map((t) => ({ value: t.id, label: `${shortDay(t.endedAt ?? t.startedAt)}${t.note ? `, ${t.note}` : ""}` }));
  return (
    <>
      <SelectField label="From the stocktake of" value={from} onChange={setFrom} options={options} />
      <SelectField label="To the stocktake of" value={to} onChange={setTo} options={options} />
      {error ? <Notice tone="error">{error}</Notice> : null}
      {u ? (
        <>
          <Figure
            value={money(Math.abs(u.gapCents), currency)}
            caption={
              <>
                {u.gapCents < 0 ? "more left than the records say" : "gone without a record"}, at today's prices
                <span className="fc-block fc-muted">
                  used {money(u.usedCents, currency)}; recipes and sales account for {money(u.expectedCents, currency)}, thrown away{" "}
                  {money(u.wastedCents, currency)}
                </span>
              </>
            }
          />
          <p className="fc-muted">
            Used is the first count plus deliveries minus the second count. Sales only count when they are recorded; until a till sends
            them, only what was made counts.
          </p>
          {u.items.map((l) => (
            <Line
              key={l.itemId}
              status={l.gap > 0 ? "bad" : "good"}
              label={<strong>{l.name}</strong>}
              sub={`Used ${qty(l.used)} ${l.unit}: recipes and sales ${qty(l.expected)}, thrown away ${qty(l.wasted)}${l.placesLeftOut ? `. ${l.placesLeftOut} ${l.placesLeftOut === 1 ? "place" : "places"} counted only once, left out` : ""}`}
              value={
                <>
                  {signedQty(-l.gap)} {l.unit}
                  {l.gapCents != null ? <span className="fc-block fc-muted">{signedMoney(-l.gapCents, currency)}</span> : null}
                </>
              }
            />
          ))}
          {u.items.length === 0 ? <p className="fc-muted">No item was counted in both stocktakes.</p> : null}
          {u.notInBoth.length ? (
            <p className="fc-muted">Counted in only one of the two, so left out: {u.notInBoth.map((x) => x.name).join(", ")}.</p>
          ) : null}
          <Actions>
            <ButtonLink href={csv(`usage?from=${from}&to=${to}`)} download>
              Download as a spreadsheet (CSV)
            </ButtonLink>
          </Actions>
        </>
      ) : error ? null : (
        <p>Working it out…</p>
      )}
    </>
  );
}

interface WasteReport {
  reasons: {
    reason: string;
    times: number;
    valueCents: number;
    items: { itemId: string; name: string; qty: number; unit: string; valueCents: number | null }[];
  }[];
  valueCents: number;
  unpriced: number;
}

function Waste({ currency }: { currency: string }) {
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [from, setFrom] = useState(() => isoDay(new Date(Date.now() - 29 * 86_400_000)));
  const [w, setW] = useState<WasteReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!from || !to) return;
    setError(null);
    api<WasteReport>(`/kitchen/stock/reports/waste?from=${from}&to=${to}`).then(setW, (e) => {
      setW(null);
      setError(errorText(e));
    });
  }, [from, to]);
  return (
    <>
      <div className="fc-row">
        <TextField label="From" type="date" value={from} onChange={setFrom} />
        <TextField label="To" type="date" value={to} onChange={setTo} />
      </div>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {w ? (
        <>
          <Figure
            value={money(w.valueCents, currency)}
            caption={
              <>
                thrown away, at today's prices
                {w.unpriced ? <span className="fc-block fc-muted">{w.unpriced} without a price left out</span> : null}
              </>
            }
          />
          {w.reasons.map((r) => (
            <div key={r.reason} className="inv-group">
              <Line total label={r.reason} sub={`${r.times} ${r.times === 1 ? "time" : "times"}`} value={money(r.valueCents, currency)} />
              {r.items.map((i) => (
                <Line
                  key={i.itemId}
                  label={i.name}
                  sub={`${qty(i.qty)} ${i.unit}`}
                  value={i.valueCents == null ? "no price" : money(i.valueCents, currency)}
                />
              ))}
            </div>
          ))}
          {w.reasons.length === 0 ? <p className="fc-muted">Nothing was thrown away in these days.</p> : null}
          <Actions>
            <ButtonLink href={csv(`waste?from=${from}&to=${to}`)} download>
              Download as a spreadsheet (CSV)
            </ButtonLink>
          </Actions>
        </>
      ) : null}
    </>
  );
}
