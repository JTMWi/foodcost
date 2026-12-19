import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, RecordGate, ScreenHeader, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/books.json";
import { Bank, Cash } from "./BookBank.tsx";
import { Figures } from "./BookFigures.tsx";
import { Vat } from "./BookVat.tsx";
import { Wages } from "./BookWages.tsx";
import { YearEndTab } from "./BookYearEnd.tsx";
import { PaymentFile, SupplierDetails } from "./BookPayments.tsx";
import { Sales, Takings } from "./BookSales.tsx";

const t = textsOf("admin", en);

interface Year {
  id: string;
  start: string;
  end: string;
  closed: boolean;
}
interface Journal {
  id: string;
  code: string;
  name: string;
}
interface Account {
  id: string;
  code: string;
  name: string;
  kind: string;
  archived: boolean;
}
interface Entry {
  id: string;
  ref: string;
  status: "draft" | "posted";
  date: string;
  description: string;
  totalCents: number;
  reversesId: string | null;
  reversedById: string | null;
}
interface Overview {
  set: boolean;
  vatRates: { code: string; percent: number }[];
  years: Year[];
  journals: Journal[];
  may: { write: boolean; close: boolean };
}
interface TrialRow {
  accountId: string;
  code: string;
  name: string;
  debitCents: number;
  creditCents: number;
}

const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("books.failed"));
const KINDS = ["asset", "liability", "equity", "income", "expense"] as const;
const kindWord = (k: string) =>
  ({
    asset: t("books.kind_asset"),
    liability: t("books.kind_liability"),
    equity: t("books.kind_equity"),
    income: t("books.kind_income"),
    expense: t("books.kind_expense"),
  })[k] ?? k;
/** Cents as euros with two decimals, for display. */
const euros = (cents: number) => (cents / 100).toFixed(2);
/** What a person typed ("12.50", "12,5") as whole cents, or null when it is not an amount. */
const cents = (text: string): number | null => {
  const v = text.trim().replace(",", ".");
  if (!v) return 0;
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
};

