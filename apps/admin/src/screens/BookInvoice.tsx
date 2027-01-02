import { useState, type FormEvent } from "react";
import { Actions, Button, Notice, RecordGate, TextField, textsOf, useRecord, DataTable } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/bookInvoice.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("bookInvoice.failed"));
const euros = (cents: number) => (cents / 100).toFixed(2);

interface Seller {
  name: string;
  address: string;
  vatNumber: string;
  iban: string;
  email: string;
  phone: string;
  footer: string;
}
interface Doc {
  kind: "invoice" | "credit";
  number: string;
  date: string;
  dueDate: string;
  seller: Seller;
  sellerComplete: boolean;
  customer: { name: string; vatNumber: string | null; address: string | null };
  lines: { description: string; netCents: number; vatCode: string; vatPercent: number; vatCents: number }[];
  vat: { code: string; percent: number; netCents: number; vatCents: number }[];
  netCents: number;
  vatCents: number;
  totalCents: number;
  receivedCents: number;
  openCents: number;
  note: string | null;
}

/** The invoice as a page to print (or save as a PDF from the print window). The seller's details are typed here once. */
export function InvoiceView({ saleId, onClose }: { saleId: string; onClose: () => void }) {
  const [version, setVersion] = useState(0);
  const doc = useRecord<Doc>(() => api(`/kitchen/books/sales/${saleId}/invoice`), `book-invoice-${saleId}-${version}`);
  const [editing, setEditing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The Peppol file: asked for as a download; a refusal says what the invoice lacks. */
  const peppol = async () => {
    setProblem(null);
    try {
      const res = await fetch(`/api/kitchen/books/sales/${saleId}/peppol`, { credentials: "same-origin" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setProblem(body?.error || t("bookInvoice.failed"));
        return;
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "invoice.xml";
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setProblem(t("bookInvoice.failed"));
    }
  };
  return (
    <>
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      <Actions>
        <Button variant="secondary" onClick={onClose}>
          {t("bookInvoice.back")}
        </Button>
        <Button variant="secondary" onClick={() => void peppol()}>
          {t("bookInvoice.peppol")}
        </Button>
        <Button onClick={() => window.print()}>{t("bookInvoice.print")}</Button>
      </Actions>
      <RecordGate record={doc}>
        {(d) => (
          <>
            {!d!.sellerComplete || editing ? (
              <SellerForm
                seller={d!.seller}
                incomplete={!d!.sellerComplete}
                onSaved={() => {
                  setEditing(false);
                  setVersion((n) => n + 1);
                }}
              />
            ) : (
              <Actions>
                <Button variant="secondary" onClick={() => setEditing(true)}>
                  {t("bookInvoice.edit")}
                </Button>
              </Actions>
            )}
            <Paper d={d!} />
          </>
        )}
      </RecordGate>
    </>
  );
}

function Paper({ d }: { d: Doc }) {
  const credit = d.kind === "credit";
  return (
    <article className="bo-invoice" aria-label={t(credit ? "bookInvoice.credit" : "bookInvoice.invoice", { number: d.number })}>
      <header className="bo-invoice__head">
        <div>
          <strong>{d.seller.name}</strong>
          <div className="bo-invoice__lines">{d.seller.address}</div>
          {d.seller.vatNumber ? <div>{t("bookInvoice.vatNumber", { number: d.seller.vatNumber })}</div> : null}
          {d.seller.email ? <div>{d.seller.email}</div> : null}
          {d.seller.phone ? <div>{d.seller.phone}</div> : null}
        </div>
        <div>
          <h2>{t(credit ? "bookInvoice.credit" : "bookInvoice.invoice", { number: d.number })}</h2>
          <div>{t("bookInvoice.date", { date: d.date })}</div>
          {credit ? null : <div>{t("bookInvoice.due", { date: d.dueDate })}</div>}
        </div>
      </header>
      <section>
        <h3>{t("bookInvoice.billTo")}</h3>
        <strong>{d.customer.name}</strong>
        {d.customer.address ? <div className="bo-invoice__lines">{d.customer.address}</div> : null}
        {d.customer.vatNumber ? <div>{t("bookInvoice.vatNumber", { number: d.customer.vatNumber })}</div> : null}
      </section>
      <DataTable className="bo-invoice__table">
        <thead>
          <tr>
            <th scope="col">{t("bookInvoice.description")}</th>
            <th scope="col">{t("bookInvoice.net")}</th>
            <th scope="col">{t("bookInvoice.rate")}</th>
          </tr>
        </thead>
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i}>
              <td>{l.description}</td>
              <td>{euros(l.netCents)}</td>
              <td>{l.vatPercent}%</td>
            </tr>
          ))}
        </tbody>
      </DataTable>
      <DataTable className="bo-invoice__table">
        <tbody>
          {d.vat.map((v) => (
            <tr key={v.code}>
              <td>{t("bookInvoice.vatLine", { percent: v.percent, net: euros(v.netCents) })}</td>
              <td>{euros(v.vatCents)}</td>
            </tr>
          ))}
          <tr>
            <td>{t("bookInvoice.totalNet")}</td>
            <td>{euros(d.netCents)}</td>
          </tr>
          <tr>
            <td>{t("bookInvoice.totalVat")}</td>
            <td>{euros(d.vatCents)}</td>
          </tr>
          <tr>
            <th scope="row">{t("bookInvoice.total")}</th>
            <th>{euros(d.totalCents)}</th>
          </tr>
          {d.receivedCents > 0 ? (
            <>
              <tr>
                <td>{t("bookInvoice.alreadyPaid")}</td>
                <td>{euros(d.receivedCents)}</td>
              </tr>
              <tr>
                <td>{t("bookInvoice.stillToPay")}</td>
                <td>{euros(d.openCents)}</td>
              </tr>
            </>
          ) : null}
        </tbody>
      </DataTable>
      {d.note ? <p>{d.note}</p> : null}
      {credit ? <p>{t("bookInvoice.creditNote", { name: d.customer.name })}</p> : null}
      {!credit && d.seller.iban ? <p>{t("bookInvoice.payTo", { iban: d.seller.iban, number: d.number })}</p> : null}
      {d.seller.footer ? <p>{d.seller.footer}</p> : null}
    </article>
  );
}

