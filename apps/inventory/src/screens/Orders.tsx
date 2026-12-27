import { recipesOn } from "../recipes.ts";
import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  FilterChips,
  Line,
  LinkLine,
  Notice,
  ScreenHeader,
  Stepper,
  TextField,
  useStockGroup,
  copyText,
  couldNotTellIfSaved,
  useAttemptId,
  textsOf,
  unitShort,
  dateLocale,
} from "@foodcost/ui";
import { GroupChips } from "../GroupChips.tsx";
import {
  api,
  ApiError,
  setsUpStock,
  type PlanNotes,
  type Order,
  type OrderAdvice,
  type TopUp,
  type Suggestion,
  type SuggestedLine,
} from "../api.ts";
import type { Company } from "../App.tsx";
import { SitePicker } from "../SitePicker.tsx";
import { useSite } from "../site.ts";
import { dayAndTime, money, qty } from "../format.ts";
import en from "../locales/en/orders.json";

const t = textsOf("inventory", en);

const errorText = (e: unknown) =>
  e instanceof ApiError && e.status === 0
    ? t("orders.ordersNeedSignalNothingWasChanged")
    : e instanceof Error
      ? e.message
      : t("orders.somethingWentWrong");
const supplier = (name: string) => name || t("orders.noSupplierSet");
const STATUS = (): Record<Order["status"], string> => ({
  draft: t("orders.notSentYet"),
  ordered: t("orders.sentWaitingForTheDelivery"),
  received: t("orders.closed"),
  cancelled: t("orders.cancelled"),
});
const packText = (packs: number, packQty: number, packUnit: string) =>
  packQty === 1 ? `${qty(packs)} ${unitShort(packUnit)}` : `${qty(packs)} × ${qty(packQty)} ${unitShort(packUnit)}`;
const csv = (id: string) => `/api/kitchen/stock/orders/${id}?format=csv${(1.5).toLocaleString().includes(",") ? "&sep=semicolon" : ""}`;

/** Where the site chosen on the orders screen is kept on this device. */

