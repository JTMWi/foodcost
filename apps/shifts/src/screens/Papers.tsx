import { useCallback, useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, ButtonLink, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError, problemOf, type Person } from "../api.ts";
import { today } from "../days.ts";
import { Check, day as plainDay, TwoTap } from "../form.tsx";
import en from "../locales/en/papers.json";

const t = textsOf("shifts", en);

const KINDS = ["student_contract", "enrolment", "flexi_framework", "flexi_ok", "contract", "other"] as const;
type Kind = (typeof KINDS)[number];
interface Doc {
  id: string;
  kind: Kind;
  from: string;
  to: string | null;
  note: string | null;
  file: { id: string; name: string; size: number } | null;
}
interface Year {
  year: number;
  hoursElsewhere: number;
  ordinary: boolean;
}
interface Loaded {
  documents: Doc[];
  studentYears: Year[];
  hasNationalNumber: boolean;
  hasBankAccount: boolean;
  hasAddress: boolean;
  canSeal: boolean;
}
const kindNames = (): Record<Kind, string> => ({
  student_contract: t("papers.kind.student_contract"),
  enrolment: t("papers.kind.enrolment"),
  flexi_framework: t("papers.kind.flexi_framework"),
  flexi_ok: t("papers.kind.flexi_ok"),
  contract: t("papers.kind.contract"),
  other: t("papers.kind.other"),
});

