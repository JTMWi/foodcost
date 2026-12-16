import { useState, type ChangeEvent, type FormEvent } from "react";
import { Actions, Button, Line, Notice, TextField, textsOf } from "@foodcost/ui";
import en from "../locales/en/bookWages.json";

const t = textsOf("admin", en);
const euros = (cents: number) => (cents / 100).toFixed(2);

interface Done {
  entryId: string;
  date: string;
  lines: { code: string; name: string; debitCents: number; creditCents: number }[];
  skipped: { row: number; reason: string }[];
}

/** Takes over the social secretariat's wage journal as a draft entry (ADR 0035, phase 6). Foodcost works out no wages. */
export function Wages() {
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);

  async function read(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setDone(null);
    if (!file) return setError(t("bookWages.pickFile"));
    setBusy(true);
    try {
      const res = await fetch(`/api/kitchen/books/wages/import${date ? `?date=${encodeURIComponent(date)}` : ""}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: await file.arrayBuffer(),
      });
      const body = (await res.json().catch(() => ({}))) as Partial<Done> & { error?: string };
      if (!res.ok) return setError(body.error ?? t("bookWages.failed"));
      setDone(body as Done);
      setFile(null);
      setFileKey((n) => n + 1);
    } catch {
      setError(t("bookWages.failed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void read(e)}>
      <h2>{t("bookWages.title")}</h2>
      <p className="fc-line__sub">{t("bookWages.hint")}</p>
      {error ? <Notice tone="error">{error}</Notice> : null}
      <div className="fc-field">
        <label htmlFor={`wage-file-${fileKey}`}>{t("bookWages.file")}</label>
        <input
          key={fileKey}
          id={`wage-file-${fileKey}`}
          type="file"
          accept=".csv,.txt,text/csv,text/plain"
          onChange={(e: ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <TextField label={t("bookWages.date")} type="date" value={date} onChange={setDate} />
      <p className="fc-line__sub">{t("bookWages.dateHint")}</p>
      <Actions>
        <Button type="submit" disabled={busy}>
          {busy ? t("bookWages.reading") : t("bookWages.read")}
        </Button>
      </Actions>
      {done ? (
        <>
          <Notice tone="info">{t("bookWages.saved", { date: done.date })}</Notice>
          {done.lines.map((l) => (
            <Line
              key={l.code}
              label={`${l.code} ${l.name}`}
              sub={l.debitCents ? t("bookWages.debit") : t("bookWages.credit")}
              value={euros(l.debitCents || l.creditCents)}
            />
          ))}
          {done.skipped.map((s) => (
            <p key={s.row} className="fc-line__sub">
              {t("bookWages.skippedRow", { row: s.row, reason: s.reason })}
            </p>
          ))}
        </>
      ) : null}
    </form>
  );
}
