import { useState, type FormEvent } from "react";
import { EmptyState, Actions, Button, Line, Notice, RecordGate, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/bookSales.json";
import { InvoiceView } from "./BookInvoice.tsx";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("bookSales.failed"));
const euros = (cents: number) => (cents / 100).toFixed(2);
/** What a person typed ("12.50", "12,5") as whole cents, 0 for nothing, or null when it is not an amount. */
const cents = (text: string): number | null => {
  const v = text.trim().replace(",", ".");
  if (!v) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
};
const today = () => new Date().toISOString().slice(0, 10);
const METHODS = ["cash", "card", "voucher", "other"] as const;
const methodWord = (m: string) =>
  ({ cash: t("bookSales.payCash"), card: t("bookSales.payCard"), voucher: t("bookSales.payVoucher"), other: t("bookSales.payElse") })[m] ??
  m;

interface Rate {
  code: string;
  percent: number;
}
interface Day {
  date: string;
  entryId: string;
  ref: string;
  totalCents: number;
  reversed: boolean;
}

/** Daily takings: typed by VAT rate and by how they were paid, or filled in from the till's closed sales when the till is on. */
export function Takings({ rates, tillOn, canWrite }: { rates: Rate[]; tillOn: boolean; canWrite: boolean }) {
  const [version, setVersion] = useState(0);
  const days = useRecord<{ days: Day[] }>(() => api("/kitchen/books/takings"), `book-takings-${version}`);
  const [date, setDate] = useState(today());
  const [sold, setSold] = useState<Record<string, string>>({});
  const [paid, setPaid] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function fromTill() {
    setError(null);
    setMessage(null);
    try {
      const r = await api<{
        tickets: number;
        sales: { vatCode: string; grossCents: number }[];
        payments: { method: string; cents: number }[];
      }>(`/kitchen/books/takings/from-till?date=${encodeURIComponent(date)}`);
      if (r.tickets === 0) return setMessage(t("bookSales.fromTillNone"));
      setSold(Object.fromEntries(r.sales.map((s) => [s.vatCode, euros(s.grossCents)])));
      setPaid(Object.fromEntries(r.payments.map((p) => [p.method, euros(p.cents)])));
      setMessage(t("bookSales.fromTillDone", { count: r.tickets }));
    } catch (e) {
      setError(said(e));
    }
  }
  async function book(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const made = await api<{ ref: string }>("/kitchen/books/takings", {
        method: "POST",
        body: {
          date,
          sales: rates.filter((r) => cents(sold[r.code] ?? "")).map((r) => ({ vatCode: r.code, grossCents: cents(sold[r.code] ?? "") })),
          payments: METHODS.filter((m) => cents(paid[m] ?? "")).map((m) => ({ method: m, cents: cents(paid[m] ?? "") })),
        },
      });
      setMessage(t("bookSales.takingsBooked", { date, ref: made.ref }));
      setSold({});
      setPaid({});
      setVersion((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <RecordGate record={days}>
        {(r) => (
          <>
            {r!.days.length === 0 ? <EmptyState>{t("bookSales.noDays")}</EmptyState> : null}
            {r!.days.map((d) => (
              <Line
                key={d.entryId}
                label={t("bookSales.dayLine", { date: d.date, ref: d.ref })}
                sub={d.reversed ? t("bookSales.taken_back") : ""}
                value={euros(d.totalCents)}
              />
            ))}
          </>
        )}
      </RecordGate>
      {canWrite ? (
        <form onSubmit={(e) => void book(e)}>
          <h2>{t("bookSales.takingsTitle")}</h2>
          <p className="fc-line__sub">{t("bookSales.takingsHint")}</p>
          <TextField label={t("bookSales.day")} type="date" value={date} onChange={setDate} required />
          {tillOn ? (
            <Actions>
              <Button variant="secondary" onClick={() => void fromTill()}>
                {t("bookSales.fromTill")}
              </Button>
            </Actions>
          ) : null}
          {rates.map((r) => (
            <TextField
              key={r.code}
              label={t("bookSales.sold", { code: r.code, percent: r.percent })}
              value={sold[r.code] ?? ""}
              onChange={(v) => setSold({ ...sold, [r.code]: v })}
            />
          ))}
          {METHODS.map((m) => (
            <TextField key={m} label={methodWord(m)} value={paid[m] ?? ""} onChange={(v) => setPaid({ ...paid, [m]: v })} />
          ))}
          <Actions>
            <Button type="submit">{t("bookSales.bookTakings")}</Button>
          </Actions>
        </form>
      ) : null}
    </>
  );
}

interface Customer {
  id: string;
  name: string;
  vatNumber: string | null;
  paymentDays: number | null;
  archived: boolean;
}
interface Sale {
  id: string;
  customerName: string;
  number: string;
  dueDate: string;
  kind: "invoice" | "credit";
  totalCents: number;
  openCents: number;
}
interface Account {
  id: string;
  code: string;
  name: string;
  kind: string;
  archived: boolean;
}

/** Customers and the invoices and credit notes sent to them, with what is still owed. */
export function Sales({ rates, canWrite }: { rates: Rate[]; canWrite: boolean }) {
  const [version, setVersion] = useState(0);
  const changed = () => setVersion((n) => n + 1);
  return (
    <>
      <SalesList key={`s${version}`} canWrite={canWrite} onChanged={changed} />
      {canWrite ? <NewInvoice key={`n${version}`} rates={rates} onChanged={changed} /> : null}
      <CustomerList key={`c${version}`} canWrite={canWrite} onChanged={changed} />
    </>
  );
}

function SalesList({ canWrite, onChanged }: { canWrite: boolean; onChanged: () => void }) {
  const sales = useRecord<{ sales: Sale[] }>(() => api("/kitchen/books/sales"), "book-sales");
  const owed = useRecord<{ rows: { customerName: string; openCents: number }[]; totals: { openCents: number } }>(
    () => api("/kitchen/books/receivables"),
    "book-owed-by",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  async function receive(s: Sale) {
    setError(null);
    setMessage(null);
    try {
      await api(`/kitchen/books/sales/${s.id}/receive`, { method: "POST", body: { date: today() } });
      setMessage(t("bookSales.received", { number: s.number }));
      onChanged();
    } catch (e) {
      setError(said(e));
    }
  }
  if (viewing) return <InvoiceView saleId={viewing} onClose={() => setViewing(null)} />;
  return (
    <>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <RecordGate record={owed}>
        {(o) => (
          <Line
            label={t("bookSales.owedTotal")}
            sub={o!.rows.map((r) => `${r.customerName} ${euros(r.openCents)}`).join(" · ")}
            value={euros(o!.totals.openCents)}
          />
        )}
      </RecordGate>
      <h2>{t("bookSales.invoices")}</h2>
      <RecordGate record={sales}>
        {(r) => (
          <>
            {r!.sales.length === 0 ? <EmptyState>{t("bookSales.noInvoices")}</EmptyState> : null}
            {r!.sales.map((s) => (
              <div key={s.id} className="bo-screen">
                <Line
                  label={`${s.number} · ${s.customerName}`}
                  sub={[
                    s.kind === "credit" ? t("bookSales.creditNote") : "",
                    t("bookSales.dueOn", { date: s.dueDate }),
                    s.openCents === 0
                      ? t("bookSales.settled")
                      : s.openCents < s.totalCents
                        ? t("bookSales.stillOpen", { amount: euros(s.openCents) })
                        : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={euros(s.totalCents)}
                />
                <Actions>
                  <Button variant="secondary" onClick={() => setViewing(s.id)}>
                    {t("bookSales.viewInvoice", { number: s.number })}
                  </Button>
                  {canWrite && s.openCents > 0 ? (
                    <Button variant="secondary" onClick={() => void receive(s)}>
                      {t(s.kind === "credit" ? "bookSales.markRefunded" : "bookSales.markReceived", { number: s.number })}
                    </Button>
                  ) : null}
                </Actions>
              </div>
            ))}
          </>
        )}
      </RecordGate>
    </>
  );
}

function NewInvoice({ rates, onChanged }: { rates: Rate[]; onChanged: () => void }) {
  const customers = useRecord<{ customers: Customer[] }>(() => api("/kitchen/books/customers"), "book-sale-customers");
  const accounts = useRecord<{ accounts: Account[] }>(() => api("/kitchen/books/accounts"), "book-sale-accounts");
  const [customerId, setCustomerId] = useState("");
  const [kind, setKind] = useState("invoice");
  const [date, setDate] = useState(today());
  const [accountId, setAccountId] = useState("");
  const [net, setNet] = useState("");
  const [vat, setVat] = useState("A");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function issue(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const made = await api<{ number: string }>("/kitchen/books/sales", {
        method: "POST",
        body: { customerId, kind, date, lines: [{ accountId, netCents: cents(net) ?? -1, vatCode: vat }] },
      });
      setMessage(t("bookSales.issued", { number: made.number }));
      setNet("");
      onChanged();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <RecordGate record={customers}>
      {(c) => (
        <RecordGate record={accounts}>
          {(a) => (
            <form onSubmit={(e) => void issue(e)}>
              <h2>{t("bookSales.newInvoice")}</h2>
              {message ? <Notice tone="info">{message}</Notice> : null}
              {error ? <Notice tone="error">{error}</Notice> : null}
              <SelectField
                label={t("bookSales.kind")}
                value={kind}
                onChange={setKind}
                options={[
                  { value: "invoice", label: t("bookSales.invoice") },
                  { value: "credit", label: t("bookSales.creditNote") },
                ]}
              />
              <SelectField
                label={t("bookSales.customer")}
                value={customerId}
                onChange={setCustomerId}
                options={[
                  { value: "", label: t("bookSales.chooseCustomer") },
                  ...c!.customers.filter((x) => !x.archived).map((x) => ({ value: x.id, label: x.name })),
                ]}
              />
              <TextField label={t("bookSales.invoiceDate")} type="date" value={date} onChange={setDate} required />
              <SelectField
                label={t("bookSales.incomeAccount")}
                value={accountId}
                onChange={setAccountId}
                options={[
                  { value: "", label: t("bookSales.chooseAccount") },
                  ...a!.accounts
                    .filter((x) => !x.archived && x.kind === "income")
                    .map((x) => ({ value: x.id, label: `${x.code} ${x.name}` })),
                ]}
              />
              <TextField label={t("bookSales.netAmount")} value={net} onChange={setNet} required />
              <SelectField
                label={t("bookSales.vatCode")}
                value={vat}
                onChange={setVat}
                options={rates.map((r) => ({ value: r.code, label: `${r.code} (${r.percent}%)` }))}
              />
              <Actions>
                <Button type="submit">{t("bookSales.issue")}</Button>
              </Actions>
            </form>
          )}
        </RecordGate>
      )}
    </RecordGate>
  );
}

function CustomerList({ canWrite, onChanged }: { canWrite: boolean; onChanged: () => void }) {
  const record = useRecord<{ customers: Customer[] }>(() => api("/kitchen/books/customers"), "book-customers");
  const [name, setName] = useState("");
  const [vat, setVat] = useState("");
  const [address, setAddress] = useState("");
  const [email, setEmail] = useState("");
  const [days, setDays] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api("/kitchen/books/customers", {
        method: "POST",
        body: { name, vatNumber: vat, address, email, ...(days.trim() ? { paymentDays: Number(days) } : {}) },
      });
      setMessage(t("bookSales.customerAdded", { name: name.trim() }));
      setName("");
      setVat("");
      setAddress("");
      setEmail("");
      setDays("");
      onChanged();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <>
      <h2>{t("bookSales.customers")}</h2>
      {message ? <Notice tone="info">{message}</Notice> : null}
      <RecordGate record={record}>
        {(r) => (
          <>
            {r!.customers.length === 0 ? <EmptyState>{t("bookSales.noCustomers")}</EmptyState> : null}
            {r!.customers.map((x) => (
              <Line key={x.id} label={x.name} sub={x.vatNumber ?? ""} value={x.paymentDays == null ? "" : String(x.paymentDays)} />
            ))}
          </>
        )}
      </RecordGate>
      {canWrite ? (
        <form onSubmit={(e) => void add(e)}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <TextField label={t("bookSales.customerName")} value={name} onChange={setName} required />
          <TextField label={t("bookSales.customerVat")} value={vat} onChange={setVat} />
          <TextField label={t("bookSales.customerAddress")} value={address} onChange={setAddress} />
          <TextField label={t("bookSales.customerEmail")} type="email" value={email} onChange={setEmail} />
          <TextField label={t("bookSales.customerDays")} type="number" value={days} onChange={setDays} />
          <Actions>
            <Button variant="secondary" type="submit">
              {t("bookSales.addCustomer")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </>
  );
}