function SellerForm({ seller, incomplete, onSaved }: { seller: Seller; incomplete: boolean; onSaved: () => void }) {
  const [v, setV] = useState<Seller>(seller);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = (k: keyof Seller) => (text: string) => setV((p) => ({ ...p, [k]: text }));
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/kitchen/books/seller", { method: "PUT", body: v });
      setDone(true);
      onSaved();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form onSubmit={save} className="bo-invoice__seller">
      <h2>{t("bookInvoice.missingTitle")}</h2>
      <p>{t("bookInvoice.missingHint")}</p>
      {incomplete ? <Notice tone="info">{t("bookInvoice.incomplete")}</Notice> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {done ? <Notice tone="info">{t("bookInvoice.saved")}</Notice> : null}
      <TextField label={t("bookInvoice.name")} value={v.name} onChange={set("name")} required />
      <TextField label={t("bookInvoice.address")} value={v.address} onChange={set("address")} />
      <TextField label={t("bookInvoice.vat")} value={v.vatNumber} onChange={set("vatNumber")} />
      <TextField label={t("bookInvoice.iban")} value={v.iban} onChange={set("iban")} />
      <TextField label={t("bookInvoice.email")} value={v.email} onChange={set("email")} />
      <TextField label={t("bookInvoice.phone")} value={v.phone} onChange={set("phone")} />
      <TextField label={t("bookInvoice.footer")} value={v.footer} onChange={set("footer")} />
      <Actions>
        <Button type="submit" variant="secondary">
          {t("bookInvoice.save")}
        </Button>
      </Actions>
    </form>
  );
}
