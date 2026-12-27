import { recipesOn } from "../recipes.ts";
import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  FilterChips,
  Figure,
  useStockGroup,
  type StockGroupChoice,
  Line,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  unitShort,
  dateLocale,
  wasteName,
} from "@foodcost/ui";
import { GroupChips } from "../GroupChips.tsx";
import { api, ApiError, type StocktakeHead } from "../api.ts";
import type { Company } from "../App.tsx";
import { money, qty, signedMoney, signedQty } from "../format.ts";
import en from "../locales/en/numbers.json";

const t = textsOf("inventory", en);

type Tab = "value" | "usage" | "waste" | "check";
const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0
    ? t("numbers.theNumbersNeedSignal")
    : e instanceof Error
      ? e.message
      : t("numbers.somethingWentWrong");
/** Spreadsheets set to a decimal comma (as in Belgium) want semicolons. */
const csv = (path: string, group: StockGroupChoice) =>
  `/api/kitchen/stock/reports/${path}${path.includes("?") ? "&" : "?"}format=csv${group === "all" ? "" : `&group=${group}`}${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`;
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const shortDay = (ms: number) =>
  new Intl.DateTimeFormat(dateLocale(), { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(ms);

/** What the stock is worth, where it went between two stocktakes, and what was thrown away. Managers and up. */
export function Numbers({ company, go }: { company: Company; go: (path: string) => void }) {
  const [tab, setTab] = useState<Tab>("value");
  const [group, setGroup] = useStockGroup("inventory");
  return (
    <>
      <ScreenHeader kicker={t("numbers.inventory")} title={t("numbers.numbers")} />
      <Body>
        <FilterChips
          label={t("numbers.show")}
          value={tab}
          onChange={setTab}
          options={[
            { value: "value", label: t("numbers.worth") },
            { value: "usage", label: t("numbers.usage") },
            { value: "waste", label: t("numbers.thrownAway") },
            { value: "check", label: t("numbers.check") },
          ]}
        />
        {tab === "check" ? null : <GroupChips value={group} onChange={setGroup} />}
        {tab === "check" ? (
          <Check />
        ) : tab === "value" ? (
          <Worth currency={company.currency} group={group} />
        ) : tab === "usage" ? (
          <Usage currency={company.currency} group={group} />
        ) : (
          <Waste currency={company.currency} group={group} />
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("numbers.back")}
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

function Worth({ currency, group }: { currency: string; group: StockGroupChoice }) {
  const [v, setV] = useState<ValueReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setV(null);
    api<ValueReport>(`/kitchen/stock/reports/value${group === "all" ? "" : `?group=${group}`}`).then(setV, (e) => setError(errorText(e)));
  }, [group]);
  if (error)
    return (
      <Notice tone="error" toast>
        {error}
      </Notice>
    );
  if (!v) return <p>{t("numbers.loading")}</p>;
  return (
    <>
      <Figure
        value={money(v.valueCents, currency)}
        caption={
          <>
            {t("numbers.stockOnHandAtTodayS")}
            {v.unpriced ? <span className="fc-block fc-muted">{t("numbers.itemsWithoutPriceLeftOut", { count: v.unpriced })}</span> : null}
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
                  sub={`${qty(i.qty)} ${unitShort(i.unit)}`}
                  value={i.valueCents == null ? t("numbers.noPrice") : money(i.valueCents, currency)}
                />
              ))}
              {l.items.length === 0 ? <p className="fc-muted">{t("numbers.nothingKeptHere")}</p> : null}
            </div>
          ))}
        </section>
      ))}
      <Actions>
        <ButtonLink href={csv("value", group)} download>
          {t("numbers.downloadAsASpreadsheetCsv")}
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

