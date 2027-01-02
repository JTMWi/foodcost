import { useEffect, useState } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  LinkLine,
  Notice,
  parseDecimal,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextAreaField,
  TextField,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { api, type Asset, type BookingFull, type BookingLine, type CustomerLine, type Site, type Status } from "../api.ts";
import en from "../locales/en/bookings.json";
import { HandoverPanel } from "./Handover.tsx";
import { InvoicePanel } from "./Invoice.tsx";
import { dayOfMoment, momentOf, periodWords, timeOfMoment } from "./times.ts";

const t = textsOf("rentout", en);
const statusWords = (s: Status) =>
  s === "request"
    ? t("bookings.status.request")
    : s === "confirmed"
      ? t("bookings.status.confirmed")
      : s === "out"
        ? t("bookings.status.out")
        : s === "returned"
          ? t("bookings.status.returned")
          : s === "closed"
            ? t("bookings.status.closed")
            : t("bookings.status.cancelled");
const money = (currency: string, cents: number) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
const euros = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : String(cents / 100));

/** The bookings, soonest first. Cancelled ones are hidden until asked for. */
export function Bookings({ mayWrite, currency }: { mayWrite: boolean; currency: string }) {
  const [cancelled, setCancelled] = useState(false);
  const [list, setList] = useState<BookingLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<BookingLine[]>("/rental/bookings").then(setList, (e: unknown) => setError(e instanceof Error ? e.message : ""));
  }, []);
  const shown = list?.filter((b) => cancelled || b.status !== "cancelled");
  return (
    <>
      <ScreenHeader
        title={t("bookings.title")}
        actionMenu={mayWrite ? <Button onClick={() => (window.location.hash = "bookings/new")}>{t("bookings.add")}</Button> : undefined}
      />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {shown && shown.length === 0 ? <EmptyState>{t("bookings.empty")}</EmptyState> : null}
        {shown?.map((b) => (
          <LinkLine
            key={b.id}
            href={`#bookings/${b.id}`}
            label={`${b.number} · ${b.customerName}`}
            value=""
            sub={
              b.totalCents === undefined
                ? t("bookings.lineSub", { period: periodWords(b.from, b.to), status: statusWords(b.status) })
                : t("bookings.lineSubTotal", {
                    period: periodWords(b.from, b.to),
                    status: statusWords(b.status),
                    total: money(currency, b.totalCents),
                  })
            }
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => setCancelled((c) => !c)}>
            {cancelled ? t("bookings.hideCancelled") : t("bookings.showCancelled")}
          </Button>
          <Button variant="secondary" onClick={() => (window.location.hash = "customers")}>
            {t("bookings.customers")}
          </Button>
          <Button variant="secondary" onClick={() => (window.location.hash = "damage")}>
            {t("bookings.damage")}
          </Button>
          <Button variant="secondary" onClick={() => (window.location.hash = "reports")}>
            {t("bookings.reports")}
          </Button>
          <Button variant="secondary" onClick={() => (window.location.hash = "checklists")}>
            {t("bookings.checklists")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

interface Choices {
  booking: BookingFull | null;
  customers: CustomerLine[];
  assets: Asset[];
  sites: Site[];
}

/** One booking. `id` null makes a new one. */
export function Booking({
  id,
  mayWrite,
  mayPrice,
  mayHandover,
  currency,
}: {
  id: string | null;
  mayWrite: boolean;
  mayPrice: boolean;
  mayHandover: boolean;
  currency: string;
}) {
  const [version, setVersion] = useState(0);
  const record = useRecord<Choices>(
    () =>
      Promise.all([
        id ? api<BookingFull>(`/rental/bookings/${id}`) : Promise.resolve(null),
        api<CustomerLine[]>("/rental/customers"),
        api<Asset[]>("/rental/assets"),
        api<Site[]>("/kitchen/sites"),
      ]).then(([booking, customers, assets, sites]) => ({ booking, customers, assets, sites })),
    `${id ?? "new"}:${version}`,
  );
  return (
    <>
      <ScreenHeader
        kicker={t("bookings.title")}
        title={id ? t("bookings.edit") : t("bookings.add")}
        action={<a href="#bookings">{t("bookings.back")}</a>}
      />
      <Body>
        <RecordGate record={record}>
          {(v) =>
            v ? (
              <BookingForm
                key={version}
                v={v}
                mayWrite={mayWrite}
                mayPrice={mayPrice}
                mayHandover={mayHandover}
                currency={currency}
                changed={() => setVersion((n) => n + 1)}
              />
            ) : null
          }
        </RecordGate>
      </Body>
    </>
  );
}

interface Row {
  key: number;
  assetId: string;
  qty: string;
  price: string;
}

function BookingForm({
  v,
  mayWrite,
  mayPrice,
  mayHandover,
  currency,
  changed,
}: {
  v: Choices;
  mayWrite: boolean;
  mayPrice: boolean;
  mayHandover: boolean;
  currency: string;
  changed: () => void;
}) {
  const b = v.booking;
  const holds = b === null || b.status === "request" || b.status === "confirmed";
  const editable = mayWrite && holds;
  const [customerId, setCustomerId] = useState(b?.customerId ?? "");
  const [siteId, setSiteId] = useState(b?.siteId ?? v.sites[0]?.id ?? "");
  const [fromDay, setFromDay] = useState(dayOfMoment(b?.from ?? Date.now()));
  const [fromTime, setFromTime] = useState(b ? timeOfMoment(b.from) : "09:00");
  const [toDay, setToDay] = useState(dayOfMoment(b?.to ?? Date.now()));
  const [toTime, setToTime] = useState(b ? timeOfMoment(b.to) : "17:00");
  const [delivery, setDelivery] = useState<"pickup" | "delivery">(b?.delivery ?? "pickup");
  const [fee, setFee] = useState(euros(b?.deliveryFeeCents || null));
  const [note, setNote] = useState(b?.note ?? "");
  const [rows, setRows] = useState<Row[]>(() => {
    if (b) return b.lines.map((l, i) => ({ key: i, assetId: l.assetId, qty: String(l.qty), price: l.typed ? euros(l.priceCents) : "" }));
    const first = v.assets.find((a) => a.siteId === (v.sites[0]?.id ?? ""));
    return first ? [{ key: 0, assetId: first.id, qty: "1", price: "" }] : [];
  });
  const [error, setError] = useState<{ message: string; field: string | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const [sure, setSure] = useState(false);
  const at = (f: string) => (error?.field === f ? error.message : null);
  const siteAssets = v.assets.filter((a) => a.siteId === siteId);
  const change = (key: number, patch: Partial<Row>) => setRows((r) => r.map((x) => (x.key === key ? { ...x, ...patch } : x)));

  async function save() {
    setError(null);
    setSaved(false);
    const from = momentOf(fromDay, fromTime);
    const to = momentOf(toDay, toTime);
    if (from === null || to === null) return setError({ message: t("bookings.pickTimes"), field: "from" });
    const lines: { assetId: string; qty: number; priceCents?: number }[] = [];
    for (const r of rows) {
      const line: { assetId: string; qty: number; priceCents?: number } = { assetId: r.assetId, qty: Number(r.qty) };
      if (mayPrice && r.price.trim() !== "") {
        const n = parseDecimal(r.price);
        if (n === null) return setError({ message: t("bookings.priceBad"), field: "lines" });
        line.priceCents = Math.round(n * 100);
      }
      lines.push(line);
    }
    const body: Record<string, unknown> = { customerId, siteId, from, to, delivery, note, lines };
    if (mayPrice) {
      const n = fee.trim() === "" ? 0 : parseDecimal(fee);
      if (n === null) return setError({ message: t("bookings.priceBad"), field: "deliveryFeeCents" });
      body.deliveryFeeCents = Math.round(n * 100);
    }
    try {
      if (b) {
        await api(`/rental/bookings/${b.id}`, { method: "PUT", body });
        setSaved(true);
        changed();
      } else {
        const made = await api<{ id: string }>("/rental/bookings", { method: "POST", body });
        window.location.hash = `bookings/${made.id}`;
      }
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "", field: (e as { field?: string }).field ?? null });
    }
  }
  async function act(send: () => Promise<unknown>, then: () => void) {
    setError(null);
    try {
      await send();
      then();
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "", field: null });
    }
  }

  return (
    <>
      {b ? (
        <>
          <p>{`${b.number} · ${statusWords(b.status)}`}</p>
          {b.totalCents !== undefined ? (
            <ul className="fc-lines">
              {b.lines.map((l) => (
                <li key={l.id}>
                  {l.priceCents === undefined
                    ? t("bookings.lineNoPrice", { name: l.assetName, qty: l.qty })
                    : l.typed
                      ? t("bookings.lineTyped", { name: l.assetName, qty: l.qty, price: money(currency, l.priceCents) })
                      : t("bookings.lineRate", { name: l.assetName, qty: l.qty, price: money(currency, l.priceCents) })}
                </li>
              ))}
              {b.deliveryFeeCents ? <li>{t("bookings.delivery.fee", { price: money(currency, b.deliveryFeeCents) })}</li> : null}
              <li>
                <strong>{t("bookings.total", { total: money(currency, b.totalCents) })}</strong>
              </li>
            </ul>
          ) : null}
        </>
      ) : null}
      {error && !error.field ? <Notice tone="error">{error.message}</Notice> : null}
      {editable ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          {v.customers.length === 0 ? (
            <Notice tone="info">
              <a href="#customers/new">{t("bookings.newCustomer")}</a>
            </Notice>
          ) : (
            <SelectField
              label={t("bookings.customer")}
              value={customerId}
              onChange={setCustomerId}
              options={[{ value: "", label: t("bookings.chooseCustomer") }, ...v.customers.map((c) => ({ value: c.id, label: c.name }))]}
              error={at("customerId")}
            />
          )}
          <SelectField
            label={t("bookings.site")}
            value={siteId}
            onChange={setSiteId}
            options={v.sites.map((s) => ({ value: s.id, label: s.name }))}
            error={at("siteId")}
          />
          <TextField label={t("bookings.from")} type="date" value={fromDay} onChange={setFromDay} error={at("from")} />
          <TextField label={t("bookings.fromTime")} type="time" value={fromTime} onChange={setFromTime} />
          <TextField label={t("bookings.to")} type="date" value={toDay} onChange={setToDay} error={at("to")} />
          <TextField label={t("bookings.toTime")} type="time" value={toTime} onChange={setToTime} />
          <SelectField<"pickup" | "delivery">
            label={t("bookings.delivery")}
            value={delivery}
            onChange={setDelivery}
            options={[
              { value: "pickup", label: t("bookings.pickup") },
              { value: "delivery", label: t("bookings.deliver") },
            ]}
          />
          {mayPrice ? (
            <TextField
              label={t("bookings.deliveryFee")}
              inputMode="decimal"
              value={fee}
              onChange={setFee}
              hint={t("bookings.feeHint")}
              error={at("deliveryFeeCents")}
            />
          ) : null}
          <h2 className="fc-h2">{t("bookings.items")}</h2>
          {siteAssets.length === 0 ? <Notice tone="info">{t("bookings.noAssets")}</Notice> : null}
          {rows.map((r) => (
            <div key={r.key}>
              <SelectField
                label={t("bookings.item")}
                value={r.assetId}
                onChange={(x) => change(r.key, { assetId: x })}
                options={siteAssets.map((a) => ({ value: a.id, label: a.name }))}
              />
              <TextField label={t("bookings.qty")} type="number" value={r.qty} onChange={(x) => change(r.key, { qty: x })} />
              {mayPrice ? (
                <TextField
                  label={t("bookings.price")}
                  inputMode="decimal"
                  value={r.price}
                  onChange={(x) => change(r.key, { price: x })}
                  hint={t("bookings.priceHint")}
                />
              ) : null}
              <Button variant="secondary" onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}>
                {t("bookings.removeItem")}
              </Button>
            </div>
          ))}
          {at("lines") ? <Notice tone="error">{at("lines")}</Notice> : null}
          <Actions>
            <Button
              variant="secondary"
              onClick={() =>
                setRows((all) => [
                  ...all,
                  { key: Math.max(-1, ...all.map((x) => x.key)) + 1, assetId: siteAssets[0]?.id ?? "", qty: "1", price: "" },
                ])
              }
            >
              {t("bookings.addItem")}
            </Button>
          </Actions>
          <TextAreaField label={t("bookings.note")} value={note} onChange={setNote} error={at("note")} />
          {saved ? <Notice tone="info">{t("bookings.saved")}</Notice> : null}
          <Actions>
            <Button type="submit">{t("bookings.save")}</Button>
          </Actions>
        </form>
      ) : null}
      {b ? (
        <HandoverPanel
          booking={b}
          mayHandover={mayHandover}
          mayWrite={mayWrite}
          mayMoney={b.totalCents !== undefined}
          currency={currency}
          changed={changed}
        />
      ) : null}
      {b && mayWrite && b.totalCents !== undefined ? <InvoicePanel booking={b} currency={currency} /> : null}
      {b && mayWrite ? (
        <Actions>
          {b.status === "request" ? (
            <Button
              variant="secondary"
              onClick={() =>
                void act(() => api(`/rental/bookings/${b.id}/status`, { method: "POST", body: { status: "confirmed" } }), changed)
              }
            >
              {t("bookings.confirm")}
            </Button>
          ) : null}
          {b.status === "request" || b.status === "confirmed" ? (
            <Button
              variant="secondary"
              onClick={() =>
                void act(() => api(`/rental/bookings/${b.id}/status`, { method: "POST", body: { status: "cancelled" } }), changed)
              }
            >
              {t("bookings.cancel")}
            </Button>
          ) : null}
          {b.status === "cancelled" ? (
            <>
              <Button
                variant="secondary"
                onClick={() =>
                  void act(() => api(`/rental/bookings/${b.id}/status`, { method: "POST", body: { status: "request" } }), changed)
                }
              >
                {t("bookings.reopen")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  if (!sure) return setSure(true);
                  void act(
                    () => api(`/rental/bookings/${b.id}`, { method: "DELETE" }),
                    () => (window.location.hash = "bookings"),
                  );
                }}
              >
                {sure ? t("bookings.deleteSure") : t("bookings.delete")}
              </Button>
            </>
          ) : null}
        </Actions>
      ) : null}
    </>
  );
}
