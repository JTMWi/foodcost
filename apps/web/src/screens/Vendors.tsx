import { useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  LinkLine,
  Missing,
  Notice,
  RecordGate,
  ScreenHeader,
  TextField,
  textsOf,
  ToggleChips,
  useRecord,
} from "@foodcost/ui";
import { api, ApiError, editsPrices } from "../api.ts";
import { money, parseNumber } from "../format.ts";
import { VendorPapers } from "./VendorPapers.tsx";
import en from "../locales/en/vendors.json";

const t = textsOf("web", en);

export interface Vendor {
  id: string;
  name: string;
  contact: string | null;
  /** Where orders are mailed. */
  orderEmail?: string | null;
  notes: string | null;
  /** Days from order to delivery, when the supplier said; used for order-by dates on planned production. */
  leadTimeDays?: number | null;
  conditions?: Conditions;
  archived: boolean;
  ingredients: number;
  withoutPrice: number;
}
type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
/** A supplier's delivery conditions: each one is empty until someone types the supplier's terms. */
interface Conditions {
  minOrderCents: number | null;
  deliveryCostCents: number | null;
  freeDeliveryCents: number | null;
  deliveryDays: Weekday[];
  orderDeadline: string | null;
  orderDaysBefore?: number | null;
  orderByTime?: string | null;
  paymentDays: number | null;
}
/** By when to order, from the numbers when there are any, else in the supplier's words. */
export function deadlineText(c: Conditions): string {
  const time = c.orderByTime ?? null;
  const before = c.orderDaysBefore ?? null;
  if (before == null && time == null) return c.orderDeadline ? t("vendors.orderBy", { when: c.orderDeadline }) : "";
  if (!before) return time ? t("vendors.orderSameDayTime", { time }) : t("vendors.orderSameDay");
  return time ? t("vendors.orderDaysBeforeTime", { count: before, time }) : t("vendors.orderDaysBefore", { count: before });
}
const DAYS = (): [Weekday, string][] => [
  ["mon", t("vendors.mon")],
  ["tue", t("vendors.tue")],
  ["wed", t("vendors.wed")],
  ["thu", t("vendors.thu")],
  ["fri", t("vendors.fri")],
  ["sat", t("vendors.sat")],
  ["sun", t("vendors.sun")],
];