/** A person's papers, for owners and admins: documents with their dates and files, student hours, the national number. */
export function Papers({ personId, go }: { personId: string; go: (path: string) => void }) {
  const base = `/kitchen/people/${personId}`;
  const [name, setName] = useState("");
  const [data, setData] = useState<Loaded | null>(null);
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<Kind>("contract");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [quarter, setQuarter] = useState("");
  const [note, setNote] = useState("");
  const [year, setYear] = useState(() => today().slice(0, 4));
  const [elsewhere, setElsewhere] = useState("");
  const [ordinary, setOrdinary] = useState(false);
  const [number, setNumber] = useState("");
  const [shown, setShown] = useState<string | null>(null);
  const [iban, setIban] = useState("");
  const [address, setAddress] = useState({ street: "", postalCode: "", city: "", country: "" });
  const [opened, setOpened] = useState<{ iban: string | null; address: typeof address | null } | null>(null);

  const load = useCallback(async () => setData(await api<Loaded>(`${base}/documents`)), [base]);
  useEffect(() => {
    Promise.all([api<Person>(base), load()]).then(
      ([p]) => setName(p.name),
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [base, load]);
  // The year's own numbers, when that year has been saved before.
  useEffect(() => {
    const kept = data?.studentYears.find((y) => String(y.year) === year);
    setElsewhere(kept ? String(kept.hoursElsewhere) : "");
    setOrdinary(kept?.ordinary ?? false);
  }, [data, year]);

  async function act(send: () => Promise<unknown>, done: string | null) {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    try {
      await send();
      await load();
      setSaid(done);
      return true;
    } catch (e) {
      setProblem(problemOf(e));
      return false;
    } finally {
      setBusy(false);
    }
  }
  /** The file goes as it is, not as JSON: its size up front, its name in a header. */
  async function upload(doc: Doc, file: File) {
    const res = await fetch(`/api${base}/documents/${doc.id}/file`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "x-file-name": encodeURIComponent(file.name), "content-type": "application/octet-stream" },
      body: file,
    });
    if (!res.ok) {
      const answer = (await res.json().catch(() => ({}))) as { error?: string };
      throw new ApiError(res.status, answer.error ?? t("papers.uploadHint"), "file");
    }
  }
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  const labelOf = (d: Doc) =>
    `${kindNames()[d.kind]}, ${d.to ? t("papers.fromTo", { from: plainDay(d.from), to: plainDay(d.to) }) : t("papers.fromOn", { from: plainDay(d.from) })}`;
  const number_ = (text: string) => (text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : text);

  return (
    <>
      <ScreenHeader kicker={name || t("papers.people")} title={t("papers.title")} />
      <Body>
        {problem &&
        ![
          "kind",
          "from",
          "to",
          "quarter",
          "note",
          "year",
          "hoursElsewhere",
          "nationalNumber",
          "iban",
          "street",
          "postalCode",
          "city",
          "country",
        ].includes(problem.field ?? "") ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        {!data ? (
          problem ? null : (
            <p>{t("papers.loading")}</p>
          )
        ) : (
          <>
            <p className="fc-lead">{t("papers.lead", { name })}</p>
            {data.canSeal ? null : <Notice>{t("papers.noKey")}</Notice>}
            {data.documents.length === 0 ? <EmptyState>{t("papers.none")}</EmptyState> : null}
            {data.documents.map((d) => {
              const label = labelOf(d);
              return (
                <section key={d.id} className="sh-finding">
                  <p>
                    <strong>{label}</strong>
                  </p>
                  {d.note ? <p className="fc-muted">{d.note}</p> : null}
                  {d.file ? (
                    <Actions>
                      <ButtonLink href={`/api${base}/documents/${d.id}/file`} download>
                        {t("papers.download", { name: d.file.name })}
                      </ButtonLink>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => void act(() => api(`${base}/documents/${d.id}/file`, { method: "DELETE" }), null)}
                      >
                        {t("papers.removeFile", { label })}
                      </Button>
                    </Actions>
                  ) : data.canSeal ? (
                    <label className="sh-upload">
                      {t("papers.upload", { label })}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.odt,.jpg,.jpeg,.png"
                        disabled={busy}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) void act(() => upload(d, file), t("papers.uploaded"));
                          e.target.value = "";
                        }}
                      />
                      <span className="fc-muted">{t("papers.uploadHint")}</span>
                    </label>
                  ) : null}
                  <Actions>
                    <TwoTap
                      again={t("papers.yesRemove")}
                      onConfirm={() => void act(() => api(`${base}/documents/${d.id}`, { method: "DELETE" }), null)}
                    >
                      {t("papers.remove", { label })}
                    </TwoTap>
                  </Actions>
                </section>
              );
            })}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const body = kind === "flexi_ok" ? { kind, quarter, note } : { kind, from, to: to || null, note };
                void act(() => api(`${base}/documents`, { method: "POST", body }), t("papers.added")).then((ok) => {
                  if (!ok) return;
                  setFrom("");
                  setTo("");
                  setQuarter("");
                  setNote("");
                });
              }}
            >
              <h2 className="fc-h2">{t("papers.add")}</h2>
              <SelectField
                label={t("papers.kind")}
                value={kind}
                onChange={setKind}
                options={KINDS.map((k) => ({ value: k, label: kindNames()[k] }))}
                error={at("kind")}
              />
              {kind === "flexi_ok" ? (
                <TextField
                  label={t("papers.quarter")}
                  hint={t("papers.quarterHint")}
                  value={quarter}
                  onChange={setQuarter}
                  error={at("quarter") ?? at("to") ?? at("from")}
                />
              ) : (
                <>
                  <TextField label={t("papers.firstDay")} type="date" value={from} onChange={setFrom} error={at("from")} />
                  <TextField
                    label={kind === "student_contract" ? t("papers.lastDay") : t("papers.lastDayOptional")}
                    type="date"
                    value={to}
                    onChange={setTo}
                    error={at("to")}
                  />
                </>
              )}
              <TextField label={t("papers.note")} value={note} onChange={setNote} error={at("note")} />
              <Actions>
                <Button type="submit" disabled={busy}>
                  {t("papers.addThis")}
                </Button>
              </Actions>
            </form>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void act(
                  () =>
                    api(`${base}/student-year`, {
                      method: "PUT",
                      body: { year: number_(year), hoursElsewhere: number_(elsewhere || "0"), ordinary },
                    }),
                  t("papers.savedYear"),
                );
              }}
            >
              <h2 className="fc-h2">{t("papers.studentYear")}</h2>
              <p className="fc-muted">{t("papers.studentYearLead")}</p>
              {data.studentYears.length > 0 ? (
                <ul>
                  {data.studentYears.map((y) => (
                    <li key={y.year}>
                      {t(y.ordinary ? "papers.yearLineOrdinary" : "papers.yearLine", { year: y.year, hours: y.hoursElsewhere })}
                    </li>
                  ))}
                </ul>
              ) : null}
              <TextField label={t("papers.year")} value={year} onChange={setYear} inputMode="numeric" error={at("year")} />
              <TextField
                label={t("papers.hoursElsewhere")}
                value={elsewhere}
                onChange={setElsewhere}
                inputMode="numeric"
                error={at("hoursElsewhere")}
              />
              <Check label={t("papers.ordinary")} hint={t("papers.ordinaryHint")} checked={ordinary} onChange={setOrdinary} />
              <Actions>
                <Button type="submit" variant="secondary" disabled={busy}>
                  {t("papers.saveYear")}
                </Button>
              </Actions>
            </form>

            {data.canSeal ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(
                    () => api(`${base}/national-number`, { method: "PUT", body: { nationalNumber: number } }),
                    t("papers.savedNumber"),
                  ).then((ok) => {
                    if (!ok) return;
                    setNumber("");
                    setShown(null);
                  });
                }}
              >
                <h2 className="fc-h2">{t("papers.nationalNumber")}</h2>
                <p className="fc-muted">{t("papers.nationalNumberLead")}</p>
                <p>{data.hasNationalNumber ? t("papers.onFile") : t("papers.notOnFile")}</p>
                {shown ? <p>{t("papers.itIs", { number: shown })}</p> : null}
                <TextField
                  label={t("papers.nationalNumberField")}
                  hint={t("papers.nationalNumberHint")}
                  value={number}
                  onChange={setNumber}
                  inputMode="numeric"
                  error={at("nationalNumber")}
                />
                <Actions>
                  <Button type="submit" variant="secondary" disabled={busy}>
                    {t("papers.saveNumber")}
                  </Button>
                  {data.hasNationalNumber && !shown ? (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void api<{ nationalNumber: string | null }>(`${base}/national-number`).then(
                          (r) => setShown(r.nationalNumber),
                          (e: unknown) => setProblem(problemOf(e)),
                        )
                      }
                    >
                      {t("papers.show")}
                    </Button>
                  ) : null}
                </Actions>
              </form>
            ) : null}

            {data.canSeal ? (
              <>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(() => api(`${base}/bank-account`, { method: "PUT", body: { iban } }), t("papers.savedBank")).then((ok) => {
                      if (!ok) return;
                      setIban("");
                      setOpened(null);
                    });
                  }}
                >
                  <h2 className="fc-h2">{t("papers.bankAccount")}</h2>
                  <p className="fc-muted">{t("papers.privateLead")}</p>
                  <p>{data.hasBankAccount ? t("papers.bankOnFile") : t("papers.bankNotOnFile")}</p>
                  {opened?.iban ? <p>{t("papers.ibanIs", { iban: opened.iban })}</p> : null}
                  <TextField label={t("papers.ibanField")} hint={t("papers.ibanHint")} value={iban} onChange={setIban} error={at("iban")} />
                  <Actions>
                    <Button type="submit" variant="secondary" disabled={busy}>
                      {t("papers.saveBank")}
                    </Button>
                  </Actions>
                </form>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act(() => api(`${base}/address`, { method: "PUT", body: address }), t("papers.savedAddress")).then((ok) => {
                      if (!ok) return;
                      setAddress({ street: "", postalCode: "", city: "", country: "" });
                      setOpened(null);
                    });
                  }}
                >
                  <h2 className="fc-h2">{t("papers.homeAddress")}</h2>
                  <p>{data.hasAddress ? t("papers.addressOnFile") : t("papers.addressNotOnFile")}</p>
                  {opened?.address ? (
                    <p>
                      {t("papers.addressIs", {
                        street: opened.address.street,
                        postalCode: opened.address.postalCode,
                        city: opened.address.city,
                        country: opened.address.country,
                      })}
                    </p>
                  ) : null}
                  <TextField
                    label={t("papers.street")}
                    value={address.street}
                    onChange={(v) => setAddress({ ...address, street: v })}
                    error={at("street")}
                  />
                  <div className="fc-row">
                    <TextField
                      label={t("papers.postalCode")}
                      value={address.postalCode}
                      onChange={(v) => setAddress({ ...address, postalCode: v })}
                      error={at("postalCode")}
                    />
                    <TextField
                      label={t("papers.city")}
                      value={address.city}
                      onChange={(v) => setAddress({ ...address, city: v })}
                      error={at("city")}
                    />
                  </div>
                  <TextField
                    label={t("papers.country")}
                    hint={t("papers.countryHint")}
                    value={address.country}
                    onChange={(v) => setAddress({ ...address, country: v })}
                    error={at("country")}
                  />
                  <Actions>
                    <Button type="submit" variant="secondary" disabled={busy}>
                      {t("papers.saveAddress")}
                    </Button>
                    {(data.hasBankAccount || data.hasAddress) && !opened ? (
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() =>
                          void api<{ iban: string | null; address: typeof address | null }>(`${base}/private-details`).then(
                            setOpened,
                            (e: unknown) => setProblem(problemOf(e)),
                          )
                        }
                      >
                        {t("papers.showPrivate")}
                      </Button>
                    ) : null}
                  </Actions>
                </form>
              </>
            ) : null}
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go(name ? `people/${personId}` : "people")}>
            {name ? t("papers.back", { name }) : t("papers.backToPeople")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
