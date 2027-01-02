import { lazy, Suspense, useEffect, useRef, useState } from "react";
import {
  EmptyState,
  Actions,
  Arranged,
  Body,
  Button,
  inStockGroup,
  Line,
  LinkLine,
  Notice,
  ScreenHeader,
  TextField,
  textsOf,
  unitShort,
  useStockGroup,
  wasteName,
  type PagePart,
} from "@foodcost/ui";
import { GroupChips } from "../GroupChips.tsx";
import { api, ApiError, countsStock, type StockView } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, money, packsAndLoose, qty } from "../format.ts";
import { cachedStock, keepStock, useSite } from "../site.ts";
import { SitePicker } from "../SitePicker.tsx";
import en from "../locales/en/items.json";

const t = textsOf("inventory", en);
const ItemMap = lazy(() => import("./ItemMap.tsx"));

/**
 * Keys for a long list, for whoever works at a desk: J and K move from one item to the next, "/" goes to the search box, and Enter (the
 * browser's own) opens the item that has the focus. Nothing happens while a field has the focus or a modifier key is held.
 */
function useListKeys(box: { current: HTMLElement | null }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(input|textarea|select)$/i.test(target.tagName)) return;
      const root = box.current;
      if (!root) return;
      if (e.key === "/") {
        e.preventDefault();
        // The search box may stand outside the list (the business's template says where): the page's one search field.
        document.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
        return;
      }
      const dir = e.key === "j" || e.key === "J" ? 1 : e.key === "k" || e.key === "K" ? -1 : 0;
      if (!dir) return;
      const rows = [...root.querySelectorAll<HTMLElement>("a.fc-linkline")];
      if (!rows.length) return;
      const at = rows.findIndex((r) => r === document.activeElement || r.contains(document.activeElement));
      e.preventDefault();
      rows[Math.min(rows.length - 1, Math.max(0, at === -1 ? (dir > 0 ? 0 : rows.length - 1) : at + dir))]!.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [box]);
}