/** The conditions in one line, only what is known: "Minimum order € 50.00 · Delivery € 15.00 · …". */
export function conditionsLine(c: Conditions | undefined, currency: string): string {
  if (!c) return "";
  return [
    c.minOrderCents != null ? t("vendors.minimumOf", { amount: money(c.minOrderCents, currency) }) : "",
    c.deliveryCostCents != null ? t("vendors.deliveryOf", { amount: money(c.deliveryCostCents, currency) }) : "",
    c.freeDeliveryCents != null ? t("vendors.freeFrom", { amount: money(c.freeDeliveryCents, currency) }) : "",
    c.deliveryDays.length
      ? t("vendors.deliversOn", {
          days: DAYS()
            .filter(([d]) => c.deliveryDays.includes(d))
            .map(([, name]) => name)
            .join(", "),
        })
      : "",
    deadlineText(c),
    c.paymentDays != null ? t("vendors.payWithin", { count: c.paymentDays }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function VendorList({ role, currency, go }: { role: string; currency: string; go: (path: string) => void }) {
  const [items, setItems] = useState<Vendor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Vendor[]>("/kitchen/vendors").then(setItems, (e: Error) => setError(e.message));
  }, []);
  return (
    <>
      <ScreenHeader
        kicker={t("vendors.prices")}
        title={t("vendors.vendors")}
        actionMenu={
          <>
            {editsPrices(role) ? <Button onClick={() => go("prices/vendors/new")}>{t("vendors.addAVendor")}</Button> : null}
            <Button variant="secondary" onClick={() => go("prices")}>
              {t("vendors.backToPrices")}
            </Button>
          </>
        }
      />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {(items ?? []).map((v) => (
          <LinkLine
            key={v.id}
            href={`#prices/vendors/${v.id}`}
            onOpen={() => go(`prices/vendors/${v.id}`)}
            status={v.withoutPrice ? "attention" : "good"}
            label={<strong>{v.name}</strong>}
            sub={[v.contact ?? "", conditionsLine(v.conditions, currency)].filter(Boolean).join(" · ")}
            value={
              <>
                {t("vendors.items", { count: v.ingredients })}
                {v.withoutPrice ? <Missing>{t("vendors.withoutAPrice", { withoutPrice: v.withoutPrice })}</Missing> : null}
              </>
            }
          />
        ))}
        {items && items.length === 0 ? <p>{t("vendors.noVendorsYetAddTheSuppliers")}</p> : null}
      </Body>
    </>
  );
}

export function VendorForm({ id, role, go }: { id: string | null; role: string; go: (path: string) => void }) {
  // The vendor is loaded before the form is drawn, so it can't be saved empty over the real one (hardening plan 2.2).
  const record = useRecord(
    id
      ? async () => {
          const v = (await api<Vendor[]>("/kitchen/vendors")).find((x) => x.id === id);
          if (!v) throw new Error(t("vendors.thatVendorDoesnTExistAny"));
          return v;
        }
      : null,
    id ?? "new",
  );
  return <RecordGate record={record}>{(v) => <VendorFormBody id={id} role={role} go={go} initial={v} />}</RecordGate>;
}

function VendorFormBody({
  id,
  role,
  go,
  initial: v,
}: {
  id: string | null;
  role: string;
  go: (path: string) => void;
  initial: Vendor | null;
}) {
  const [name, setName] = useState(v?.name ?? "");
  const [contact, setContact] = useState(v?.contact ?? "");
  const [orderEmail, setOrderEmail] = useState(v?.orderEmail ?? "");
  const [notes, setNotes] = useState(v?.notes ?? "");
  const [lead, setLead] = useState(v?.leadTimeDays != null ? String(v.leadTimeDays) : "");
  const euros = (cents: number | null | undefined) => (cents != null ? (cents / 100).toFixed(2) : "");
  const [minOrder, setMinOrder] = useState(euros(v?.conditions?.minOrderCents));
  const [deliveryCost, setDeliveryCost] = useState(euros(v?.conditions?.deliveryCostCents));
  const [freeFrom, setFreeFrom] = useState(euros(v?.conditions?.freeDeliveryCents));
  const [days, setDays] = useState<Weekday[]>(v?.conditions?.deliveryDays ?? []);
  const oldDeadline = v?.conditions?.orderDeadline ?? "";
  const [daysBefore, setDaysBefore] = useState(v?.conditions?.orderDaysBefore != null ? String(v.conditions.orderDaysBefore) : "");
  const [byTime, setByTime] = useState(v?.conditions?.orderByTime ?? "");
  const [payment, setPayment] = useState(v?.conditions?.paymentDays != null ? String(v.conditions.paymentDays) : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  async function save(body: Record<string, unknown>) {
    setBusy(true);
    try {
      if (id) await api(`/kitchen/vendors/${id}`, { method: "PATCH", body });
      else await api("/kitchen/vendors", { method: "POST", body });
      go("prices/vendors");
    } catch (err) {
      setErrors({
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : t("vendors.somethingWentWrong"),
      });
    } finally {
      setBusy(false);
    }
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const leadDays = lead.trim() === "" ? null : Number(lead);
    const errs: Record<string, string> = {};
    if (leadDays != null && (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > 60))
      errs.leadTimeDays = t("vendors.daysToDeliverError");
    // An amount typed as "50" or "50,00" is sent in cents; an empty field says "not known".
    const cents = (text: string, field: string) => {
      if (!text.trim()) return null;
      const n = parseNumber(text);
      if (n == null || n < 0) errs[field] = t("vendors.amountError");
      return n == null ? null : Math.round(n * 100);
    };
    const minOrderCents = cents(minOrder, "minOrderCents");
    const deliveryCostCents = cents(deliveryCost, "deliveryCostCents");
    const freeDeliveryCents = cents(freeFrom, "freeDeliveryCents");
    const orderDaysBefore = daysBefore.trim() === "" ? null : Number(daysBefore);
    if (orderDaysBefore != null && (!Number.isInteger(orderDaysBefore) || orderDaysBefore < 0 || orderDaysBefore > 14)) {
      errs.orderDaysBefore = t("vendors.orderDaysBeforeError");
    }
    if (byTime.trim() && !/^([01]?\d|2[0-3]):[0-5]\d$/.test(byTime.trim())) errs.orderByTime = t("vendors.orderByTimeError");
    const paymentDays = payment.trim() === "" ? null : Number(payment);
    if (paymentDays != null && (!Number.isInteger(paymentDays) || paymentDays < 0 || paymentDays > 365)) {
      errs.paymentDays = t("vendors.daysToPayError");
    }
    setErrors(errs);
    if (Object.keys(errs).length) return;
    void save({
      name,
      contact: contact || null,
      orderEmail: orderEmail.trim() || null,
      notes: notes || null,
      leadTimeDays: leadDays,
      minOrderCents,
      deliveryCostCents,
      freeDeliveryCents,
      deliveryDays: days,
      orderDaysBefore,
      orderByTime: byTime.trim() || null,
      // The older deadline in words makes way once the numbers say it.
      ...(orderDaysBefore != null || byTime.trim() ? { orderDeadline: null } : {}),
      paymentDays,
    });
  };
  return (
    <>
      <ScreenHeader kicker={t("vendors.vendors")} title={id ? name || t("vendors.vendor") : t("vendors.newVendor")} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
          <TextField label={t("vendors.name")} value={name} onChange={setName} error={errors.name} required />
          <TextField
            label={t("vendors.howToOrderOptional")}
            value={contact}
            onChange={setContact}
            hint={t("vendors.phoneEmailOrWebsite")}
          />
          <TextField
            label={t("vendors.orderEmailOptional")}
            type="email"
            value={orderEmail}
            onChange={setOrderEmail}
            error={errors.orderEmail}
            hint={t("vendors.orderEmailHint")}
          />
          <TextField
            label={t("vendors.notesOptional")}
            value={notes}
            onChange={setNotes}
            hint={t("vendors.forExampleDeliveryDaysOrMinimum")}
          />
          <TextField
            label={t("vendors.daysToDeliverOptional")}
            value={lead}
            onChange={setLead}
            error={errors.leadTimeDays}
            hint={t("vendors.daysToDeliverHint")}
            inputMode="numeric"
          />
          <h2 className="fc-h2">{t("vendors.deliveryConditions")}</h2>
          <p className="fc-line__sub">{t("vendors.deliveryConditionsHint")}</p>
          <TextField
            label={t("vendors.minimumOrder")}
            value={minOrder}
            onChange={setMinOrder}
            error={errors.minOrderCents}
            inputMode="decimal"
          />
          <TextField
            label={t("vendors.deliveryCost")}
            value={deliveryCost}
            onChange={setDeliveryCost}
            error={errors.deliveryCostCents}
            inputMode="decimal"
          />
          <TextField
            label={t("vendors.freeDeliveryFrom")}
            value={freeFrom}
            onChange={setFreeFrom}
            error={errors.freeDeliveryCents}
            hint={t("vendors.freeDeliveryHint")}
            inputMode="decimal"
          />
          <ToggleChips
            label={t("vendors.deliveryDays")}
            options={DAYS().map(([value, label]) => ({ value, label }))}
            value={days}
            onChange={setDays}
          />
          <TextField
            label={t("vendors.orderDaysBeforeLabel")}
            value={daysBefore}
            onChange={setDaysBefore}
            error={errors.orderDaysBefore}
            inputMode="numeric"
            hint={oldDeadline ? t("vendors.orderDaysBeforeHintOld", { old: oldDeadline }) : t("vendors.orderDaysBeforeHint")}
          />
          <TextField
            label={t("vendors.orderByTimeLabel")}
            value={byTime}
            onChange={setByTime}
            error={errors.orderByTime}
            hint={t("vendors.orderByTimeHint")}
          />
          <TextField label={t("vendors.daysToPay")} value={payment} onChange={setPayment} error={errors.paymentDays} inputMode="numeric" />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("vendors.saving") : t("vendors.save")}
            </Button>
            {id ? (
              <Button variant="secondary" onClick={() => void save({ archived: true })}>
                {t("vendors.stopUsingThisVendor")}
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => go("prices/vendors")}>
              {t("vendors.cancel")}
            </Button>
          </Actions>
        </form>
        {id ? <VendorPapers vendorId={id} mayAdd={editsPrices(role)} /> : null}
      </Body>
    </>
  );
}
