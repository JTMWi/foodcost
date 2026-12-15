import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import { Actions, Button, Line, Notice, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { shortDate } from "../format.ts";
import en from "../locales/en/vendorPapers.json";

const t = textsOf("web", en);

type Kind = "delivery_note" | "contract" | "price_list" | "credit_note" | "other";
interface Paper {
  id: string;
  kind: Kind;
  filename: string;
  size: number;
  date: string | null;
  note: string | null;
  createdAt: number;
}
const KINDS = (): { value: Kind; label: string }[] => [
  { value: "delivery_note", label: t("vendorPapers.deliveryNote") },
  { value: "contract", label: t("vendorPapers.contract") },
  { value: "price_list", label: t("vendorPapers.priceList") },
  { value: "credit_note", label: t("vendorPapers.creditNote") },
  { value: "other", label: t("vendorPapers.other") },
];
const sizeText = (bytes: number) =>
  bytes < 1024 * 1024
    ? t("vendorPapers.kb", { size: Math.max(1, Math.round(bytes / 1024)) })
    : t("vendorPapers.mb", { size: (bytes / 1024 / 1024).toFixed(1) });

/**
 * The kept papers of a supplier (supplier statistics, phase 4): delivery notes, contracts, price lists and the like, kept as
 * they came. Invoices are kept by the invoice import itself. A paper stays until someone removes it, which asks for the password.
 */
export function VendorPapers({ vendorId, mayAdd }: { vendorId: string; mayAdd: boolean }) {
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<Kind>("delivery_note");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => api<Paper[]>(`/kitchen/vendors/${vendorId}/papers`).then(setPapers, (e: Error) => setError(e.message));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the list belongs to this supplier only
  }, [vendorId]);
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    setFile(e.target.files?.[0] ?? null);
    setError(null);
    setDone(null);
  };
  async function add(e: FormEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!file) return setError(t("vendorPapers.chooseAFileFirst"));
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const q = new URLSearchParams({
        kind,
        filename: file.name,
        ...(date ? { date } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      const res = await fetch(`/api/kitchen/vendors/${vendorId}/papers?${q}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      }).catch(() => null);
      if (!res) throw new Error(t("vendorPapers.cantReach"));
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error ?? (res.status === 413 ? t("vendorPapers.tooLarge") : t("vendorPapers.notKept")));
      }
      setDone(t("vendorPapers.kept", { name: file.name }));
      setFile(null);
      setNote("");
      setDate("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("vendorPapers.notKept"));
    } finally {
      setBusy(false);
    }
  }
  async function remove(p: Paper) {
    setError(null);
    setDone(null);
    try {
      await api(`/kitchen/vendor-papers/${p.id}`, { method: "DELETE" });
      setDone(t("vendorPapers.removed", { name: p.filename }));
      await load();
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : t("vendorPapers.notKept"));
    }
  }
  const kindName = (k: Kind) => KINDS().find((x) => x.value === k)?.label ?? t("vendorPapers.other");
  return (
    <section aria-label={t("vendorPapers.title")}>
      <h2 className="fc-h2">{t("vendorPapers.title")}</h2>
      <p className="fc-line__sub">{t("vendorPapers.hint")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {done ? <Notice toast>{done}</Notice> : null}
      {papers && !papers.length ? <p>{t("vendorPapers.noneYet")}</p> : null}
      {(papers ?? []).map((p) => (
        <Line
          key={p.id}
          label={
            <a href={`/api/kitchen/vendor-papers/${p.id}/file`} download>
              {p.filename}
            </a>
          }
          sub={[kindName(p.kind), p.date ? shortDate(Date.parse(`${p.date}T12:00:00Z`)) : "", p.note ?? "", sizeText(p.size)]
            .filter(Boolean)
            .join(" · ")}
          value={
            mayAdd ? (
              <Button variant="secondary" onClick={() => void remove(p)}>
                {t("vendorPapers.remove", { name: p.filename })}
              </Button>
            ) : (
              t("vendorPapers.addedOn", { date: shortDate(p.createdAt) })
            )
          }
        />
      ))}
      {mayAdd ? (
        <form onSubmit={add} noValidate aria-label={t("vendorPapers.keepAPaper")}>
          <label className="fc-button fc-button--secondary fc-file">
            {file ? t("vendorPapers.file", { name: file.name }) : t("vendorPapers.chooseAFile")}
            <input
              type="file"
              accept=".pdf,.csv,.xlsx,application/pdf,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,image/*"
              onChange={pick}
            />
          </label>
          <SelectField label={t("vendorPapers.whatItIs")} value={kind} onChange={setKind} options={KINDS()} />
          <TextField label={t("vendorPapers.dateOnIt")} type="date" value={date} onChange={setDate} />
          <TextField label={t("vendorPapers.note")} value={note} onChange={setNote} />
          <Actions>
            <Button type="submit" variant="secondary" disabled={busy}>
              {busy ? t("vendorPapers.keeping") : t("vendorPapers.keepThisPaper")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </section>
  );
}
