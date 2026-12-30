import { useState, type ChangeEvent, type FormEvent } from "react";
import { EmptyState, Actions, Button, Line, Notice, RecordGate, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/bookBank.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("bookBank.failed"));
const euros = (cents: number) => (cents / 100).toFixed(2);
const today = () => new Date().toISOString().slice(0, 10);
/** What a person typed ("12.50", "12,5") as whole cents, or null when it is not an amount. */
const cents = (text: string): number | null => {
  const v = text.trim().replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(v)) return null;
  return Math.round(Number(v) * 100);
};

interface Suggestion {
  kind: "bill" | "sale" | "account";
  id?: string;
  code?: string;
  label: string;
  reason: string;
}
interface Line_ {
  id: string;
  date: string;
  amountCents: number;
  counterparty: string | null;
  message: string | null;
  status: "open" | "booked" | "ignored";
  bookedAs: string | null;
  suggestions: Suggestion[];
}
interface Status {
  open: number;
  booked: number;
  bookBalanceCents: number;
}
interface Imported {
  format: string;
  added: number;
  alreadyHad: number;
  skipped: { row: number; reason: string }[];
}

/** Bank lines from a statement file, waiting to be booked (ADR 0035, phase 4). Foodcost suggests; a person decides. */
export function Bank({ canWrite }: { canWrite: boolean }) {
  const [version, setVersion] = useState(0);
  const [show, setShow] = useState<"open" | "booked" | "ignored">("open");
  const status = useRecord<Status>(() => api("/kitchen/books/bank/status"), `bank-status-${version}`);
  const lines = useRecord<{ lines: Line_[]; more: boolean }>(
    () => api(`/kitchen/books/bank/lines?status=${show}`),
    `bank-lines-${show}-${version}`,
  );
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Imported["skipped"]>([]);
  const [codes, setCodes] = useState<Record<string, string>>({});
  const changed = () => setVersion((n) => n + 1);

  async function read(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSkipped([]);
    if (!file) return setError(t("bookBank.pickFile"));
    setBusy(true);
    try {
      const res = await fetch(`/api/kitchen/books/bank/import?filename=${encodeURIComponent(file.name)}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: await file.arrayBuffer(),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<Imported> & { error?: string };
      if (!res.ok) return setError(body.error ?? t("bookBank.failed"));
      setMessage(t("bookBank.imported", { added: body.added ?? 0, format: (body.format ?? "").toUpperCase(), had: body.alreadyHad ?? 0 }));
      setSkipped(body.skipped ?? []);
      setFile(null);
      setFileKey((n) => n + 1);
      setShow("open");
      changed();
    } catch (err) {
      setError(said(err));
    } finally {
      setBusy(false);
    }
  }
  async function book(line: Line_, target: { kind: string; id?: string; code?: string }, what: string) {
    setError(null);
    setMessage(null);
    try {
      await api(`/kitchen/books/bank/lines/${line.id}/book`, { method: "POST", body: target });
      setMessage(t("bookBank.bookedMessage", { what }));
      changed();
    } catch (err) {
      setError(said(err));
    }
  }
  async function ignore(line: Line_, ignored: boolean) {
    setError(null);
    setMessage(null);
    try {
      await api(`/kitchen/books/bank/lines/${line.id}/ignore`, { method: "POST", body: { ignored } });
      changed();
    } catch (err) {
      setError(said(err));
    }
  }

  return (
    <>
      <RecordGate record={status}>
        {(s) => (
          <p className="fc-line__sub">
            {t("bookBank.statusLine", { open: s!.open, booked: s!.booked, balance: euros(s!.bookBalanceCents) })}
          </p>
        )}
      </RecordGate>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {canWrite ? (
        <form onSubmit={(e) => void read(e)}>
          <h2>{t("bookBank.importTitle")}</h2>
          <p className="fc-line__sub">{t("bookBank.importHint")}</p>
          <div className="fc-field">
            <label htmlFor={`bank-file-${fileKey}`}>{t("bookBank.file")}</label>
            <input
              key={fileKey}
              id={`bank-file-${fileKey}`}
              type="file"
              accept=".cod,.coda,.xml,.csv,.txt,text/csv,text/xml,application/xml,text/plain"
              onChange={(e: ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? t("bookBank.reading") : t("bookBank.read")}
            </Button>
          </Actions>
          {skipped.length > 0 ? (
            <>
              <p className="fc-line__sub">{t("bookBank.skippedTitle")}</p>
              <ul>
                {skipped.map((s, i) => (
                  <li key={i}>{t("bookBank.skippedRow", { row: s.row, reason: s.reason })}</li>
                ))}
              </ul>
            </>
          ) : null}
        </form>
      ) : null}
      <div className="fc-chips" role="group" aria-label={t("bookBank.importTitle")}>
        {(
          [
            ["open", t("bookBank.showOpen")],
            ["booked", t("bookBank.showBooked")],
            ["ignored", t("bookBank.showIgnored")],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" className="fc-chip" aria-pressed={show === id} onClick={() => setShow(id)}>
            {label}
          </button>
        ))}
      </div>
      <RecordGate record={lines}>
        {(r) => (
          <>
            {r!.lines.length === 0 ? <EmptyState>{t("bookBank.none")}</EmptyState> : null}
            {r!.lines.map((l) => (
              <div key={l.id}>
                <Line
                  label={t("bookBank.lineLabel", { date: l.date, who: l.counterparty ?? t("bookBank.noWho") })}
                  sub={l.status === "booked" ? t("bookBank.bookedAs", { what: l.bookedAs ?? "" }) : (l.message ?? "")}
                  value={euros(l.amountCents)}
                />
                {l.status === "open" && canWrite ? (
                  <Actions>
                    {l.suggestions.map((s) => (
                      <Button
                        key={`${s.kind}-${s.id ?? s.code}`}
                        variant="secondary"
                        aria-description={t("bookBank.suggestionReason", { reason: s.reason })}
                        onClick={() =>
                          void book(l, { kind: s.kind, ...(s.id ? { id: s.id } : {}), ...(s.code ? { code: s.code } : {}) }, s.label)
                        }
                      >
                        {t("bookBank.suggestion", { label: s.label })}
                      </Button>
                    ))}
                    <TextField
                      label={t("bookBank.accountCode")}
                      value={codes[l.id] ?? ""}
                      onChange={(v) => setCodes({ ...codes, [l.id]: v })}
                    />
                    <Button
                      variant="secondary"
                      onClick={() => {
                        const code = (codes[l.id] ?? "").trim();
                        if (!code) return setError(t("bookBank.chooseAccount"));
                        void book(l, { kind: "account", code }, `account ${code}`);
                      }}
                    >
                      {t("bookBank.bookOnAccount")}
                    </Button>
                    <Button variant="secondary" onClick={() => void ignore(l, true)}>
                      {t("bookBank.ignore")}
                    </Button>
                  </Actions>
                ) : null}
                {l.status === "ignored" && canWrite ? (
                  <Actions>
                    <Button variant="secondary" onClick={() => void ignore(l, false)}>
                      {t("bookBank.putBack")}
                    </Button>
                  </Actions>
                ) : null}
              </div>
            ))}
            {r!.more ? <p className="fc-line__sub">{t("bookBank.more")}</p> : null}
          </>
        )}
      </RecordGate>
    </>
  );
}

interface CashBook {
  openingCents: number;
  closingCents: number;
  rows: { entryId: string; date: string; description: string; inCents: number; outCents: number; balanceCents: number }[];
}
interface Count {
  id: string;
  date: string;
  countedCents: number;
  expectedCents: number;
  differenceCents: number;
}

/** The cash account with a running balance, plain cash moves, and a count that books the difference. */
export function Cash({ canWrite, tillOn = false }: { canWrite: boolean; tillOn?: boolean }) {
  const [version, setVersion] = useState(0);
  const [from, setFrom] = useState(`${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(today());
  const book = useRecord<CashBook>(() => api(`/kitchen/books/cash?from=${from}&to=${to}`), `cash-${from}-${to}-${version}`);
  const counts = useRecord<{ counts: Count[] }>(() => api("/kitchen/books/cash/counts"), `cash-counts-${version}`);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changed = () => setVersion((n) => n + 1);

  return (
    <>
      <h2>{t("bookBank.cashTitle")}</h2>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <TextField label={t("bookBank.cashFrom")} type="date" value={from} onChange={setFrom} />
      <TextField label={t("bookBank.cashTo")} type="date" value={to} onChange={setTo} />
      <RecordGate record={book}>
        {(b) => (
          <>
            <Line label={t("bookBank.cashOpening")} sub="" value={euros(b!.openingCents)} />
            {b!.rows.length === 0 ? <EmptyState>{t("bookBank.cashEmpty")}</EmptyState> : null}
            {b!.rows.map((r) => (
              <Line
                key={`${r.entryId}-${r.inCents}-${r.outCents}`}
                label={`${r.date} · ${r.description}`}
                sub={t("bookBank.cashRowSub", { in: euros(r.inCents), out: euros(r.outCents) })}
                value={euros(r.balanceCents)}
              />
            ))}
            <Line label={t("bookBank.cashClosing")} sub="" value={euros(b!.closingCents)} />
          </>
        )}
      </RecordGate>
      {canWrite ? (
        <>
          <MoveForm
            onDone={() => {
              setError(null);
              setMessage(t("bookBank.cashMoveDone"));
              changed();
            }}
            onError={(m) => {
              setMessage(null);
              setError(m);
            }}
          />
          <CountForm
            onDone={(c) => {
              setError(null);
              setMessage(
                t("bookBank.cashCountDone", {
                  counted: euros(c.countedCents),
                  expected: euros(c.expectedCents),
                  diff: euros(c.differenceCents),
                }),
              );
              changed();
            }}
            onError={(m) => {
              setMessage(null);
              setError(m);
            }}
          />
        </>
      ) : null}
      {tillOn ? (
        <TillCounts
          canWrite={canWrite}
          version={version}
          onDone={() => {
            setError(null);
            setMessage(t("bookBank.tillBooked"));
            changed();
          }}
          onError={(m) => {
            setMessage(null);
            setError(m);
          }}
        />
      ) : null}
      <RecordGate record={counts}>
        {(c) =>
          c!.counts.length > 0 ? (
            <>
              <h2>{t("bookBank.cashCountsTitle")}</h2>
              {c!.counts.map((x) => (
                <Line
                  key={x.id}
                  label={t("bookBank.cashCountLine", { date: x.date, counted: euros(x.countedCents), expected: euros(x.expectedCents) })}
                  sub=""
                  value={t("bookBank.cashCountDiff", { diff: euros(x.differenceCents) })}
                />
              ))}
            </>
          ) : null
        }
      </RecordGate>
    </>
  );
}

interface TillCount {
  countId: string;
  date: string;
  terminalId: string;
  expectedCents: number;
  countedCents: number;
  differenceCents: number;
  note: string | null;
  settled: boolean;
}

/** What the tills counted in their drawers at close; a difference is booked from here, one tap each. */
function TillCounts({
  canWrite,
  version,
  onDone,
  onError,
}: {
  canWrite: boolean;
  version: number;
  onDone: () => void;
  onError: (message: string) => void;
}) {
  const list = useRecord<{ counts: TillCount[] }>(() => api("/kitchen/books/cash/till-counts"), `till-counts-${version}`);
  async function book(id: string) {
    try {
      await api(`/kitchen/books/cash/till-counts/${encodeURIComponent(id)}/book`, { method: "POST", body: {} });
      onDone();
    } catch (err) {
      onError(said(err));
    }
  }
  return (
    <RecordGate record={list}>
      {(l) =>
        l!.counts.length > 0 ? (
          <>
            <h2>{t("bookBank.tillTitle")}</h2>
            <p className="fc-line__sub">{t("bookBank.tillHint")}</p>
            {l!.counts.map((x) => (
              <div key={x.countId}>
                <Line
                  label={t("bookBank.tillLine", { date: x.date, terminal: x.terminalId })}
                  sub={t("bookBank.tillSub", { counted: euros(x.countedCents), expected: euros(x.expectedCents), note: x.note ?? "" })}
                  value={x.differenceCents === 0 ? t("bookBank.tillRight") : t("bookBank.tillDiff", { diff: euros(x.differenceCents) })}
                />
                {canWrite && !x.settled ? (
                  <Actions>
                    <Button variant="secondary" onClick={() => void book(x.countId)}>
                      {t("bookBank.tillBook", { diff: euros(Math.abs(x.differenceCents)) })}
                    </Button>
                  </Actions>
                ) : x.differenceCents !== 0 ? (
                  <p className="fc-line__sub">{t("bookBank.tillIsBooked")}</p>
                ) : null}
              </div>
            ))}
          </>
        ) : null
      }
    </RecordGate>
  );
}

function MoveForm({ onDone, onError }: { onDone: () => void; onError: (message: string) => void }) {
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState("out");
  const [counter, setCounter] = useState("bank");
  const [code, setCode] = useState("");
  const [what, setWhat] = useState("");
  async function save(e: FormEvent) {
    e.preventDefault();
    const amountCents = cents(amount);
    if (!amountCents) return onError(t("bookBank.cashBadAmount"));
    if (counter === "code" && !code.trim()) return onError(t("bookBank.cashBadCode"));
    try {
      await api("/kitchen/books/cash/moves", {
        method: "POST",
        body: { date, amountCents, direction, counter: counter === "bank" ? "bank" : code.trim(), description: what },
      });
      setAmount("");
      setWhat("");
      onDone();
    } catch (err) {
      onError(said(err));
    }
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      <h2>{t("bookBank.cashMoveTitle")}</h2>
      <p className="fc-line__sub">{t("bookBank.cashMoveHint")}</p>
      <TextField label={t("bookBank.cashMoveDate")} type="date" value={date} onChange={setDate} required />
      <TextField label={t("bookBank.cashMoveAmount")} value={amount} onChange={setAmount} required />
      <SelectField
        label={t("bookBank.cashMoveDirection")}
        value={direction}
        onChange={setDirection}
        options={[
          { value: "in", label: t("bookBank.cashDirectionIn") },
          { value: "out", label: t("bookBank.cashDirectionOut") },
        ]}
      />
      <SelectField
        label={t("bookBank.cashMoveCounter")}
        value={counter}
        onChange={setCounter}
        options={[
          { value: "bank", label: t("bookBank.cashCounterBank") },
          { value: "code", label: t("bookBank.cashCounterCode") },
        ]}
      />
      {counter === "code" ? <TextField label={t("bookBank.cashMoveCode")} value={code} onChange={setCode} /> : null}
      <TextField label={t("bookBank.cashMoveWhat")} value={what} onChange={setWhat} required />
      <Actions>
        <Button type="submit" variant="secondary">
          {t("bookBank.cashMoveSave")}
        </Button>
      </Actions>
    </form>
  );
}

function CountForm({ onDone, onError }: { onDone: (c: Count) => void; onError: (message: string) => void }) {
  const [date, setDate] = useState(today());
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  async function save(e: FormEvent) {
    e.preventDefault();
    const countedCents = cents(counted);
    if (countedCents == null) return onError(t("bookBank.cashBadAmount"));
    try {
      const made = await api<Count>("/kitchen/books/cash/counts", { method: "POST", body: { date, countedCents, note } });
      setCounted("");
      setNote("");
      onDone(made);
    } catch (err) {
      onError(said(err));
    }
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      <h2>{t("bookBank.cashCountTitle")}</h2>
      <p className="fc-line__sub">{t("bookBank.cashCountHint")}</p>
      <TextField label={t("bookBank.cashCountDate")} type="date" value={date} onChange={setDate} required />
      <TextField label={t("bookBank.cashCountAmount")} value={counted} onChange={setCounted} required />
      <TextField label={t("bookBank.cashCountNote")} value={note} onChange={setNote} />
      <Actions>
        <Button type="submit" variant="secondary">
          {t("bookBank.cashCountSave")}
        </Button>
      </Actions>
    </form>
  );
}