export function Items({ company, go }: { company: Company; go: (path: string) => void }) {
  const site = useSite(company);
  const [stock, setStock] = useState<StockView | null>(() => cachedStock(company.id, site.siteId));
  const [q, setQ] = useState("");
  const [group, setGroup] = useStockGroup("inventory");
  const [onlyLow, setOnlyLow] = useState(false);
  const box = useRef<HTMLDivElement | null>(null);
  useListKeys(box);
  useEffect(() => {
    api<StockView>(`/kitchen/stock${site.query}`).then(
      (v) => {
        setStock(v);
        keepStock(company.id, site.siteId, v);
      },
      () => {},
    );
  }, [company.id, site.siteId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!stock)
    return (
      <Body>
        <p>{t("items.loading")}</p>
      </Body>
    );
  const inGroup = stock.items.filter((i) => inStockGroup(i.supply, group));
  const lowCount = inGroup.filter((i) => i.low).length;
  const worth = inGroup.reduce((sum, i) => sum + (i.valueCents ?? 0), 0);
  const shown = inGroup.filter((i) => (!onlyLow || i.low) && i.name.toLowerCase().includes(q.trim().toLowerCase()));
  // The two chip rows and the search box go to the page part by name: the business's template says where they stand.
  const pieces: PagePart[] = [
    {
      block: "filterRow",
      node: (
        <>
          <GroupChips value={group} onChange={setGroup} />
          <div className="fc-chips" role="group" aria-label={t("items.showWhich")}>
            <button type="button" className="fc-chip" aria-pressed={!onlyLow} onClick={() => setOnlyLow(false)}>
              {t("items.chipAll", { count: inGroup.length })}
            </button>
            <button type="button" className="fc-chip" aria-pressed={onlyLow} onClick={() => setOnlyLow(true)}>
              {t("items.chipLow", { count: lowCount })}
            </button>
          </div>
        </>
      ),
    },
    {
      block: "search",
      node: <TextField label={t("items.findAnItem")} type="search" value={q} onChange={setQ} hint={t("items.keysHint")} />,
    },
  ];
  return (
    <>
      <ScreenHeader kicker={stock.site.name} title={t("items.everythingInStock")} />
      <Arranged kind="staff" page="list" parts={pieces}>
        <div ref={box}>
          <SitePicker choice={site} onChange={(id) => setStock(cachedStock(company.id, id))} />
          <p className="fc-muted" data-testid="stock-summary">
            {[
              t("items.summaryItems", { count: inGroup.length }),
              stock.valueCents != null ? t("items.summaryValue", { value: money(worth, company.currency) }) : null,
              t("items.summaryLow", { count: lowCount }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {shown.map((i) => (
            <LinkLine
              key={i.id}
              href={`#item/${i.id}`}
              onOpen={() => go(`item/${i.id}`)}
              status={i.low ? "bad" : "good"}
              label={<strong>{i.name}</strong>}
              sub={
                [
                  i.supply ? t("items.nonFood") : null,
                  i.minQty != null ? t("items.keep", { amount: `${qty(i.minQty)} ${unitShort(i.unit)}` }) : null,
                  i.parQty != null ? t("items.par", { amount: `${qty(i.parQty)} ${unitShort(i.unit)}` }) : null,
                  i.servings != null ? t("items.wholeServingsLeft", { count: i.servings }) : null,
                  i.drinks != null ? t(i.estimatedIn?.length ? "items.drinksLeftAbout" : "items.drinksLeft", { count: i.drinks }) : null,
                ]
                  .filter(Boolean)
                  .join(", ") || undefined
              }
              value={
                i.estimatedIn?.length
                  ? t("items.aboutAmount", { amount: packsAndLoose(i.total, i.unit, i.packName, i.packSize) })
                  : packsAndLoose(i.total, i.unit, i.packName, i.packSize)
              }
            />
          ))}
          {shown.length === 0 ? (
            <p className="fc-muted">{stock.items.length ? t("items.nothingMatches", { q }) : t("items.nothingIsCountedAtThisSite")}</p>
          ) : null}
        </div>
      </Arranged>
    </>
  );
}

interface Entry {
  eventId: string;
  at: number;
  kind: "counted" | "received" | "moved" | "wasted" | "made" | "sold";
  by: string | null;
  changes: { locationId: string; qty: number }[];
  /** Arrived after a later count of the place: the figure was left alone. */
  late?: boolean;
  counted?: number;
  before?: number | null;
  stocktakeId?: string;
  reason?: string;
  note?: string;
}
const WHAT = (): Record<Entry["kind"], string> => ({
  counted: t("items.counted"),
  received: t("items.cameIn"),
  moved: t("items.moved"),
  wasted: t("items.thrownAway"),
  made: t("items.usedInARecipe"),
  sold: t("items.sold"),
});

/** One item: how much is where, and what happened to it, newest first. */
export function ItemDetail({ id, company, go, back }: { id: string; company: Company; go: (path: string) => void; back: () => void }) {
  const site = useSite(company);
  const [stock, setStock] = useState<StockView | null>(() => cachedStock(company.id, site.siteId));
  const [history, setHistory] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);
  useEffect(() => {
    api<StockView>(`/kitchen/stock${site.query}`).then(
      (v) => {
        setStock(v);
        keepStock(company.id, site.siteId, v);
      },
      () => {},
    );
    api<Entry[]>(`/kitchen/stock/items/${id}/history`).then(setHistory, (e: Error) =>
      setError(e instanceof ApiError && e.status === 0 ? t("items.theHistoryNeedsSignal") : e.message),
    );
  }, [company.id, id, site.siteId]); // eslint-disable-line react-hooks/exhaustive-deps
  const it = stock?.items.find((i) => i.id === id);
  if (!stock)
    return (
      <Body>
        <p>{t("items.loading")}</p>
      </Body>
    );
  if (!it)
    return (
      <Body>
        <Notice tone="error">{t("items.thisItemIsNoLongerCounted")}</Notice>
        <Actions>
          <Button onClick={back}>{t("items.back")}</Button>
        </Actions>
      </Body>
    );
  const name = (l: string) => stock.locations.find((x) => x.id === l)?.name ?? t("items.aRemovedLocation");
  const amount = (n: number) => packsAndLoose(Math.abs(n), it.unit, it.packName, it.packSize);
  return (
    <>
      <ScreenHeader kicker={t("items.stock")} title={it.name} />
      <Body>
        <Actions>
          <Button variant="secondary" onClick={back}>
            {t("items.back")}
          </Button>
        </Actions>
        {stock.locations
          .filter((l) => l.id in it.levels)
          .map((l) => (
            <Line key={l.id} label={l.name} value={amount(it.levels[l.id]!)} />
          ))}
        <Line total label={t("items.inAll")} value={amount(it.total)} {...(it.low ? { status: "bad" as const } : {})} />
        <Actions>
          <Button variant="secondary" onClick={() => setMapOpen((on) => !on)}>
            {mapOpen ? t("items.hideThePlan") : t("items.whereIsIt")}
          </Button>
        </Actions>
        {mapOpen ? (
          <Suspense fallback={null}>
            <ItemMap siteId={stock.site.id} places={stock.locations.filter((l) => l.id in it.levels)} />
          </Suspense>
        ) : null}
        {it.drinks != null ? (
          <Line
            label={t("items.drinksLeftLabel")}
            sub={it.estimatedIn?.length ? t("items.drinksEstimate") : t("items.drinksHint", { loss: qty(it.lossPercent ?? 0) })}
            value={qty(it.drinks)}
          />
        ) : null}
        {it.servings != null ? <Line label={t("items.wholeServings")} sub={t("items.wholeServingsHint")} value={qty(it.servings)} /> : null}
        {countsStock(company.role) ? (
          <Actions>
            <Button variant="secondary" onClick={() => go(`move/received/${it.id}`)}>
              {t("items.aDeliveryCameIn")}
            </Button>
            <Button variant="secondary" onClick={() => go(`move/moved/${it.id}`)}>
              {t("items.moveIt")}
            </Button>
            <Button variant="secondary" onClick={() => go(`move/wasted/${it.id}`)}>
              {t("items.throwSomeAway")}
            </Button>
          </Actions>
        ) : null}
        <h2 className="fc-h2">{t("items.whatHappened")}</h2>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {history?.length === 0 ? <EmptyState>{t("items.nothingYet")}</EmptyState> : null}
        {history?.map((e) => (
          <Line
            key={e.eventId}
            label={
              <strong>
                {/* A recipe made for stock adds to it; the same event takes its ingredients off theirs. */}
                {e.kind === "made" && e.changes.reduce((sum, c) => sum + c.qty, 0) > 0 ? t("items.madeHere") : WHAT()[e.kind]}
                {e.reason ? `: ${wasteName(e.reason).toLowerCase()}` : ""}
              </strong>
            }
            sub={
              <>
                {[dayAndTime(e.at), e.by, e.note].filter(Boolean).join(", ")}
                {e.late ? <span className="fc-block">{t("items.alreadyCounted")}</span> : null}
              </>
            }
            value={
              e.kind === "counted" ? (
                <>
                  {amount(e.counted ?? 0)}
                  <span className="fc-block fc-muted">{name(e.changes[0]!.locationId)}</span>
                </>
              ) : e.kind === "moved" ? (
                <>
                  {amount(e.changes[1]?.qty ?? 0)}
                  <span className="fc-block fc-muted">
                    {t("items.to", { locationId: name(e.changes[0]!.locationId) })} {name(e.changes[1]?.locationId ?? "")}
                  </span>
                </>
              ) : (
                <>
                  {e.changes.reduce((sum, c) => sum + c.qty, 0) > 0 ? "+" : "−"}
                  {amount(e.changes.reduce((sum, c) => sum + c.qty, 0))}
                  <span className="fc-block fc-muted">{e.changes.map((c) => name(c.locationId)).join(", ")}</span>
                </>
              )
            }
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={back}>
            {t("items.back")}
          </Button>
          <Button variant="secondary" onClick={() => go("items")}>
            {t("items.allItems")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
