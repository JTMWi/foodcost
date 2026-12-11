import { useEffect, useState } from "react";
import { Actions, Body, Button, Line, LinkLine, Notice, ScreenHeader, TextField } from "@foodcost/ui";
import { api, ApiError, countsStock, type StockView } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, packsAndLoose, qty } from "../format.ts";
import { cached, keep } from "../offline.ts";

export function Items({ company, go }: { company: Company; go: (path: string) => void }) {
  const [stock, setStock] = useState<StockView | null>(() => cached(company.id, "stock"));
  const [q, setQ] = useState("");
  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setStock(v);
        keep(company.id, "stock", v);
      },
      () => {},
    );
  }, [company.id]);
  if (!stock)
    return (
      <Body>
        <p>Loading…</p>
      </Body>
    );
  const shown = stock.items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <ScreenHeader kicker={stock.site.name} title="Everything in stock" />
      <Body>
        <TextField label="Find an item" type="search" value={q} onChange={setQ} />
        {shown.map((i) => (
          <LinkLine
            key={i.id}
            href={`#item/${i.id}`}
            onOpen={() => go(`item/${i.id}`)}
            status={i.low ? "bad" : "good"}
            label={<strong>{i.name}</strong>}
            sub={
              [i.supply ? "supply" : null, i.minQty != null ? `keep ${qty(i.minQty)} ${i.unit}` : null].filter(Boolean).join(", ") ||
              undefined
            }
            value={packsAndLoose(i.total, i.unit, i.packName, i.packSize)}
          />
        ))}
        {shown.length === 0 ? (
          <p className="fc-muted">{stock.items.length ? `Nothing matches "${q}".` : "Nothing is counted at this site yet."}</p>
        ) : null}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            Back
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
  counted?: number;
  before?: number | null;
  stocktakeId?: string;
  reason?: string;
  note?: string;
}
const WHAT: Record<Entry["kind"], string> = {
  counted: "Counted",
  received: "Came in",
  moved: "Moved",
  wasted: "Thrown away",
  made: "Used in a recipe",
  sold: "Sold",
};

/** One item: how much is where, and what happened to it, newest first. */
export function ItemDetail({ id, company, go }: { id: string; company: Company; go: (path: string) => void }) {
  const [stock, setStock] = useState<StockView | null>(() => cached(company.id, "stock"));
  const [history, setHistory] = useState<Entry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setStock(v);
        keep(company.id, "stock", v);
      },
      () => {},
    );
    api<Entry[]>(`/kitchen/stock/items/${id}/history`).then(setHistory, (e: Error) =>
      setError(e instanceof ApiError && e.status === 0 ? "The history needs signal." : e.message),
    );
  }, [company.id, id]);
  const it = stock?.items.find((i) => i.id === id);
  if (!stock)
    return (
      <Body>
        <p>Loading…</p>
      </Body>
    );
  if (!it)
    return (
      <Body>
        <Notice tone="error">This item is no longer counted here.</Notice>
        <Actions>
          <Button onClick={() => go("items")}>Back</Button>
        </Actions>
      </Body>
    );
  const name = (l: string) => stock.locations.find((x) => x.id === l)?.name ?? "a removed location";
  const amount = (n: number) => packsAndLoose(Math.abs(n), it.unit, it.packName, it.packSize);
  return (
    <>
      <ScreenHeader kicker="Stock" title={it.name} />
      <Body>
        {stock.locations
          .filter((l) => l.id in it.levels)
          .map((l) => (
            <Line key={l.id} label={l.name} value={amount(it.levels[l.id]!)} />
          ))}
        <Line total label="In all" value={amount(it.total)} {...(it.low ? { status: "bad" as const } : {})} />
        {countsStock(company.role) ? (
          <Actions>
            <Button variant="secondary" onClick={() => go(`move/received/${it.id}`)}>
              A delivery came in
            </Button>
            <Button variant="secondary" onClick={() => go(`move/moved/${it.id}`)}>
              Move it
            </Button>
            <Button variant="secondary" onClick={() => go(`move/wasted/${it.id}`)}>
              Throw some away
            </Button>
          </Actions>
        ) : null}
        <h2 className="fc-h2">What happened</h2>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {history?.length === 0 ? <p className="fc-muted">Nothing yet.</p> : null}
        {history?.map((e) => (
          <Line
            key={e.eventId}
            label={
              <strong>
                {WHAT[e.kind]}
                {e.reason ? `: ${e.reason.toLowerCase()}` : ""}
              </strong>
            }
            sub={[dayAndTime(e.at), e.by, e.note].filter(Boolean).join(", ")}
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
                    {name(e.changes[0]!.locationId)} to {name(e.changes[1]?.locationId ?? "")}
                  </span>
                </>
              ) : (
                <>
                  {e.changes.reduce((t, c) => t + c.qty, 0) > 0 ? "+" : "−"}
                  {amount(e.changes.reduce((t, c) => t + c.qty, 0))}
                  <span className="fc-block fc-muted">{e.changes.map((c) => name(c.locationId)).join(", ")}</span>
                </>
              )
            }
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("items")}>
            All items
          </Button>
        </Actions>
      </Body>
    </>
  );
}