type KindChoice = "all" | "low_stock" | "production";
const planDay = (iso: string) =>
  new Intl.DateTimeFormat(dateLocale(), { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
const kindTag = (k: SuggestedLine["kind"]) =>
  k === "both" ? t("orders.tagBoth") : k === "production" ? t("orders.tagProduction") : t("orders.tagLow");

/** What to order now, per supplier, and the orders made so far. */
export function Orders({ company, go }: { company: Company; go: (path: string) => void }) {
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const manager = setsUpStock(company.role);
  const [group, setGroup] = useStockGroup("inventory");
  const [kind, setKind] = useState<KindChoice>("all");
  const [notes, setNotes] = useState<PlanNotes | null>(null);
  // A business with several sites orders for each of them: the site chosen here is the one the lists and a new order are for.
  const site = useSite(company);
  const siteId = site.siteId;
  useEffect(() => {
    // Extra notes about plans: the list works without them, so a failure says nothing.
    api<PlanNotes>(`/kitchen/stock/orders/plan-notes${siteId ? `?site=${siteId}` : ""}`).then(setNotes, () => {});
    setOrders(null);
    api<Order[]>(`/kitchen/stock/orders${siteId ? `?site=${siteId}` : ""}`).then(setOrders, (e) => setError(errorText(e)));
  }, [siteId]);
  useEffect(() => {
    setSuggestions(null);
    const asked = [group === "all" ? "" : `group=${group}`, siteId ? `site=${siteId}` : ""].filter(Boolean).join("&");
    api<Suggestion[]>(`/kitchen/stock/orders/suggestions${asked ? `?${asked}` : ""}`).then(setSuggestions, (e) => setError(errorText(e)));
  }, [group, siteId]);

  async function make(g: Suggestion) {
    setBusy(g.vendorId ?? "");
    setError(null);
    try {
      const o = await api<Order>("/kitchen/stock/orders", {
        method: "POST",
        body: {
          ...(siteId ? { siteId } : {}),
          vendorId: g.vendorId,
          // One order line per pack size.
          lines: g.lines.flatMap((l) =>
            l.picks.map((p) => ({ ingredientId: l.ingredientId, packs: p.packs, packQty: p.packQty, packUnit: p.packUnit })),
          ),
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
      <ScreenHeader kicker={t("orders.inventory")} title={t("orders.orders")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <SitePicker choice={site} />
        {open.length ? <h2 className="fc-h2">{t("orders.onTheirWayOrNotSent")}</h2> : null}
        {open.map((o) => (
          <LinkLine
            key={o.id}
            href={`#order/${o.id}`}
            onOpen={() => go(`order/${o.id}`)}
            status={o.status === "draft" ? "bad" : "good"}
            label={<strong>{supplier(o.vendorName)}</strong>}
            sub={`${STATUS()[o.status]}, ${dayAndTime(o.orderedAt ?? o.createdAt)}${o.plansChanged ? `. ${t("orders.plansChangedShort")}` : ""}`}
            value={o.totalCents != null ? money(o.totalCents, company.currency) : t("orders.nLines", { count: o.lines.length })}
          />
        ))}

        <h2 className="fc-h2">{t("orders.whatToOrderNow")}</h2>
        <GroupChips value={group} onChange={setGroup} />
        <FilterChips
          label={t("orders.kindLabel")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "all", label: t("orders.kindAll") },
            { value: "low_stock", label: t("orders.kindLow") },
            ...(recipesOn() ? [{ value: "production" as const, label: t("orders.kindProduction") }] : []),
          ]}
        />
        {!suggestions ? (
          <p>{t("orders.loading")}</p>
        ) : suggestions.length === 0 ? (
          <p className="fc-muted">{t("orders.nothingEverythingWithAMinimumIs")}</p>
        ) : (
          suggestions
            .map((g) => ({ ...g, lines: g.lines.filter((l) => kind === "all" || l.kind === "both" || l.kind === kind) }))
            .filter((g) => g.lines.length)
            .map((g) => (
              <div key={g.vendorId ?? "none"} className="inv-group">
                <Line total label={supplier(g.vendorName)} value={g.totalCents != null ? money(g.totalCents, company.currency) : ""} />
                {g.lines.map((l) => (
                  <div key={l.itemId} className={`inv-why inv-why--${l.kind}`}>
                    <Line
                      label={
                        <>
                          <span className={`inv-tag inv-tag--${l.kind}`}>{kindTag(l.kind)}</span>
                          <span className="fc-block">{l.name}</span>
                        </>
                      }
                      sub={((v: { total: string; unit: string; qty: string }) =>
                        l.plans.length
                          ? l.onOrder
                            ? t("orders.hereOnOrderForPlans", { ...v, onOrder: qty(l.onOrder) })
                            : t("orders.hereForPlans", v)
                          : l.onOrder
                            ? t("orders.hereOnOrderUpTo", { ...v, onOrder: qty(l.onOrder) })
                            : t("orders.hereUpTo", v))({
                        total: qty(l.total),
                        unit: l.unit,
                        qty: qty(l.plans.length ? l.plans.reduce((n, p) => n + p.qty, 0) : (l.parQty ?? l.minQty ?? 0)),
                      })}
                      value={
                        <>
                          {l.picks.map((p) => packText(p.packs, p.packQty, p.packUnit)).join(" + ")}
                          {l.picks.some((p) => p.packPriceCents != null) ? (
                            <span className="fc-block fc-muted">
                              {money(
                                l.picks.reduce((total, p) => total + (p.packPriceCents ?? 0) * p.packs, 0),
                                company.currency,
                              )}
                            </span>
                          ) : null}
                        </>
                      }
                    />
                    {l.plans.map((p) => (
                      <p key={p.id} className={p.overdue ? "inv-plan inv-plan--overdue" : "inv-plan"}>
                        {t(p.overdue ? "orders.planLineOverdue" : "orders.planLine", {
                          recipe: p.recipeName,
                          servings: qty(p.servings),
                          day: planDay(p.day),
                          qty: qty(p.qty),
                          unit: unitShort(l.unit),
                        })}
                      </p>
                    ))}
                    {l.orderBy ? (
                      <p className={l.late ? "inv-plan inv-plan--overdue" : "inv-plan"}>
                        {l.late ? t("orders.orderByLate", { day: planDay(l.orderBy) }) : t("orders.orderBy", { day: planDay(l.orderBy) })}
                      </p>
                    ) : null}
                  </div>
                ))}
                {manager ? (
                  <Actions>
                    <Button variant="secondary" onClick={() => void make(g)} disabled={busy != null}>
                      {busy === (g.vendorId ?? "")
                        ? t("orders.makingIt")
                        : g.vendorName
                          ? t("orders.makeAnOrderFor", { vendorName: g.vendorName })
                          : t("orders.makeAnOrderWithoutASupplier")}
                    </Button>
                  </Actions>
                ) : null}
              </div>
            ))
        )}
        {kind !== "low_stock" && notes?.prepShort.length ? (
          <div className="inv-group inv-why inv-why--production">
            <h3 className="fc-h2">{t("orders.keptReadyShort")}</h3>
            <p className="fc-muted">{t("orders.keptReadyShortHint")}</p>
            {notes.prepShort.map((p) => (
              <p key={p.ingredientId}>
                <strong>{p.name}</strong>
                {": "}
                {t("orders.keptReadyLine", { have: qty(p.have), need: qty(p.need), short: qty(p.short), unit: unitShort(p.unit) })}
              </p>
            ))}
          </div>
        ) : null}
        {kind !== "low_stock" && notes?.notCounted.length ? (
          <div className="inv-group inv-why inv-why--production">
            <h3 className="fc-h2">{t("orders.notCountedHere")}</h3>
            <p className="fc-muted">{t("orders.notCountedHereHint")}</p>
            {notes.notCounted.map((n) => (
              <p key={n.ingredientId}>
                <strong>{n.name}</strong>
                {": "}
                {n.amounts.map((a) => `${qty(a.qty)} ${unitShort(a.unit)}`).join(", ")}
                {n.vendorName ? ` (${n.vendorName})` : ""}
              </p>
            ))}
          </div>
        ) : null}
        <p className="fc-muted">{t("orders.suggestedWhenWhatIsHerePlus")}</p>

        {closed.length ? <h2 className="fc-h2">{t("orders.closedInTheLast60Days")}</h2> : null}
        {closed.map((o) => (
          <LinkLine
            key={o.id}
            href={`#order/${o.id}`}
            onOpen={() => go(`order/${o.id}`)}
            label={supplier(o.vendorName)}
            sub={`${STATUS()[o.status]}, ${dayAndTime(o.closedAt ?? o.createdAt)}`}
            value=""
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("orders.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** The order as plain text, for sharing in a message or mail. Orders that go out together are one text, with a part for each site. */
function orderText(o: Order, site: string) {
  const linesOf = (x: Order) => x.lines.map((l) => `${packText(l.packs, l.packQty, l.packUnit)}  ${l.name}${l.sku ? ` (${l.sku})` : ""}`);
  if (o.together?.length) {
    const part = (x: Order, name: string) => ["", t("orders.deliverTo", { site: name }), ...linesOf(x), ...(x.note ? [x.note] : [])];
    return [
      t("orders.orderFor2", { vendorName: supplier(o.vendorName) }),
      ...part(o, o.siteName || site),
      ...o.together.flatMap((x) => part(x, x.siteName)),
    ].join("\n");
  }
  return [
    t("orders.orderFor", { vendorName: supplier(o.vendorName), value: site ? `, ${site}` : "" }),
    "",
    ...linesOf(o),
    ...(o.note ? ["", o.note] : []),
  ].join("\n");
}

/** One order: edit and send a draft, or tick off a delivery for a sent one. */
const DAY_NAMES = (): Record<string, string> => ({
  mon: t("orders.mon"),
  tue: t("orders.tue"),
  wed: t("orders.wed"),
  thu: t("orders.thu"),
  fri: t("orders.fri"),
  sat: t("orders.sat"),
  sun: t("orders.sun"),
});

/**
 * What the supplier's delivery conditions say about a draft (supplier statistics, phase 3): how far it is under the minimum
 * or from free delivery, and what could be added. Advice only: the order can always be sent, and nothing is added by itself.
 */
function DeliveryAdvice({
  advice: a,
  vendorName,
  currency,
  stale,
  onAdd,
  busy,
}: {
  advice: OrderAdvice;
  vendorName: string;
  currency: string;
  stale: boolean;
  onAdd: ((x: TopUp) => void) | null;
  busy: boolean;
}) {
  const c = a.conditions;
  const facts = [
    c.deliveryDays.length ? t("orders.deliversOn", { days: c.deliveryDays.map((d) => DAY_NAMES()[d] ?? d).join(", ") }) : "",
    !a.deadline && c.orderDeadline ? t("orders.supplierOrderBy", { when: c.orderDeadline }) : "",
  ].filter(Boolean);
  const day = (d: string) =>
    new Date(`${d}T12:00:00`).toLocaleDateString(dateLocale(), { weekday: "long", day: "numeric", month: "short" });
  const d = a.deadline;
  const remind = !d
    ? ""
    : d.today
      ? d.time
        ? t("orders.sendTodayBefore", { time: d.time, delivery: day(d.deliveryDay) })
        : t("orders.sendToday", { delivery: day(d.deliveryDay) })
      : d.time
        ? t("orders.sendByDayBefore", { day: day(d.orderDay), time: d.time, delivery: day(d.deliveryDay) })
        : t("orders.sendByDay", { day: day(d.orderDay), delivery: day(d.deliveryDay) });
  const cost = c.deliveryCostCents != null ? money(c.deliveryCostCents, currency) : null;
  return (
    <section className="inv-noprint" aria-label={t("orders.deliveryConditions")}>
      {facts.length ? <p className="fc-muted">{facts.join(" · ")}</p> : null}
      {remind ? d?.today ? <Notice>{remind}</Notice> : <p className="fc-muted">{remind}</p> : null}
      {stale && (a.underMinimumCents != null || a.toFreeDeliveryCents != null) ? (
        <p className="fc-muted">{t("orders.adviceAfterSaving")}</p>
      ) : null}
      {!stale && a.underMinimumCents != null ? (
        <Notice>
          {t("orders.underMinimum", {
            vendorName,
            short: money(a.underMinimumCents, currency),
            minimum: money(c.minOrderCents ?? 0, currency),
          })}
        </Notice>
      ) : null}
      {!stale && a.toFreeDeliveryCents != null ? (
        <Notice>
          {cost
            ? t("orders.toFreeDeliveryWithCost", {
                short: money(a.toFreeDeliveryCents, currency),
                from: money(c.freeDeliveryCents ?? 0, currency),
                cost,
              })
            : t("orders.toFreeDelivery", {
                short: money(a.toFreeDeliveryCents, currency),
                from: money(c.freeDeliveryCents ?? 0, currency),
              })}
        </Notice>
      ) : null}
      {!stale && a.topUps.length ? (
        <>
          <h2 className="fc-h2">{t("orders.couldAdd")}</h2>
          <p className="fc-muted">{t("orders.couldAddHint")}</p>
          {a.topUps.map((x) => (
            <div key={x.ingredientId} className="inv-panel__row inv-order-line">
              <span>
                <strong>{x.name}</strong>
                <span className="fc-block fc-muted">
                  {[
                    x.reason === "low" ? t("orders.runningLow") : t("orders.keepsDays", { count: x.shelfLifeDays ?? 0 }),
                    t("orders.onePackFor", {
                      packQty: qty(x.packQty),
                      packUnit: unitShort(x.packUnit),
                      price: money(x.packPriceCents, currency),
                    }),
                  ].join(" · ")}
                </span>
              </span>
              {onAdd ? (
                <Button variant="secondary" onClick={() => onAdd(x)} disabled={busy}>
                  {t("orders.addOnePack", { name: x.name })}
                </Button>
              ) : null}
            </div>
          ))}
        </>
      ) : null}
    </section>
  );
}

export function OrderDetail({ id, company, go }: { id: string; company: Company; go: (path: string) => void }) {
  const [o, setO] = useState<Order | null>(null);
  const [site, setSite] = useState("");
  const [packs, setPacks] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [came, setCame] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mailOn, setMailOn] = useState(false);
  const attempt = useAttemptId();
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
    api<{ on: boolean }>("/kitchen/stock/orders-email").then(
      (v) => setMailOn(v.on),
      () => {},
    );
  }, [id]);
  if (!o)
    return (
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("orders.loading")}</p>
        )}
      </Body>
    );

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
  // One pack of something else from the same supplier, saved with whatever was changed on the screen.
  const addTopUp = (x: TopUp) =>
    api<Order>(`/kitchen/stock/orders/${id}`, {
      method: "PUT",
      body: {
        note,
        lines: [
          ...o.lines
            .filter((l) => (packs[l.id] ?? 0) > 0)
            .map((l) => ({ ingredientId: l.ingredientId, packs: packs[l.id], packQty: l.packQty, packUnit: l.packUnit })),
          { ingredientId: x.ingredientId, packs: 1, packQty: x.packQty, packUnit: x.packUnit },
        ],
      },
    });
  async function share() {
    const text = orderText(o!, o!.siteName || site);
    try {
      if (navigator.share) await navigator.share({ title: t("orders.orderFor2", { vendorName: supplier(o!.vendorName) }), text });
      else setDone((await copyText(text)) ? t("orders.theOrderIsCopiedPasteIt") : t("orders.couldntCopyTheOrder"));
    } catch {
      /* closed the share sheet */
    }
  }
  const receive = (close: boolean) =>
    act(async () => {
      const sent = {
        lines: came
          ? Object.entries(came)
              .filter(([, n]) => n > 0)
              .map(([lineId, n]) => ({ lineId, packs: n }))
          : [],
        close,
      };
      let r;
      try {
        r = await api<{
          order: Order;
          received: { name: string; packs: number }[];
          notInStock: { name: string; reason: string }[];
          duplicate: boolean;
        }>(`/kitchen/stock/orders/${id}/receive`, { method: "POST", body: { ...sent, receiptId: attempt.idFor(sent) } });
      } catch (e) {
        // No answer: it may have been recorded, and trying again is safe. Any answer ends this attempt's id.
        if (e instanceof ApiError && e.status === 0) throw new Error(couldNotTellIfSaved(), { cause: e });
        attempt.settled();
        throw e;
      }
      attempt.settled();
      setCame(null);
      setDone(
        [
          r.received.length ? t("orders.inStock", { join: r.received.map((x) => `${qty(x.packs)} × ${x.name}`).join(", ") }) : "",
          r.notInStock.length ? t("orders.notCountedInStockHereSo", { join: r.notInStock.map((x) => x.name).join(", ") }) : "",
          r.order.status === "received" ? t("orders.theOrderIsClosed") : "",
        ]
          .filter(Boolean)
          .join(" ") || null,
      );
      return r.order;
    }, null);

  return (
    <>
      <ScreenHeader kicker={STATUS()[o.status]} title={supplier(o.vendorName)} />
      <Body>
        {done ? <Notice toast>{done}</Notice> : null}
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {draft && o.plansChanged ? <Notice>{t("orders.plansChanged")}</Notice> : null}
        {o.together?.length ? (
          <Notice>
            {t(draft ? "orders.goesWith" : "orders.wentWith", {
              sites: o.together.map((x) => t("orders.siteLines", { site: x.siteName, count: x.lines.length })).join(", "),
            })}
          </Notice>
        ) : null}
        <p className="inv-print-only">
          {o.siteName || site} · {dayAndTime(o.orderedAt ?? o.createdAt)}
        </p>
        {o.lines.map((l) =>
          draft && manager ? (
            <div key={l.id} className="inv-panel__row inv-order-line">
              <span>
                <strong>{l.name}</strong>
                <span className="fc-block fc-muted">
                  {[
                    l.packQty === 1
                      ? t("orders.in", { packUnit: unitShort(l.packUnit) })
                      : t("orders.packsOf", { packQty: qty(l.packQty), packUnit: unitShort(l.packUnit) }),
                    l.sku ? t("orders.article", { sku: l.sku }) : "",
                    l.packPriceCents == null
                      ? ""
                      : l.packQty === 1
                        ? t("orders.per", { price: money(l.packPriceCents, company.currency), packUnit: unitShort(l.packUnit) })
                        : t("orders.aPack", { price: money(l.packPriceCents, company.currency) }),
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </span>
              </span>
              <Stepper
                label={t("orders.packs", { name: l.name })}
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
                  {t("orders.ofInSoFar", { receivedPacks: qty(l.receivedPacks), packs: qty(l.packs) })}
                </span>
              </span>
              <Stepper
                label={t("orders.packsThatCameIn", { name: l.name })}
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
                [
                  l.sku ? `article ${l.sku}` : "",
                  o.status !== "draft" ? t("orders.ofCameIn", { receivedPacks: qty(l.receivedPacks), packs: qty(l.packs) }) : "",
                ]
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
            label={t("orders.inAll")}
            value={money(
              draft ? Math.round(o.lines.reduce((sum, l) => sum + (l.packPriceCents ?? 0) * (packs[l.id] ?? 0), 0)) : o.totalCents,
              company.currency,
            )}
          />
        ) : null}
        {draft && o.advice ? (
          <DeliveryAdvice
            advice={o.advice}
            vendorName={supplier(o.vendorName)}
            currency={company.currency}
            stale={changed}
            onAdd={manager ? (x) => void act(() => addTopUp(x), t("orders.addedOnePack", { name: x.name })) : null}
            busy={busy}
          />
        ) : null}
        {draft && manager ? (
          <TextField label={t("orders.noteForTheSupplierOptional")} value={note} onChange={setNote} />
        ) : o.note ? (
          <p>{o.note}</p>
        ) : null}

        <div className="inv-noprint">
          {draft && manager ? (
            <Actions>
              {changed ? (
                <Button onClick={() => void act(save, t("orders.saved"))} disabled={busy}>
                  {t("orders.saveTheChanges")}
                </Button>
              ) : null}
              <Button variant={changed ? "secondary" : "primary"} onClick={() => void share()} disabled={changed}>
                {t("orders.share")}
              </Button>
              <Button variant="secondary" onClick={() => window.print()} disabled={changed}>
                {t("orders.print")}
              </Button>
              {changed ? null : (
                <ButtonLink href={`${csv(o.id)}${o.together?.length ? "&together=1" : ""}`} download>
                  {t(o.together?.length ? "orders.downloadCsvAll" : "orders.downloadCsv")}
                </ButtonLink>
              )}
              {mailOn && o.vendorEmail ? (
                <Button
                  variant="secondary"
                  onClick={() =>
                    void act(
                      () => api<Order>(`/kitchen/stock/orders/${id}/email`, { method: "POST" }),
                      t("orders.mailed", { email: o.vendorEmail }),
                    )
                  }
                  disabled={busy || changed}
                >
                  {t("orders.mailTo", { email: o.vendorEmail })}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                onClick={() =>
                  void act(
                    () => api<Order>(`/kitchen/stock/orders/${id}/ordered`, { method: "POST" }),
                    t(o.together?.length ? "orders.markedAllAsSent" : "orders.markedAsSentTickItOff"),
                  )
                }
                disabled={busy || changed}
              >
                {t(o.together?.length ? "orders.itSSentMarkAllAsOrdered" : "orders.itSSentMarkAsOrdered")}
              </Button>
              {(o.canJoin ?? []).map((x) => (
                <Button
                  key={x.id}
                  variant="secondary"
                  onClick={() =>
                    void act(
                      () => api<Order>(`/kitchen/stock/orders/${id}/join`, { method: "POST", body: { orderId: x.id } }),
                      t("orders.joined", { site: x.siteName }),
                    )
                  }
                  disabled={busy || changed}
                >
                  {t("orders.sendWith", { site: x.siteName, count: x.lines })}
                </Button>
              ))}
              {o.together?.length ? (
                <Button
                  variant="secondary"
                  onClick={() => void act(() => api<Order>(`/kitchen/stock/orders/${id}/leave`, { method: "POST" }), t("orders.left"))}
                  disabled={busy || changed}
                >
                  {t("orders.leave")}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                onClick={() => void act(() => api<Order>(`/kitchen/stock/orders/${id}/cancel`, { method: "POST" }), t("orders.cancelled2"))}
                disabled={busy}
              >
                {t("orders.cancelTheOrder")}
              </Button>
            </Actions>
          ) : o.status === "ordered" ? (
            came ? (
              <Actions>
                <Button onClick={() => void receive(false)} disabled={busy || !Object.values(came).some((n) => n > 0)}>
                  {busy ? t("orders.saving") : t("orders.putItInStock")}
                </Button>
                <Button variant="secondary" onClick={() => setCame(null)}>
                  {t("orders.back")}
                </Button>
              </Actions>
            ) : (
              <Actions>
                <Button onClick={() => setCame(Object.fromEntries(o.lines.map((l) => [l.id, Math.max(0, l.packs - l.receivedPacks)])))}>
                  {t("orders.aDeliveryCameIn")}
                </Button>
                <Button variant="secondary" onClick={() => window.print()}>
                  {t("orders.print")}
                </Button>
                <ButtonLink href={csv(o.id)} download>
                  {t("orders.downloadCsv")}
                </ButtonLink>
                {manager ? (
                  <Button variant="secondary" onClick={() => void receive(true)} disabled={busy}>
                    {t("orders.closeItTheRestIsnT")}
                  </Button>
                ) : null}
              </Actions>
            )
          ) : null}
          <Actions>
            <Button variant="secondary" onClick={() => go("orders")}>
              {t("orders.allOrders")}
            </Button>
          </Actions>
        </div>
      </Body>
    </>
  );
}
