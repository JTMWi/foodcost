import { useState, type FormEvent } from "react";
import { EmptyState, Actions, Button, Line, Notice, RecordGate, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/bookVat.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("bookVat.failed"));
const euros = (cents: number) => (cents / 100).toFixed(2);
const today = () => new Date().toISOString().slice(0, 10);

/** What each grid is, written out so the texts check can see every one. */
const gridWords = (): Record<string, string> => ({
  "00": t("bookVat.grid00"),
  "01": t("bookVat.grid01"),
  "02": t("bookVat.grid02"),
  "03": t("bookVat.grid03"),
  "49": t("bookVat.grid49"),
  "54": t("bookVat.grid54"),
  "59": t("bookVat.grid59"),
  "63": t("bookVat.grid63"),
  "64": t("bookVat.grid64"),
  "71": t("bookVat.grid71"),
  "72": t("bookVat.grid72"),
  "81": t("bookVat.grid81"),
  "82": t("bookVat.grid82"),
  "83": t("bookVat.grid83"),
  "85": t("bookVat.grid85"),
});

interface Return {
  period: { kind: "month" | "quarter"; number: number; from: string; to: string };
  grids: Record<string, number>;
  outsideCents: number;
  withoutCode: number;
  check: { expected54Cents: number; differenceCents: number };
  filed: { id: string; filedOn: string; dueCents: number } | null;
  doubts: string[];
}
interface Filed {
  id: string;
  from: string;
  to: string;
  filedOn: string;
  dueCents: number;
}

/** The VAT return of a month or a quarter, worked out from the books (ADR 0035, phase 5). Foodcost never files: the file is uploaded by hand. */
export function Vat({ canWrite }: { canWrite: boolean }) {
  const now = new Date();
  const [version, setVersion] = useState(0);
  const [year, setYear] = useState(String(now.getFullYear()));
  const [kind, setKind] = useState<"quarter" | "month">("quarter");
  const [number, setNumber] = useState("1");
  const [filedOn, setFiledOn] = useState(today());
  const [declarant, setDeclarant] = useState({ vatNumber: "", name: "", street: "", postCode: "", city: "", email: "", phone: "" });
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const query = `year=${encodeURIComponent(year)}&${kind}=${encodeURIComponent(number)}`;
  const ret = useRecord<Return>(() => api(`/kitchen/books/vat?${query}`), `vat-${query}-${version}`);
  const past = useRecord<{ returns: Filed[] }>(() => api("/kitchen/books/vat/returns"), `vat-filed-${version}`);
  const set = (key: keyof typeof declarant) => (v: string) => setDeclarant({ ...declarant, [key]: v });

  async function download(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/kitchen/books/vat/file", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ year: Number(year), [kind]: Number(number), ...declarant }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        return setError(body.error ?? t("bookVat.failed"));
      }
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = `vat-${year}-${kind === "month" ? "m" : "q"}${number}.xml`;
      a.click();
      URL.revokeObjectURL(url);
      setMessage(t("bookVat.fileMade"));
    } catch (err) {
      setError(said(err));
    }
  }
  async function markFiled(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      await api("/kitchen/books/vat/filed", { method: "POST", body: { year: Number(year), [kind]: Number(number), filedOn } });
      setMessage(t("bookVat.filedMessage"));
      setVersion((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }

  return (
    <>
      <p className="fc-line__sub">{t("bookVat.hint")}</p>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <TextField label={t("bookVat.year")} type="number" value={year} onChange={setYear} />
      <SelectField
        label={t("bookVat.kind")}
        value={kind}
        onChange={(v) => {
          setKind(v as "month" | "quarter");
          setNumber("1");
        }}
        options={[
          { value: "quarter", label: t("bookVat.quarter") },
          { value: "month", label: t("bookVat.month") },
        ]}
      />
      <TextField label={t("bookVat.number")} type="number" value={number} onChange={setNumber} />
      <RecordGate record={ret}>
        {(r) => (
          <>
            <h2>{t("bookVat.title", { from: r!.period.from, to: r!.period.to })}</h2>
            {Object.keys(r!.grids).map((g) => (
              <Line key={g} label={t("bookVat.grid", { grid: g })} sub={gridWords()[g] ?? ""} value={euros(r!.grids[g]!)} />
            ))}
            {r!.check.differenceCents !== 0 ? (
              <Notice tone="error">{t("bookVat.checkOff", { diff: euros(r!.check.differenceCents) })}</Notice>
            ) : null}
            {r!.outsideCents !== 0 ? <Notice tone="info">{t("bookVat.outside", { amount: euros(r!.outsideCents) })}</Notice> : null}
            {r!.withoutCode !== 0 ? <Notice tone="info">{t("bookVat.withoutCode", { count: r!.withoutCode })}</Notice> : null}
            {r!.doubts.map((d) => (
              <p key={d} className="fc-line__sub">
                {d}
              </p>
            ))}
            {r!.filed ? (
              <Notice tone="info">{t("bookVat.alreadyFiled", { day: r!.filed.filedOn, amount: euros(r!.filed.dueCents) })}</Notice>
            ) : null}
            {canWrite ? (
              <>
                <form onSubmit={(e) => void download(e)}>
                  <h2>{t("bookVat.fileTitle")}</h2>
                  <p className="fc-line__sub">{t("bookVat.fileHint")}</p>
                  <TextField label={t("bookVat.vatNumber")} value={declarant.vatNumber} onChange={set("vatNumber")} />
                  <TextField label={t("bookVat.name")} value={declarant.name} onChange={set("name")} />
                  <TextField label={t("bookVat.street")} value={declarant.street} onChange={set("street")} />
                  <TextField label={t("bookVat.postCode")} value={declarant.postCode} onChange={set("postCode")} />
                  <TextField label={t("bookVat.city")} value={declarant.city} onChange={set("city")} />
                  <TextField label={t("bookVat.email")} type="email" value={declarant.email} onChange={set("email")} />
                  <TextField label={t("bookVat.phone")} value={declarant.phone} onChange={set("phone")} />
                  <Actions>
                    <Button type="submit" variant="secondary">
                      {t("bookVat.download")}
                    </Button>
                  </Actions>
                </form>
                {!r!.filed ? (
                  <form onSubmit={(e) => void markFiled(e)}>
                    <h2>{t("bookVat.markTitle")}</h2>
                    <p className="fc-line__sub">{t("bookVat.markHint")}</p>
                    <TextField label={t("bookVat.filedOn")} type="date" value={filedOn} onChange={setFiledOn} />
                    <Actions>
                      <Button type="submit">{t("bookVat.markFiled")}</Button>
                    </Actions>
                  </form>
                ) : null}
              </>
            ) : null}
          </>
        )}
      </RecordGate>
      <RecordGate record={past}>
        {(p) => (
          <>
            <h2>{t("bookVat.pastTitle")}</h2>
            {p!.returns.length === 0 ? <EmptyState>{t("bookVat.pastNone")}</EmptyState> : null}
            {p!.returns.map((f) => (
              <Line
                key={f.id}
                label={t("bookVat.pastLabel", { from: f.from, to: f.to })}
                sub={t("bookVat.pastSub", { day: f.filedOn })}
                value={euros(f.dueCents)}
              />
            ))}
          </>
        )}
      </RecordGate>
    </>
  );
}