function Usage({ currency, group }: { currency: string; group: StockGroupChoice }) {
  const [takes, setTakes] = useState<StocktakeHead[] | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [u, setU] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ recent: StocktakeHead[] }>("/kitchen/stocktakes").then(
      (r) => {
        const done = r.recent.filter((take) => take.status === "finished");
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
    api<UsageReport>(`/kitchen/stock/reports/usage?from=${from}&to=${to}${group === "all" ? "" : `&group=${group}`}`).then(setU, (e) =>
      setError(errorText(e)),
    );
  }, [from, to, group]);
  if (!takes)
    return error ? (
      <Notice tone="error" toast>
        {error}
      </Notice>
    ) : (
      <p>{t("numbers.loading")}</p>
    );
  if (takes.length < 2) return <p className="fc-lead">{takes.length ? t("numbers.usageNeedsOneMore") : t("numbers.usageNeedsTwo")}</p>;
  const options = takes.map((take) => ({
    value: take.id,
    label: `${shortDay(take.endedAt ?? take.startedAt)}${take.note ? `, ${take.note}` : ""}`,
  }));
  return (
    <>
      <SelectField label={t("numbers.fromTheStocktakeOf")} value={from} onChange={setFrom} options={options} />
      <SelectField label={t("numbers.toTheStocktakeOf")} value={to} onChange={setTo} options={options} />
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {u ? (
        <>
          <Figure
            value={money(Math.abs(u.gapCents), currency)}
            caption={
              <>
                {u.gapCents < 0 ? t("numbers.moreLeftThanTheRecordsSay") : t("numbers.goneWithoutARecord")}
                <span className="fc-block fc-muted">
                  {t(recipesOn() ? "numbers.usedRecipesAndSalesAccountFor" : "numbers.usedAndThrownAway", {
                    usedCents: money(u.usedCents, currency),
                    expectedCents: money(u.expectedCents, currency),
                    wastedCents: money(u.wastedCents, currency),
                  })}
                </span>
              </>
            }
          />
          <p className="fc-muted">{t(recipesOn() ? "numbers.usedIsTheFirstCountPlus" : "numbers.usedIsTheFirstCountPlusAlone")}</p>
          {u.items.map((l) => (
            <Line
              key={l.itemId}
              status={l.gap > 0 ? "bad" : "good"}
              label={<strong>{l.name}</strong>}
              sub={
                l.placesLeftOut
                  ? t(recipesOn() ? "numbers.placesCountedOnce" : "numbers.placesCountedOnceAlone", {
                      used: qty(l.used),
                      unit: l.unit,
                      expected: qty(l.expected),
                      wasted: qty(l.wasted),
                      count: l.placesLeftOut,
                    })
                  : t(recipesOn() ? "numbers.usedRecipesAndSalesThrownAway" : "numbers.usedThrownAway", {
                      used: qty(l.used),
                      unit: l.unit,
                      expected: qty(l.expected),
                      wasted: qty(l.wasted),
                    })
              }
              value={
                <>
                  {signedQty(-l.gap)} {unitShort(l.unit)}
                  {l.gapCents != null ? <span className="fc-block fc-muted">{signedMoney(-l.gapCents, currency)}</span> : null}
                </>
              }
            />
          ))}
          {u.items.length === 0 ? <p className="fc-muted">{t("numbers.noItemWasCountedInBoth")}</p> : null}
          {u.notInBoth.length ? (
            <p className="fc-muted">{t("numbers.countedInOnlyOneOfThe", { names: u.notInBoth.map((x) => x.name).join(", ") })}</p>
          ) : null}
          <Actions>
            <ButtonLink href={csv(t("numbers.usageFromTo", { from, to }), group)} download>
              {t("numbers.downloadAsASpreadsheetCsv")}
            </ButtonLink>
          </Actions>
        </>
      ) : error ? null : (
        <p>{t("numbers.workingItOut")}</p>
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

function Waste({ currency, group }: { currency: string; group: StockGroupChoice }) {
  const [to, setTo] = useState(() => isoDay(new Date()));
  const [from, setFrom] = useState(() => isoDay(new Date(Date.now() - 29 * 86_400_000)));
  const [w, setW] = useState<WasteReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!from || !to) return;
    setError(null);
    api<WasteReport>(`/kitchen/stock/reports/waste?from=${from}&to=${to}${group === "all" ? "" : `&group=${group}`}`).then(setW, (e) => {
      setW(null);
      setError(errorText(e));
    });
  }, [from, to, group]);
  return (
    <>
      <div className="fc-row">
        <TextField label={t("numbers.from")} type="date" value={from} onChange={setFrom} />
        <TextField label={t("numbers.to")} type="date" value={to} onChange={setTo} />
      </div>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {w ? (
        <>
          <Figure
            value={money(w.valueCents, currency)}
            caption={
              <>
                {t("numbers.thrownAwayAtTodaySPrices")}
                {w.unpriced ? (
                  <span className="fc-block fc-muted">{t("numbers.withoutAPriceLeftOut", { unpriced: w.unpriced })}</span>
                ) : null}
              </>
            }
          />
          {w.reasons.map((r) => (
            <div key={r.reason} className="inv-group">
              <Line total label={wasteName(r.reason)} sub={t("numbers.nTimes", { count: r.times })} value={money(r.valueCents, currency)} />
              {r.items.map((i) => (
                <Line
                  key={i.itemId}
                  label={i.name}
                  sub={`${qty(i.qty)} ${unitShort(i.unit)}`}
                  value={i.valueCents == null ? t("numbers.noPrice") : money(i.valueCents, currency)}
                />
              ))}
            </div>
          ))}
          {w.reasons.length === 0 ? <p className="fc-muted">{t("numbers.nothingWasThrownAwayInThese")}</p> : null}
          <Actions>
            <ButtonLink href={csv(t("numbers.wasteFromTo", { from, to }), group)} download>
              {t("numbers.downloadAsASpreadsheetCsv")}
            </ButtonLink>
          </Actions>
        </>
      ) : null}
    </>
  );
}

