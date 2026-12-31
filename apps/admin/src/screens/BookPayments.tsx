import { useState, type FormEvent } from "react";
import { EmptyState, Check, Actions, Button, Line, Notice, RecordGate, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, confirmPassword } from "../api.ts";
import en from "../locales/en/bookPayments.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("bookPayments.cancelled"));
const euros = (cents: number) => (cents / 100).toFixed(2);

interface Supplier {
  id: string;
  name: string;
  hasIban: boolean;
}
interface Details {
  vatNumber: string | null;
  address: string | null;
  iban: string | null;
  canSeal: boolean;
}

/** A supplier's VAT number, address and bank account, for bills and the payment file (ADR 0035, phase 2). */
export function SupplierDetails({ canWrite }: { canWrite: boolean }) {
  const [version, setVersion] = useState(0);
  const list = useRecord<{ suppliers: Supplier[] }>(() => api("/kitchen/books/suppliers"), `book-suppliers-${version}`);
  const [chosen, setChosen] = useState("");
  return (
    <RecordGate record={list}>
      {(r) => {
        const suppliers = r!.suppliers;
        if (suppliers.length === 0) return <EmptyState>{t("bookPayments.noSuppliers")}</EmptyState>;
        const id = suppliers.some((s) => s.id === chosen) ? chosen : suppliers[0]!.id;
        const current = suppliers.find((s) => s.id === id)!;
        return (
          <>
            <SelectField
              label={t("bookPayments.supplier")}
              value={id}
              onChange={setChosen}
              options={suppliers.map((s) => ({
                value: s.id,
                label: `${s.name} · ${s.hasIban ? t("bookPayments.hasIban") : t("bookPayments.noIban")}`,
              }))}
            />
            <DetailsForm key={id} supplier={current} canWrite={canWrite} onSaved={() => setVersion((n) => n + 1)} />
          </>
        );
      }}
    </RecordGate>
  );
}

function DetailsForm({ supplier, canWrite, onSaved }: { supplier: Supplier; canWrite: boolean; onSaved: () => void }) {
  const record = useRecord<Details>(() => api(`/kitchen/books/suppliers/${supplier.id}`), `book-supplier-${supplier.id}`);
  return (
    <RecordGate record={record}>{(d) => <DetailsFields supplier={supplier} start={d!} canWrite={canWrite} onSaved={onSaved} />}</RecordGate>
  );
}

function DetailsFields({
  supplier,
  start,
  canWrite,
  onSaved,
}: {
  supplier: Supplier;
  start: Details;
  canWrite: boolean;
  onSaved: () => void;
}) {
  const [vat, setVat] = useState(start.vatNumber ?? "");
  const [address, setAddress] = useState(start.address ?? "");
  const [iban, setIban] = useState(start.iban ?? "");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api(`/kitchen/books/suppliers/${supplier.id}`, { method: "PUT", body: { vatNumber: vat, address, iban } });
      setMessage(t("bookPayments.saved", { name: supplier.name }));
      onSaved();
    } catch (err) {
      setError(said(err));
    }
  }
  if (!canWrite) {
    return (
      <>
        <Line label={t("bookPayments.vatNumber")} sub="" value={start.vatNumber ?? ""} />
        <Line label={t("bookPayments.address")} sub="" value={start.address ?? ""} />
        <Line label={t("bookPayments.iban")} sub={t("bookPayments.ibanHint")} value={start.iban ?? ""} />
      </>
    );
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {!start.canSeal ? <Notice tone="info">{t("bookPayments.noSeal")}</Notice> : null}
      <TextField label={t("bookPayments.vatNumber")} value={vat} onChange={setVat} />
      <TextField label={t("bookPayments.address")} value={address} onChange={setAddress} />
      <TextField label={t("bookPayments.iban")} value={iban} onChange={setIban} />
      <p className="fc-line__sub">{t("bookPayments.ibanHint")}</p>
      <Actions>
        <Button type="submit">{t("bookPayments.save")}</Button>
      </Actions>
    </form>
  );
}

interface OpenBill {
  id: string;
  vendorName: string;
  number: string;
  dueDate: string;
  kind: "invoice" | "credit";
  openCents: number;
}

/** Ticks open invoices and downloads a SEPA file for them. The password is asked again first, as the server insists. */
export function PaymentFile() {
  const record = useRecord<{ bills: OpenBill[] }>(() => api("/kitchen/books/bills?open=1"), "book-pay-bills");
  const [ticked, setTicked] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [iban, setIban] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function make(e: FormEvent, bills: OpenBill[]) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    if (ticked.length === 0) return setError(t("bookPayments.pickSome"));
    try {
      const { recent } = await api<{ recent: boolean }>("/kitchen/confirm-password");
      if (!recent && !(await confirmPassword())) return setError(t("bookPayments.cancelled"));
      const res = await fetch("/api/kitchen/books/payments/sepa", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ billIds: ticked, date, debtorName: name, debtorIban: iban }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return setError(body.error ?? t("bookPayments.cancelled"));
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `payments-${date}.xml`;
      a.click();
      URL.revokeObjectURL(url);
      const total = bills.filter((b) => ticked.includes(b.id)).reduce((n, b) => n + b.openCents, 0);
      setMessage(t("bookPayments.fileMade", { count: ticked.length, total: euros(total) }));
      setTicked([]);
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <RecordGate record={record}>
      {(r) => {
        const bills = r!.bills.filter((b) => b.kind === "invoice");
        return (
          <form onSubmit={(e) => void make(e, bills)}>
            <h2>{t("bookPayments.fileTitle")}</h2>
            <p className="fc-line__sub">{t("bookPayments.fileHint")}</p>
            {message ? <Notice tone="info">{message}</Notice> : null}
            {error ? <Notice tone="error">{error}</Notice> : null}
            {bills.length === 0 ? <EmptyState>{t("bookPayments.noOpen")}</EmptyState> : null}
            {bills.map((b) => (
              <label key={b.id} className="fc-line">
                <Check
                  bare
                  label={t("bookPayments.pickBill", { number: b.number, name: b.vendorName })}
                  checked={ticked.includes(b.id)}
                  onChange={(on) => setTicked(on ? [...ticked, b.id] : ticked.filter((x) => x !== b.id))}
                />
                <Line
                  label={`${b.vendorName} · ${b.number}`}
                  sub={t("bookPayments.billSub", { amount: euros(b.openCents), date: b.dueDate })}
                  value=""
                />
              </label>
            ))}
            {bills.length > 0 ? (
              <>
                <TextField label={t("bookPayments.debtorName")} value={name} onChange={setName} required />
                <TextField label={t("bookPayments.debtorIban")} value={iban} onChange={setIban} required />
                <TextField label={t("bookPayments.payDate")} type="date" value={date} onChange={setDate} required />
                <Actions>
                  <Button type="submit" variant="secondary">
                    {t("bookPayments.makeFile")}
                  </Button>
                </Actions>
              </>
            ) : null}
          </form>
        );
      }}
    </RecordGate>
  );
}
