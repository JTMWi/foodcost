import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, LinkLine, Missing, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError, editsPrices } from "../api.ts";
import en from "../locales/en/vendors.json";

const t = textsOf("web", en);

export interface Vendor {
  id: string;
  name: string;
  contact: string | null;
  notes: string | null;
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
        {error ? <Notice tone="error">{error}</Notice> : null}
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
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!id) return;
    api<Vendor[]>("/kitchen/vendors").then(
      (all) => {
        const v = all.find((x) => x.id === id);
        if (!v) return setErrors({ form: t("vendors.thatVendorDoesnTExistAny") });
        setName(v.name);
        setContact(v.contact ?? "");
        setNotes(v.notes ?? "");
      },
      (e: Error) => setErrors({ form: e.message }),
    );
  }, [id]);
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
    void save({ name, contact: contact || null, notes: notes || null });
  };
  return (
    <>
      <ScreenHeader kicker={t("vendors.vendors")} title={id ? name || t("vendors.vendor") : t("vendors.newVendor")} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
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