/** The books (ADR 0035): entries, accounts and the trial balance of a financial year. Shown only while accounting is switched on. */
export function BooksScreen({ role, go, tillOn = false }: { role: string; go: (path: string) => void; tillOn?: boolean }) {
  const [reload, setReload] = useState(0);
  const overview = useRecord<Overview>(() => api<Overview>("/kitchen/books"), `books-${reload}`);
  return (
    <>
      <ScreenHeader kicker={t("books.backOffice")} title={t("books.title")} />
      <Body>
        <p className="fc-line__sub">{t("books.intro")}</p>
        <RecordGate record={overview}>
          {(o) =>
            o!.set ? (
              <OpenBooks overview={o!} tillOn={tillOn} onReload={() => setReload((n) => n + 1)} />
            ) : may(role, "books", "close") ? (
              <SetUp onDone={() => setReload((n) => n + 1)} />
            ) : (
              <p>{t("books.setupOnlyOwner")}</p>
            )
          }
        </RecordGate>
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("books.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

function SetUp({ onDone }: { onDone: () => void }) {
  const year = new Date().getFullYear();
  const [start, setStart] = useState(`${year}-01-01`);
  const [end, setEnd] = useState(`${year}-12-31`);
  const [error, setError] = useState<string | null>(null);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/kitchen/books/setup", { method: "POST", body: { start, end } });
      onDone();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form onSubmit={(e) => void submit(e)}>
      <h2>{t("books.setupTitle")}</h2>
      <p className="fc-line__sub">{t("books.setupHint")}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <TextField label={t("books.yearStart")} type="date" value={start} onChange={setStart} required />
      <TextField label={t("books.yearEnd")} type="date" value={end} onChange={setEnd} required />
      <Actions>
        <Button type="submit">{t("books.setupGo")}</Button>
      </Actions>
    </form>
  );
}

type Tab =
  | "entries"
  | "new"
  | "takings"
  | "sales"
  | "bills"
  | "suppliers"
  | "bank"
  | "cash"
  | "vat"
  | "figures"
  | "wages"
  | "yearEnd"
  | "accounts"
  | "trial";

function OpenBooks({ overview, tillOn, onReload }: { overview: Overview; tillOn: boolean; onReload: () => void }) {
  const years = overview.years;
  const [yearId, setYearId] = useState(years[years.length - 1]?.id ?? "");
  const [tab, setTab] = useState<Tab>("entries");
  const [version, setVersion] = useState(0);
  const year = years.find((y) => y.id === yearId);
  const changed = () => setVersion((n) => n + 1);
  const tabs: [Tab, string][] = [
    ["entries", t("books.tabEntries")],
    ...(overview.may.write && !year?.closed ? ([["new", t("books.tabNew")]] as [Tab, string][]) : []),
    ["takings", t("books.tabTakings")],
    ["sales", t("books.tabSales")],
    ["bills", t("books.tabBills")],
    ["suppliers", t("books.tabSuppliers")],
    ["bank", t("books.tabBank")],
    ["cash", t("books.tabCash")],
    ["vat", t("books.tabVat")],
    ...(overview.may.write ? ([["wages", t("books.tabWages")]] as [Tab, string][]) : []),
    ["figures", t("books.tabFigures")],
    ["yearEnd", t("books.tabYearEnd")],
    ["accounts", t("books.tabAccounts")],
    ["trial", t("books.tabTrial")],
  ];
  return (
    <>
      <SelectField
        label={t("books.year")}
        value={yearId}
        onChange={setYearId}
        options={years.map((y) => ({
          value: y.id,
          label: t(y.closed ? "books.yearClosed" : "books.yearOpen", { start: y.start, end: y.end }),
        }))}
      />
      <div className="fc-chips" role="group" aria-label={t("books.title")}>
        {tabs.map(([id, label]) => (
          <button key={id} type="button" className="fc-chip" aria-pressed={tab === id} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {overview.may.write ? null : <p className="fc-line__sub">{t("books.readOnly")}</p>}
      {tab === "entries" ? (
        <Entries key={`${yearId}-${version}`} yearId={yearId} canWrite={overview.may.write} onChanged={changed} />
      ) : null}
      {tab === "new" ? (
        <NewEntry
          yearId={yearId}
          journals={overview.journals}
          onSaved={() => {
            changed();
            setTab("entries");
          }}
        />
      ) : null}
      {tab === "takings" ? <Takings rates={overview.vatRates} tillOn={tillOn} canWrite={overview.may.write} /> : null}
      {tab === "sales" ? <Sales rates={overview.vatRates} canWrite={overview.may.write && !year?.closed} /> : null}
      {tab === "bills" ? (
        <Bills key={version} canWrite={overview.may.write && !year?.closed} rates={overview.vatRates} onChanged={changed} />
      ) : null}
      {tab === "suppliers" ? <SupplierDetails canWrite={overview.may.write} /> : null}
      {tab === "bank" ? <Bank canWrite={overview.may.write} /> : null}
      {tab === "cash" ? <Cash canWrite={overview.may.write} tillOn={tillOn} /> : null}
      {tab === "figures" && yearId ? <Figures key={`${yearId}-${version}`} yearId={yearId} tillOn={tillOn} /> : null}
      {tab === "yearEnd" && yearId ? <YearEndTab key={yearId} yearId={yearId} canClose={overview.may.close} onClosed={onReload} /> : null}
      {tab === "wages" ? <Wages /> : null}
      {tab === "vat" ? <Vat canWrite={overview.may.write} /> : null}
      {tab === "accounts" ? <Accounts key={version} canWrite={overview.may.write} onChanged={changed} /> : null}
      {tab === "trial" ? <Trial key={`${yearId}-${version}`} yearId={yearId} /> : null}
    </>
  );
}

function Entries({ yearId, canWrite, onChanged }: { yearId: string; canWrite: boolean; onChanged: () => void }) {
  const record = useRecord<{ entries: Entry[]; more: boolean }>(
    () => api(`/kitchen/books/entries?yearId=${encodeURIComponent(yearId)}`),
    `books-entries-${yearId}`,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  async function act(send: () => Promise<string>) {
    setFailed(null);
    setMessage(null);
    try {
      setMessage(await send());
      onChanged();
    } catch (e) {
      setFailed(said(e));
    }
  }
  return (
    <RecordGate record={record}>
      {(r) => (
        <>
          {message ? <Notice tone="info">{message}</Notice> : null}
          {failed ? (
            <Notice tone="error" toast>
              {failed}
            </Notice>
          ) : null}
          {r!.entries.length === 0 ? <p>{t("books.noEntries")}</p> : null}
          {r!.entries.map((e) => (
            <div key={e.id} className="bo-screen">
              <Line
                label={`${e.ref} · ${e.date}`}
                sub={[
                  e.description,
                  e.status === "draft" ? t("books.draft") : t("books.posted"),
                  e.reversedById ? t("books.reversedBy") : "",
                  e.reversesId ? t("books.reversal") : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value={euros(e.totalCents)}
              />
              {canWrite && e.status === "draft" ? (
                <Actions>
                  <Button
                    onClick={() =>
                      void act(async () => {
                        const done = await api<{ ref: string }>(`/kitchen/books/entries/${e.id}/post`, { method: "POST" });
                        return t("books.posted_ok", { ref: done.ref });
                      })
                    }
                  >
                    {t("books.postEntry", { ref: e.ref })}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void act(async () => {
                        await api(`/kitchen/books/entries/${e.id}`, { method: "DELETE" });
                        return t("books.draftDeleted");
                      })
                    }
                  >
                    {t("books.deleteDraft", { ref: e.ref })}
                  </Button>
                </Actions>
              ) : null}
              {canWrite && e.status === "posted" && !e.reversedById && !e.reversesId ? (
                <Actions>
                  <Button
                    variant="secondary"
                    onClick={() =>
                      void act(async () => {
                        const done = await api<{ ref: string }>(`/kitchen/books/entries/${e.id}/reverse`, { method: "POST", body: {} });
                        return t("books.reversed_ok", { ref: done.ref });
                      })
                    }
                  >
                    {t("books.reverseEntry", { ref: e.ref })}
                  </Button>
                </Actions>
              ) : null}
            </div>
          ))}
          {r!.more ? <p className="fc-line__sub">{t("books.more")}</p> : null}
        </>
      )}
    </RecordGate>
  );
}

interface FormLine {
  accountId: string;
  debit: string;
  credit: string;
}
const blank = (): FormLine => ({ accountId: "", debit: "", credit: "" });

function NewEntry({ yearId, journals, onSaved }: { yearId: string; journals: Journal[]; onSaved: () => void }) {
  const accounts = useRecord<{ accounts: Account[] }>(() => api("/kitchen/books/accounts"), "books-accounts-pick");
  const [journalId, setJournalId] = useState(journals[0]?.id ?? "");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<FormLine[]>([blank(), blank()]);
  const [error, setError] = useState<string | null>(null);
  const set = (i: number, patch: Partial<FormLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((n, l) => n + (cents(l.debit) ?? 0) - (cents(l.credit) ?? 0), 0);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const filled = lines.filter((l) => l.accountId || l.debit.trim() || l.credit.trim());
      await api("/kitchen/books/entries", {
        method: "POST",
        body: {
          journalId,
          date,
          description,
          lines: filled.map((l) => ({ accountId: l.accountId, debitCents: cents(l.debit) ?? -1, creditCents: cents(l.credit) ?? -1 })),
        },
      });
      onSaved();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <RecordGate record={accounts}>
      {(a) => (
        <form key={yearId} onSubmit={(e) => void submit(e)}>
          {error ? <Notice tone="error">{error}</Notice> : null}
          <SelectField
            label={t("books.journal")}
            value={journalId}
            onChange={setJournalId}
            options={journals.map((j) => ({ value: j.id, label: `${j.code} · ${j.name}` }))}
          />
          <TextField label={t("books.date")} type="date" value={date} onChange={setDate} required />
          <TextField label={t("books.description")} value={description} onChange={setDescription} required />
          {lines.map((l, i) => (
            <div key={i}>
              <SelectField
                label={t("books.lineAccount", { n: i + 1 })}
                value={l.accountId}
                onChange={(v) => set(i, { accountId: v })}
                options={[
                  { value: "", label: t("books.noAccount") },
                  ...a!.accounts.filter((x) => !x.archived).map((x) => ({ value: x.id, label: `${x.code} ${x.name}` })),
                ]}
              />
              <TextField label={t("books.lineDebit", { n: i + 1 })} value={l.debit} onChange={(v) => set(i, { debit: v })} />
              <TextField label={t("books.lineCredit", { n: i + 1 })} value={l.credit} onChange={(v) => set(i, { credit: v })} />
            </div>
          ))}
          <p className="fc-line__sub">{total === 0 ? t("books.balanced") : t("books.difference", { amount: euros(total) })}</p>
          <Actions>
            <Button variant="secondary" onClick={() => setLines([...lines, blank()])}>
              {t("books.addLine")}
            </Button>
            <Button type="submit">{t("books.saveDraft")}</Button>
          </Actions>
        </form>
      )}
    </RecordGate>
  );
}

function Accounts({ canWrite, onChanged }: { canWrite: boolean; onChanged: () => void }) {
  const record = useRecord<{ accounts: Account[] }>(() => api("/kitchen/books/accounts"), "books-accounts");
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<string>("expense");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api("/kitchen/books/accounts", { method: "POST", body: { code, name, kind } });
      setMessage(t("books.accountAdded", { name: name.trim() }));
      setCode("");
      setName("");
      onChanged();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <RecordGate record={record}>
      {(r) => (
        <>
          {message ? <Notice tone="info">{message}</Notice> : null}
          {r!.accounts.length === 0 ? <p>{t("books.noAccounts")}</p> : null}
          {r!.accounts.map((a) => (
            <Line
              key={a.id}
              label={`${a.code} ${a.name}`}
              sub={[kindWord(a.kind), a.archived ? t("books.archived") : ""].filter(Boolean).join(" · ")}
              value=""
            />
          ))}
          {canWrite ? (
            <form onSubmit={(e) => void add(e)}>
              {error ? <Notice tone="error">{error}</Notice> : null}
              <TextField label={t("books.accountCode")} value={code} onChange={setCode} required />
              <TextField label={t("books.accountName")} value={name} onChange={setName} required />
              <SelectField
                label={t("books.accountKind")}
                value={kind}
                onChange={setKind}
                options={KINDS.map((k) => ({ value: k, label: kindWord(k) }))}
              />
              <Actions>
                <Button variant="secondary" type="submit">
                  {t("books.addAccount")}
                </Button>
              </Actions>
            </form>
          ) : null}
        </>
      )}
    </RecordGate>
  );
}

function Trial({ yearId }: { yearId: string }) {
  const record = useRecord<{ rows: TrialRow[]; debitCents: number; creditCents: number }>(
    () => api(`/kitchen/books/reports/trial?yearId=${encodeURIComponent(yearId)}`),
    `books-trial-${yearId}`,
  );
  return (
    <RecordGate record={record}>
      {(r) =>
        r!.rows.length === 0 ? (
          <p>{t("books.trialEmpty")}</p>
        ) : (
          <>
            {r!.rows.map((x) => (
              <Line
                key={x.accountId}
                label={`${x.code} ${x.name}`}
                sub={`${t("books.debit")} ${euros(x.debitCents)} · ${t("books.credit")} ${euros(x.creditCents)}`}
                value={euros(x.debitCents - x.creditCents)}
              />
            ))}
            <Line
              label={t("books.trialTotal")}
              sub={`${t("books.debit")} ${euros(r!.debitCents)} · ${t("books.credit")} ${euros(r!.creditCents)}`}
              value=""
            />
            <Actions>
              <a
                className="fc-button fc-button--secondary"
                href={`/api/kitchen/books/export?yearId=${encodeURIComponent(yearId)}&format=csv`}
              >
                {t("books.exportCsv")}
              </a>
            </Actions>
          </>
        )
      }
    </RecordGate>
  );
}

interface Bill {
  id: string;
  vendorName: string;
  number: string;
  date: string;
  dueDate: string;
  kind: "invoice" | "credit";
  totalCents: number;
  openCents: number;
}
interface Owed {
  rows: { vendorName: string; openCents: number }[];
  totals: { openCents: number };
}
const VAT_ORDER = ["A", "B", "C", "D", "X"];

/** Supplier invoices and credit notes: booked at once, paid in full from here, with what is owed per supplier above them. */
function Bills({ canWrite, rates, onChanged }: { canWrite: boolean; rates: { code: string; percent: number }[]; onChanged: () => void }) {
  const bills = useRecord<{ bills: Bill[] }>(() => api("/kitchen/books/bills"), "books-bills");
  const owed = useRecord<Owed>(() => api("/kitchen/books/payables"), "books-owed");
  const accounts = useRecord<{ accounts: Account[] }>(() => api("/kitchen/books/accounts"), "books-bill-accounts");
  const [supplier, setSupplier] = useState("");
  const [number, setNumber] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState("invoice");
  const [accountId, setAccountId] = useState("");
  const [net, setNet] = useState("");
  const [vat, setVat] = useState("A");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const codes = VAT_ORDER.filter((c) => rates.some((r) => r.code === c));
  async function book(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const made = await api<{ number: string }>("/kitchen/books/bills", {
        method: "POST",
        body: { vendorName: supplier, number, date, kind, lines: [{ accountId, netCents: cents(net) ?? -1, vatCode: vat }] },
      });
      setMessage(t("books.billBooked", { number: made.number }));
      setNumber("");
      setNet("");
      onChanged();
    } catch (err) {
      setError(said(err));
    }
  }
  async function pay(b: Bill) {
    setError(null);
    setMessage(null);
    try {
      await api(`/kitchen/books/bills/${b.id}/pay`, { method: "POST", body: { date: new Date().toISOString().slice(0, 10) } });
      setMessage(t("books.billPaid", { number: b.number }));
      onChanged();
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
      {canWrite ? <PaymentFile /> : null}
      <RecordGate record={owed}>
        {(o) => (
          <Line
            label={t("books.owedTotal")}
            sub={o!.rows.map((r) => `${r.vendorName} ${euros(r.openCents)}`).join(" · ")}
            value={euros(o!.totals.openCents)}
          />
        )}
      </RecordGate>
      <RecordGate record={bills}>
        {(r) => (
          <>
            {r!.bills.length === 0 ? <p>{t("books.noBills")}</p> : null}
            {r!.bills.map((b) => (
              <div key={b.id} className="bo-screen">
                <Line
                  label={`${b.vendorName} · ${b.number}`}
                  sub={[
                    b.kind === "credit" ? t("books.creditNote") : "",
                    t("books.dueOn", { date: b.dueDate }),
                    b.openCents === 0
                      ? t("books.paid")
                      : b.openCents < b.totalCents
                        ? t("books.stillOpen", { amount: euros(b.openCents) })
                        : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  value={euros(b.totalCents)}
                />
                {canWrite && b.openCents > 0 ? (
                  <Actions>
                    <Button variant="secondary" onClick={() => void pay(b)}>
                      {t(b.kind === "credit" ? "books.markRefunded" : "books.markPaid", { number: b.number })}
                    </Button>
                  </Actions>
                ) : null}
              </div>
            ))}
          </>
        )}
      </RecordGate>
      {canWrite ? (
        <RecordGate record={accounts}>
          {(a) => (
            <form onSubmit={(e) => void book(e)}>
              <h2>{t("books.bookBill")}</h2>
              <SelectField
                label={t("books.billKind")}
                value={kind}
                onChange={setKind}
                options={[
                  { value: "invoice", label: t("books.invoice") },
                  { value: "credit", label: t("books.creditNote") },
                ]}
              />
              <TextField label={t("books.supplier")} value={supplier} onChange={setSupplier} required />
              <TextField label={t("books.invoiceNumber")} value={number} onChange={setNumber} required />
              <TextField label={t("books.invoiceDate")} type="date" value={date} onChange={setDate} required />
              <SelectField
                label={t("books.costAccount")}
                value={accountId}
                onChange={setAccountId}
                options={[
                  { value: "", label: t("books.noAccount") },
                  ...a!.accounts
                    .filter((x) => !x.archived && x.kind === "expense")
                    .map((x) => ({ value: x.id, label: `${x.code} ${x.name}` })),
                ]}
              />
              <TextField label={t("books.netAmount")} value={net} onChange={setNet} required />
              <SelectField
                label={t("books.vatCode")}
                value={vat}
                onChange={setVat}
                options={codes.map((c) => ({ value: c, label: `${c} (${rates.find((r) => r.code === c)?.percent}%)` }))}
              />
              <Actions>
                <Button type="submit">{t("books.bookBill")}</Button>
              </Actions>
            </form>
          )}
        </RecordGate>
      ) : null}
    </>
  );
}