interface LevelCheck {
  checked: number;
  events: number;
  differences: {
    itemId: string;
    name: string;
    unit: string;
    site: string;
    locationId: string;
    location: string;
    stored: number | null;
    fromRecord: number;
    difference: number;
    archived: boolean;
  }[];
}

/** Every stock figure worked out again from its counts and movements. Amounts only; it changes nothing. */
function Check() {
  const [c, setC] = useState<LevelCheck | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<LevelCheck>("/kitchen/stock/reports/check").then(setC, (e) => setError(errorText(e)));
  }, []);
  if (error)
    return (
      <Notice tone="error" toast>
        {error}
      </Notice>
    );
  if (!c) return <p>{t("numbers.workingItOut")}</p>;
  const sites = [...new Set(c.differences.map((d) => d.site))];
  return (
    <>
      <p>{t("numbers.checkWhat")}</p>
      {c.differences.length === 0 ? (
        <Notice>{t("numbers.checkAllRight", { count: c.checked })}</Notice>
      ) : (
        <>
          <Notice tone="error">{t("numbers.checkOff", { count: c.differences.length, checked: c.checked })}</Notice>
          <div className="inv-group">
            {c.differences.map((d) => (
              <Line
                key={`${d.itemId}|${d.locationId}`}
                label={
                  sites.length > 1
                    ? t("numbers.checkWhereSite", { name: d.name, location: d.location, site: d.site })
                    : t("numbers.checkWhere", { name: d.name, location: d.location })
                }
                sub={
                  d.stored == null
                    ? t("numbers.checkNoFigure", { fromRecord: qty(d.fromRecord), unit: unitShort(d.unit) })
                    : t("numbers.checkFigures", { stored: qty(d.stored), fromRecord: qty(d.fromRecord), unit: unitShort(d.unit) })
                }
                value={`${signedQty(d.difference)} ${unitShort(d.unit)}`}
              />
            ))}
          </div>
          <p className="fc-muted">{t("numbers.checkWhatToDo")}</p>
        </>
      )}
    </>
  );
}
