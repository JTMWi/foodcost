import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, LinkLine, Missing, Notice, ScreenHeader, TextField } from "@foodcost/ui";
import { api, ApiError, editsPrices } from "../api.ts";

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
      <ScreenHeader kicker="Prices" title="Vendors" />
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
                {v.ingredients} {v.ingredients === 1 ? "item" : "items"}
                {v.withoutPrice ? <Missing>{v.withoutPrice} without a price</Missing> : null}
              </>
            }
          />
        ))}
        {items && items.length === 0 ? <p>No vendors yet. Add the suppliers you buy from, then pick one on each ingredient.</p> : null}
        <Actions>
          {editsPrices(role) ? <Button onClick={() => go("prices/vendors/new")}>Add a vendor</Button> : null}
          <Button variant="secondary" onClick={() => go("prices")}>
            Back to prices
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
        if (!v) return setErrors({ form: "That vendor doesn't exist any more." });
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
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : "Something went wrong.",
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
      <ScreenHeader kicker="Vendors" title={id ? name || "Vendor" : "New vendor"} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField label="Name" value={name} onChange={setName} error={errors.name} required />
          <TextField label="How to order (optional)" value={contact} onChange={setContact} hint="Phone, email or website" />
          <TextField label="Notes (optional)" value={notes} onChange={setNotes} hint="For example delivery days or minimum order" />
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save"}
            </Button>
            {id ? (
              <Button variant="secondary" onClick={() => void save({ archived: true })}>
                Stop using this vendor
              </Button>
            ) : null}
            <Button variant="secondary" onClick={() => go("prices/vendors")}>
              Cancel
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
