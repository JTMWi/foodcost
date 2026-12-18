import { lazy, Suspense, useEffect, useState } from "react";
import {
  Actions,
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
} from "@foodcost/ui";
import { GroupChips } from "../GroupChips.tsx";
import { api, ApiError, countsStock, type StockView } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, packsAndLoose, qty } from "../format.ts";
import { cachedStock, keepStock, useSite } from "../site.ts";
import { SitePicker } from "../SitePicker.tsx";
import en from "../locales/en/items.json";

const t = textsOf("inventory", en);
const ItemMap = lazy(() => import("./ItemMap.tsx"));

export function Items({ company, go }: { company: Company; go: (path: string) => void }) {
  const site = useSite(company);
  const [stock, setStock] = useState<StockView | null>(() => cachedStock(company.id, site.siteId));
  const [q, setQ] = useState("");
  const [group, setGroup] = useStockGroup("inventory");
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
  const shown = stock.items.filter((i) => inStockGroup(i.supply, group) && i.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <ScreenHeader kicker={stock.site.name} title={t("items.everythingInStock")} />
      <Body>
        <SitePicker choice={site} onChange={(id) => setStock(cachedStock(company.id, id))} />
        <GroupChips value={group} onChange={setGroup} />
        <TextField label={t("items.findAnItem")} type="search" value={q} onChange={setQ} />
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
                i.minQty != null ? `keep ${qty(i.minQty)} ${unitShort(i.unit)}` : null,
                i.servings != null ? t("items.wholeServingsLeft", { count: i.servings }) : null,
              ]
                .filter(Boolean)
                .join(", ") || undefined
            }
            value={packsAndLoose(i.total, i.unit, i.packName, i.packSize)}
          />
        ))}
        {shown.length === 0 ? (
          <p className="fc-muted">{stock.items.length ? t("items.nothingMatches", { q }) : t("items.nothingIsCountedAtThisSite")}</p>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("items.back")}
          </Button>
        </Actions>
      </Body>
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
        {history?.length === 0 ? <p className="fc-muted">{t("items.nothingYet")}</p> : null}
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
