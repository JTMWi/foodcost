import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, LinkLine, Missing, Notice, RecordGate, ScreenHeader, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, ApiError, editsPrices } from "../api.ts";
import en from "../locales/en/vendors.json";

const t = textsOf("web", en);

export interface Vendor {
  id: string;
  name: string;
  contact: string | null;
  notes: string | null;
  /** Days from order to delivery, when the supplier said; used for order-by dates on planned production. */
  leadTimeDays?: number | null;
  archived: boolean;
  ingredients: number;
  withoutPrice: number;
}

export function VendorList({ role, go }: { role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<Vendor[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Vendor[]>("/kitchen/vendors").then(setItems, (e: Error) => setError(e.message));
  }, []);
  return (
    <>
      <ScreenHeader kicker={t("vendors.prices")} title={t("vendors.vendors")} />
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
            sub={v.contact ?? ""}
            value={
              <>
                {t("vendors.items", { count: v.ingredients })}
                {v.withoutPrice ? <Missing>{t("vendors.withoutAPrice", { withoutPrice: v.withoutPrice })}</Missing> : null}
              </>
            }
          />
        ))}
        {items && items.length === 0 ? <p>{t("vendors.noVendorsYetAddTheSuppliers")}</p> : null}
        <Actions>
          {editsPrices(role) ? <Button onClick={() => go("prices/vendors/new")}>{t("vendors.addAVendor")}</Button> : null}
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("vendors.backToPrices")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

export function VendorForm({ id, go }: { id: string | null; go: (path: string) => void }) {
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
  return <RecordGate record={record}>{(v) => <VendorFormBody id={id} go={go} initial={v} />}</RecordGate>;
}

function VendorFormBody({ id, go, initial: v }: { id: string | null; go: (path: string) => void; initial: Vendor | null }) {
  const [name, setName] = useState(v?.name ?? "");
  const [contact, setContact] = useState(v?.contact ?? "");
  const [notes, setNotes] = useState(v?.notes ?? "");
  const [lead, setLead] = useState(v?.leadTimeDays != null ? String(v.leadTimeDays) : "");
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
    const days = lead.trim() === "" ? null : Number(lead);
    if (days != null && (!Number.isInteger(days) || days < 0 || days > 60)) {
      setErrors({ leadTimeDays: t("vendors.daysToDeliverError") });
      return;
    }
    void save({ name, contact: contact || null, notes: notes || null, leadTimeDays: days });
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
      </Body>
    </>
  );
}
