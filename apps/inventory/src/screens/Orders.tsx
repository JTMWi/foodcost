import { useEffect, useState } from "react";
import { Actions, Body, Button, ButtonLink, Line, LinkLine, Notice, ScreenHeader, Stepper, TextField } from "@foodcost/ui";
import { api, ApiError, setsUpStock, type Order, type Suggestion } from "../api.ts";
import type { Company } from "../App.tsx";
import { dayAndTime, money, plural, qty } from "../format.ts";

const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0
    ? "Orders need signal. Nothing was changed; try again when you have it."
    : e instanceof Error
      ? e.message
      : "Something went wrong.";
const supplier = (name: string) => name || "No supplier set";
const STATUS: Record<Order["status"], string> = {
  draft: "Not sent yet",
  ordered: "Sent, waiting for the delivery",
  received: "Closed",
  cancelled: "Cancelled",
};
const packText = (packs: number, packQty: number, packUnit: string) =>
  packQty === 1 ? `${qty(packs)} ${packUnit}` : `${qty(packs)} × ${qty(packQty)} ${packUnit}`;
const csv = (id: string) => `/api/kitchen/stock/orders/${id}?format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`;

/** What to order now, per supplier, and the orders made so far. */
export function Orders({ company, go }: { company: Company; go: (path: string) => void }) {
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const manager = setsUpStock(company.role);
  useEffect(() => {
    api<Suggestion[]>("/kitchen/stock/orders/suggestions").then(setSuggestions, (e) => setError(errorText(e)));
    api<Order[]>("/kitchen/stock/orders").then(setOrders, (e) => setError(errorText(e)));
  }, []);

  async function make(g: Suggestion) {
    setBusy(g.vendorId ?? "");
    setError(null);
    try {
      const o = await api<Order>("/kitchen/stock/orders", {
        method: "POST",
        body: {
          vendorId: g.vendorId,
          lines: g.lines.map((l) => ({ ingredientId: l.ingredientId, packs: l.packs, packQty: l.packQty, packUnit: l.packUnit })),
        },
      });
      go(`order/${o.id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  const open = orders?.filter((o) => o.status === "draft" || o.status === "ordered") ?? [];
  const closed = orders?.filter((o) => o.status === "received" || o.status === "cancelled") ?? [];
  return (
    <>
      <ScreenHeader kicker="Inventory" title="Orders" />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {open.length ? <h2 className="fc-h2">On their way or not sent yet</h2> : null}
        {open.map((o) => (
          <LinkLine
            key={o.id}
            href={`#order/${o.id}`}
            onOpen={() => go(`order/${o.id}`)}
            status={o.status === "draft" ? "bad" : "good"}
            label={<strong>{supplier(o.vendorName)}</strong>}
            sub={`${STATUS[o.status]}, ${dayAndTime(o.orderedAt ?? o.createdAt)}`}
            value={
              o.totalCents != null ? money(o.totalCents, company.currency) : `${o.lines.length} ${o.lines.length === 1 ? "line" : "lines"}`
            }
          />
        ))}

        <h2 className="fc-h2">What to order now</h2>
        {!suggestions ? (
          <p>Loading…</p>
        ) : suggestions.length === 0 ? (
          <p className="fc-muted">Nothing. Everything with a minimum is above it, counting what is already on order.</p>
        ) : (
          suggestions.map((g) => (
            <div key={g.vendorId ?? "none"} className="inv-group">
              <Line total label={supplier(g.vendorName)} value={g.totalCents != null ? money(g.totalCents, company.currency) : ""} />
              {g.lines.map((l) => (
                <Line
                  key={l.itemId}
                  label={l.name}
                  sub={`${qty(l.total)} ${l.unit} here${l.onOrder ? `, ${qty(l.onOrder)} on order` : ""}; up to ${qty(l.parQty ?? l.minQty ?? 0)} ${l.unit}`}
                  value={
                    <>
                      {packText(l.packs, l.packQty, l.packUnit)}
                      {l.packPriceCents != null ? (
                        <span className="fc-block fc-muted">{money(l.packPriceCents * l.packs, company.currency)}</span>
                      ) : null}
                    </>
                  }
                />
              ))}
              {manager ? (
                <Actions>
                  <Button variant="secondary" onClick={() => void make(g)} disabled={busy != null}>
                    {busy === (g.vendorId ?? "")
                      ? "Making it…"
                      : g.vendorName
                        ? `Make an order for ${g.vendorName}`
                        : "Make an order without a supplier"}
                  </Button>
                </Actions>
              ) : null}
            </div>
          ))
        )}
        <p className="fc-muted">
          Suggested when what is here plus what is on order is below the minimum, up to "order up to" (or the minimum), in the supplier's
          pack from the price list.
        </p>

        {closed.length ? <h2 className="fc-h2">Closed in the last 60 days</h2> : null}
        {closed.map((o) => (
          <LinkLine
            key={o.id}
            href={`#order/${o.id}`}
            onOpen={() => go(`order/${o.id}`)}
            label={supplier(o.vendorName)}
            sub={`${STATUS[o.status]}, ${dayAndTime(o.closedAt ?? o.createdAt)}`}
            value=""
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            Back
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** The order as plain text, for sharing in a message or mail. */
function orderText(o: Order, site: string) {
  const lines = o.lines.map((l) => `${packText(l.packs, l.packQty, l.packUnit)}  ${l.name}${l.sku ? ` (${l.sku})` : ""}`);
  return [`Order for ${supplier(o.vendorName)}${site ? `, ${site}` : ""}`, "", ...lines, ...(o.note ? ["", o.note] : [])].join("\n");
}

/** One order: edit and send a draft, or tick off a delivery for a sent one. */
export function OrderDetail({ id, company, go }: { id: string; company: Company; go: (path: string) => void }) {
  const [o, setO] = useState<Order | null>(null);
  const [site, setSite] = useState("");
  const [packs, setPacks] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [came, setCame] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const manager = setsUpStock(company.role);
  const load = (x: Order) => {
    setO(x);
    setPacks(Object.fromEntries(x.lines.map((l) => [l.id, l.packs])));
    setNote(x.note ?? "");
  };
  useEffect(() => {
    api<Order>(`/kitchen/stock/orders/${id}`).then(load, (e) => setError(errorText(e)));
    api<{ site: { name: string } }>("/kitchen/stock").then(
      (v) => setSite(v.site.name),
      () => {},
    );
  }, [id]);
  if (!o) return <Body>{error ? <Notice tone="error">{error}</Notice> : <p>Loading…</p>}</Body>;

  const draft = o.status === "draft";
  const changed = draft && (o.lines.some((l) => packs[l.id] !== l.packs) || (o.note ?? "") !== note);
  async function act(fn: () => Promise<Order | null>, message: string | null) {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const x = await fn();
      if (x) load(x);
      if (message !== null) setDone(message);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const save = () =>
    api<Order>(`/kitchen/stock/orders/${id}`, {
      method: "PUT",
      body: {
        note,
        lines: o.lines
          .filter((l) => (packs[l.id] ?? 0) > 0)
          .map((l) => ({ ingredientId: l.ingredientId, packs: packs[l.id], packQty: l.packQty, packUnit: l.packUnit })),
      },
    });
  async function share() {
    const text = orderText(o!, site);
    try {
      if (navigator.share) await navigator.share({ title: `Order for ${supplier(o!.vendorName)}`, text });
      else {
        await navigator.clipboard.writeText(text);
        setDone("The order is copied. Paste it into a message or mail to the supplier.");
      }
    } catch {
      /* closed the share sheet */
    }
  }
  const receive = (close: boolean) =>
    act(async () => {
      const r = await api<{
        order: Order;
        received: { name: string; packs: number }[];
        notInStock: { name: string; reason: string }[];
        duplicate: boolean;
      }>(`/kitchen/stock/orders/${id}/receive`, {
        method: "POST",
        body: {
          lines: came
            ? Object.entries(came)
                .filter(([, n]) => n > 0)
                .map(([lineId, n]) => ({ lineId, packs: n }))
            : [],
          close,
          receiptId: crypto.randomUUID(),
        },
      });
      setCame(null);
      setDone(
        [
          r.received.length ? `In stock: ${r.received.map((x) => `${qty(x.packs)} × ${x.name}`).join(", ")}.` : "",
          r.notInStock.length ? `Not counted in stock here, so left out of it: ${r.notInStock.map((x) => x.name).join(", ")}.` : "",
          r.order.status === "received" ? "The order is closed." : "",
        ]
          .filter(Boolean)
          .join(" ") || null,
      );
      return r.order;
    }, null);

  return (
    <>
      <ScreenHeader kicker={STATUS[o.status]} title={supplier(o.vendorName)} />
      <Body>
        {done ? <Notice>{done}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <p className="inv-print-only">
          {site} · {dayAndTime(o.orderedAt ?? o.createdAt)}
        </p>
        {o.lines.map((l) =>
          draft && manager ? (
            <div key={l.id} className="inv-panel__row inv-order-line">
              <span>
                <strong>{l.name}</strong>
                <span className="fc-block fc-muted">
                  {l.packQty === 1 ? `in ${l.packUnit}` : `packs of ${qty(l.packQty)} ${l.packUnit}`}
                  {l.sku ? `, article ${l.sku}` : ""}
                  {l.packPriceCents != null
                    ? `, ${money(l.packPriceCents, company.currency)} ${l.packQty === 1 ? `per ${l.packUnit}` : "a pack"}`
                    : ""}
                </span>
              </span>
              <Stepper
                label={`${l.name}, packs`}
                value={packs[l.id] ?? 0}
                onChange={(v) => setPacks((p) => ({ ...p, [l.id]: v }))}
                format={qty}
              />
            </div>
          ) : came ? (
            <div key={l.id} className="inv-panel__row inv-order-line">
              <span>
                <strong>{l.name}</strong>
                <span className="fc-block fc-muted">
                  {qty(l.receivedPacks)} of {qty(l.packs)} in so far
                </span>
              </span>
              <Stepper
                label={`${l.name}, packs that came in`}
                value={came[l.id] ?? 0}
                onChange={(v) => setCame((c) => ({ ...c, [l.id]: v }))}
                format={qty}
              />
            </div>
          ) : (
            <Line
              key={l.id}
              status={o.status === "ordered" ? (l.receivedPacks >= l.packs ? "good" : "bad") : undefined}
              label={<strong>{l.name}</strong>}
              sub={
                [l.sku ? `article ${l.sku}` : "", o.status !== "draft" ? `${qty(l.receivedPacks)} of ${qty(l.packs)} came in` : ""]
                  .filter(Boolean)
                  .join(", ") || undefined
              }
              value={
                <>
                  {packText(l.packs, l.packQty, l.packUnit)}
                  {l.packPriceCents != null ? (
                    <span className="fc-block fc-muted">{money(l.packPriceCents * l.packs, company.currency)}</span>
                  ) : null}
                </>
              }
            />
          ),
        )}
        {o.totalCents != null ? (
          <Line
            total
            label="In all"
            value={money(
              draft ? Math.round(o.lines.reduce((t, l) => t + (l.packPriceCents ?? 0) * (packs[l.id] ?? 0), 0)) : o.totalCents,
              company.currency,
            )}
          />
        ) : null}
        {draft && manager ? (
          <TextField label="Note for the supplier (optional)" value={note} onChange={setNote} />
        ) : o.note ? (
          <p>{o.note}</p>
        ) : null}

        <div className="inv-noprint">
          {draft && manager ? (
            <Actions>
              {changed ? (
                <Button onClick={() => void act(save, "Saved.")} disabled={busy}>
                  Save the changes
                </Button>
              ) : null}
              <Button variant={changed ? "secondary" : "primary"} onClick={() => void share()} disabled={changed}>
                Share
              </Button>
              <Button variant="secondary" onClick={() => window.print()} disabled={changed}>
                Print
              </Button>
              {changed ? null : (
                <ButtonLink href={csv(o.id)} download>
                  Download (CSV)
                </ButtonLink>
              )}
              <Button
                variant="secondary"
                onClick={() =>
                  void act(
                    () => api<Order>(`/kitchen/stock/orders/${id}/ordered`, { method: "POST" }),
                    "Marked as sent. Tick it off here when the delivery comes.",
                  )
                }
                disabled={busy || changed}
              >
                It's sent: mark as ordered
              </Button>
              <Button
                variant="secondary"
                onClick={() => void act(() => api<Order>(`/kitchen/stock/orders/${id}/cancel`, { method: "POST" }), "Cancelled.")}
                disabled={busy}
              >
                Cancel the order
              </Button>
            </Actions>
          ) : o.status === "ordered" ? (
            came ? (
              <Actions>
                <Button onClick={() => void receive(false)} disabled={busy || !Object.values(came).some((n) => n > 0)}>
                  {busy ? "Saving…" : "Put it in stock"}
                </Button>
                <Button variant="secondary" onClick={() => setCame(null)}>
                  Back
                </Button>
              </Actions>
            ) : (
              <Actions>
                <Button onClick={() => setCame(Object.fromEntries(o.lines.map((l) => [l.id, Math.max(0, l.packs - l.receivedPacks)])))}>
                  A delivery came in
                </Button>
                <Button variant="secondary" onClick={() => window.print()}>
                  Print
                </Button>
                <ButtonLink href={csv(o.id)} download>
                  Download (CSV)
                </ButtonLink>
                {manager ? (
                  <Button variant="secondary" onClick={() => void receive(true)} disabled={busy}>
                    Close it: the rest isn't coming
                  </Button>
                ) : null}
              </Actions>
            )
          ) : null}
          <Actions>
            <Button variant="secondary" onClick={() => go("orders")}>
              All orders
            </Button>
          </Actions>
        </div>
      </Body>
    </>
  );
}
