import { useState, type ChangeEvent, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  copyText,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/requests.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("requests.failed"));
const UNITS = ["kg", "g", "l", "ml", "each"] as const;
const statusWord = (s: string) =>
  ({
    draft: t("requests.status_draft"),
    sent: t("requests.status_sent"),
    closed: t("requests.status_closed"),
    cancelled: t("requests.status_cancelled"),
  })[s] ?? s;
const supplierWord = (s: string) =>
  ({
    not_sent: t("requests.sup_not_sent"),
    sent: t("requests.sup_sent"),
    answered: t("requests.sup_answered"),
    declined: t("requests.sup_declined"),
    no_answer: t("requests.sup_no_answer"),
  })[s] ?? s;

interface Item {
  id: string;
  number: string;
  status: string;
  title: string;
  replyBy: string | null;
  lineCount: number;
  supplierCount: number;
  answeredCount: number;
}
interface Site {
  id: string;
  name: string;
}
interface Ingredient {
  id: string;
  name: string;
  vendorId?: string | null;
  pack?: { unit: string | null };
}
interface Vendor {
  id: string;
  name: string;
}
interface Full {
  id: string;
  number: string;
  status: string;
  siteId: string;
  title: string;
  neededBy: string | null;
  replyBy: string | null;
  note: string | null;
  ordersMadeAt?: number | null;
  pricesUsedAt?: number | null;
  lines: { id: string; ingredientId: string | null; name: string; qty: number; unit: string; packNote: string | null }[];
  suppliers: { vendorId: string; name: string; status: string; note: string | null; email: string | null }[];
}
interface Page {
  number: string;
  title: string;
  from: { name: string; address: string | null };
  to: { name: string };
  neededBy: string | null;
  replyBy: string | null;
  note: string | null;
  lines: { name: string; qty: number; unit: string; packNote: string | null; note: string | null }[];
  text: string;
  subject: string;
  email: string | null;
}
interface Draft {
  ingredientId: string;
  name: string;
  qty: string;
  unit: string;
  packNote: string;
}

/** Price requests to suppliers (ADR 0039, phase R1): the list, and one request to make, print, copy or mail, and follow. */
export function RequestsScreen({ role = "owner" }: { role?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const list = useRecord<Item[]>(() => api<Item[]>("/kitchen/price-requests"), `requests-${stamp}`);
  const canWrite = may(role, "request", "write");
  return (
    <>
      <ScreenHeader
        kicker={t("requests.backOffice")}
        title={t("requests.title")}
        actionMenu={
          open === null ? (
            canWrite ? (
              <Button onClick={() => setOpen("new")}>{t("requests.new")}</Button>
            ) : null
          ) : (
            <Button variant="secondary" onClick={() => setOpen(null)}>
              {t("requests.back")}
            </Button>
          )
        }
      />
      <Body>
        {open === null ? (
          <>
            <p className="fc-line__sub">{t("requests.intro")}</p>
            <RecordGate record={list}>
              {(rows) => (
                <>
                  {rows!.length === 0 ? <p>{t("requests.empty")}</p> : null}
                  {rows!.map((r) => (
                    <button key={r.id} type="button" className="fc-chip" onClick={() => setOpen(r.id)}>
                      <Line
                        label={t("requests.listLine", { number: r.number, title: r.title })}
                        sub={t("requests.listSub", { status: statusWord(r.status), answered: r.answeredCount, suppliers: r.supplierCount })}
                        value={r.replyBy ?? ""}
                      />
                    </button>
                  ))}
                </>
              )}
            </RecordGate>
          </>
        ) : (
          <Editor
            key={open}
            id={open === "new" ? null : open}
            canWrite={canWrite}
            canOrder={may(role, "stock", "setup")}
            canPrice={may(role, "price", "write")}
            onChanged={() => setStamp((n) => n + 1)}
            onOpen={setOpen}
            onClose={() => {
              setOpen(null);
              setStamp((n) => n + 1);
            }}
          />
        )}
      </Body>
    </>
  );
}

function Editor({
  id,
  canWrite,
  canOrder,
  canPrice,
  onChanged,
  onOpen,
  onClose,
}: {
  id: string | null;
  canWrite: boolean;
  canOrder: boolean;
  canPrice: boolean;
  onChanged: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const [version, setVersion] = useState(0);
  const request = useRecord<Full | null>(
    () => (id ? api<Full>(`/kitchen/price-requests/${id}`) : Promise.resolve(null)),
    `request-${id}-${version}`,
  );
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "request-sites");
  const ingredients = useRecord<Ingredient[]>(() => api<Ingredient[]>("/kitchen/ingredients"), "request-ingredients");
  const vendors = useRecord<Vendor[]>(() => api<Vendor[]>("/kitchen/vendors"), "request-vendors");
  return (
    <RecordGate record={request}>
      {(r) => (
        <RecordGate record={sites}>
          {(ss) => (
            <RecordGate record={ingredients}>
              {(is) => (
                <RecordGate record={vendors}>
                  {(vs) => (
                    <Form
                      r={r}
                      sites={ss!}
                      ingredients={is!}
                      vendors={vs!}
                      canWrite={canWrite}
                      canOrder={canOrder}
                      canPrice={canPrice}
                      onSaved={(newId) => {
                        onChanged();
                        if (newId !== id) onOpen(newId);
                        else setVersion((n) => n + 1);
                      }}
                      onAfter={() => {
                        onChanged();
                        setVersion((n) => n + 1);
                      }}
                      onClose={onClose}
                      onCopied={onOpen}
                    />
                  )}
                </RecordGate>
              )}
            </RecordGate>
          )}
        </RecordGate>
      )}
    </RecordGate>
  );
}

function Form({
  r,
  sites,
  ingredients,
  vendors,
  canWrite,
  canOrder,
  canPrice,
  onSaved,
  onAfter,
  onClose,
  onCopied,
}: {
  r: Full | null;
  sites: Site[];
  ingredients: Ingredient[];
  vendors: Vendor[];
  canWrite: boolean;
  canOrder: boolean;
  canPrice: boolean;
  onSaved: (id: string) => void;
  onAfter: () => void;
  onClose: () => void;
  onCopied: (id: string) => void;
}) {
  const [siteId, setSiteId] = useState(r?.siteId ?? sites[0]?.id ?? "");
  const [title, setTitle] = useState(r?.title ?? "");
  const [neededBy, setNeededBy] = useState(r?.neededBy ?? "");
  const [replyBy, setReplyBy] = useState(r?.replyBy ?? "");
  const [note, setNote] = useState(r?.note ?? "");
  const [lines, setLines] = useState<Draft[]>(
    r?.lines.map((l) => ({
      ingredientId: l.ingredientId ?? "",
      name: l.name,
      qty: String(l.qty),
      unit: l.unit,
      packNote: l.packNote ?? "",
    })) ?? [],
  );
  const [ticked, setTicked] = useState<string[]>(r?.suppliers.map((s) => s.vendorId) ?? []);
  const [pageOf, setPageOf] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const draft = r === null || r.status === "draft";
  const live = r === null || r.status === "draft" || r.status === "sent";
  const set = (i: number, patch: Partial<Draft>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  /** Choosing an ingredient takes its name, its usual unit and its supplier (ticked, never un-ticked). */
  function pick(i: number, ingredientId: string) {
    const ing = ingredients.find((x) => x.id === ingredientId);
    const unit = ing?.pack?.unit && (UNITS as readonly string[]).includes(ing.pack.unit) ? ing.pack.unit : undefined;
    set(i, { ingredientId, name: ing?.name ?? "", ...(unit ? { unit } : {}) });
    if (ing?.vendorId) setTicked((v) => (v.includes(ing.vendorId!) ? v : [...v, ing.vendorId!]));
  }
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const body = {
        siteId,
        title,
        neededBy: neededBy || null,
        replyBy: replyBy || null,
        note,
        lines: lines.map((l) => ({
          ingredientId: l.ingredientId || null,
          name: l.name,
          qty: Number(l.qty.replace(",", ".")),
          unit: l.unit,
          packNote: l.packNote,
        })),
        vendorIds: ticked,
      };
      const res = r
        ? await api<{ id: string }>(`/kitchen/price-requests/${r.id}`, { method: "PUT", body })
        : await api<{ id: string }>("/kitchen/price-requests", { method: "POST", body });
      setMessage(t("requests.saved"));
      onSaved(res.id);
    } catch (err) {
      setError(said(err));
    }
  }
  async function act(path: string, body?: unknown, method = "POST") {
    setError(null);
    setMessage(null);
    try {
      return await api<unknown>(`/kitchen/price-requests/${r!.id}/${path}`, { method, ...(body ? { body } : {}) });
    } catch (err) {
      setError(said(err));
      return undefined;
    }
  }
  return (
    <>
      <form onSubmit={(e) => void save(e)}>
        {message ? <Notice tone="info">{message}</Notice> : null}
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <h2>{r ? `${r.number} · ${statusWord(r.status)}` : t("requests.editTitle")}</h2>
        <SelectField
          label={t("requests.site")}
          value={siteId}
          onChange={setSiteId}
          disabled={!draft}
          options={sites.map((s) => ({ value: s.id, label: s.name }))}
        />
        <TextField label={t("requests.requestTitle")} hint={t("requests.requestTitleHint")} value={title} onChange={setTitle} required />
        <TextField label={t("requests.neededBy")} type="date" value={neededBy} onChange={setNeededBy} />
        <TextField label={t("requests.replyBy")} type="date" value={replyBy} onChange={setReplyBy} />
        <TextField label={t("requests.note")} value={note} onChange={setNote} />
        <h3>{t("requests.lines")}</h3>
        {draft ? null : lines.map((l, i) => <Line key={i} label={l.name} sub={l.packNote} value={`${l.qty} ${l.unit}`} />)}
        {(draft ? lines : []).map((l, i) => (
          <div key={i}>
            <SelectField
              label={t("requests.lineIngredient")}
              value={l.ingredientId}
              onChange={(v) => pick(i, v)}
              disabled={!draft}
              options={[{ value: "", label: t("requests.lineOther") }, ...ingredients.map((x) => ({ value: x.id, label: x.name }))]}
            />
            {l.ingredientId === "" ? (
              <TextField label={t("requests.lineName")} value={l.name} onChange={(v) => set(i, { name: v })} />
            ) : null}
            <TextField label={t("requests.lineQty")} value={l.qty} onChange={(v) => set(i, { qty: v })} inputMode="decimal" />
            <SelectField
              label={t("requests.lineUnit")}
              value={l.unit}
              onChange={(v) => set(i, { unit: v })}
              disabled={!draft}
              options={UNITS.map((u) => ({ value: u, label: u }))}
            />
            <TextField label={t("requests.linePack")} value={l.packNote} onChange={(v) => set(i, { packNote: v })} />
            {draft ? (
              <Button variant="secondary" onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}>
                {t("requests.removeLine", { n: i + 1 })}
              </Button>
            ) : null}
          </div>
        ))}
        {draft ? (
          <Actions>
            <Button
              variant="secondary"
              onClick={() => setLines((ls) => [...ls, { ingredientId: "", name: "", qty: "1", unit: "kg", packNote: "" }])}
            >
              {t("requests.addLine")}
            </Button>
          </Actions>
        ) : null}
        <h3>{t("requests.suppliers")}</h3>
        {vendors.map((v) => (
          <label key={v.id} className="fc-line__sub" style={{ display: "block" }}>
            <input
              type="checkbox"
              checked={ticked.includes(v.id)}
              disabled={!draft}
              onChange={(e: ChangeEvent<HTMLInputElement>) =>
                setTicked((cur) => (e.target.checked ? [...cur, v.id] : cur.filter((x) => x !== v.id)))
              }
            />{" "}
            {v.name}
          </label>
        ))}
        {canWrite && live ? (
          <Actions>
            <Button type="submit">{t("requests.save")}</Button>
          </Actions>
        ) : null}
      </form>
      {r && r.status !== "draft" && r.suppliers.length > 0 ? (
        <Compare r={r} canWrite={canWrite} canOrder={canOrder} canPrice={canPrice} />
      ) : null}
      {r && r.suppliers.length > 0 ? (
        <Suppliers
          r={r}
          canWrite={canWrite}
          pageOf={pageOf}
          setPageOf={setPageOf}
          setMessage={setMessage}
          onAfter={onAfter}
          setError={setError}
          act={act}
        />
      ) : null}
      {r && canWrite ? (
        <Actions>
          {r.status === "sent" ? (
            <Button variant="secondary" onClick={() => void act("close").then((x) => x && onAfter())}>
              {t("requests.close")}
            </Button>
          ) : null}
          {live ? (
            <Button variant="secondary" onClick={() => void act("cancel").then((x) => x && onAfter())}>
              {t("requests.cancel")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => void act("copy").then((x) => x && onCopied((x as { id: string }).id))}>
            {t("requests.copy")}
          </Button>
          {r.status === "draft" ? (
            <Button variant="secondary" onClick={() => void act("", undefined, "DELETE").then((x) => x && onClose())}>
              {t("requests.delete")}
            </Button>
          ) : null}
        </Actions>
      ) : null}
    </>
  );
}

function Suppliers({
  r,
  canWrite,
  pageOf,
  setPageOf,
  setMessage,
  setError,
  onAfter,
  act,
}: {
  r: Full;
  canWrite: boolean;
  pageOf: string | null;
  setPageOf: (v: string | null) => void;
  setMessage: (v: string | null) => void;
  setError: (v: string | null) => void;
  onAfter: () => void;
  act: (path: string, body?: unknown, method?: string) => Promise<unknown>;
}) {
  const [language, setLanguage] = useState("nl");
  const [answerOf, setAnswerOf] = useState<string | null>(null);
  const page = useRecord<Page | null>(
    () => (pageOf ? api<Page>(`/kitchen/price-requests/${r.id}/page/${pageOf}?language=${language}`) : Promise.resolve(null)),
    `request-page-${r.id}-${pageOf}-${language}`,
  );
  const sent = async (vendorId: string, how: string) => {
    const done = await act("send", { vendorIds: [vendorId], how });
    if (done) {
      setMessage(t("requests.markedSent"));
      onAfter();
    }
  };
  return (
    <>
      <h3>{t("requests.suppliersSent")}</h3>
      {r.suppliers.map((s) => (
        <div key={s.vendorId}>
          <Line label={s.name} sub={supplierWord(s.status)} value="" />
          <Actions>
            <Button variant="secondary" onClick={() => setPageOf(pageOf === s.vendorId ? null : s.vendorId)}>
              {t("requests.showPage", { name: s.name })}
            </Button>
          </Actions>
          {canWrite && r.status === "sent" ? (
            <Actions>
              <Button variant="secondary" onClick={() => setAnswerOf(answerOf === s.vendorId ? null : s.vendorId)}>
                {t("requests.typeAnswer", { name: s.name })}
              </Button>
            </Actions>
          ) : null}
          {answerOf === s.vendorId ? (
            <AnswerForm
              key={s.vendorId}
              r={r}
              vendorId={s.vendorId}
              name={s.name}
              onSaved={() => {
                setAnswerOf(null);
                onAfter();
              }}
            />
          ) : null}
          {canWrite && r.status === "sent" ? (
            <SelectField
              label={t("requests.supplierStatus", { name: s.name })}
              value={s.status}
              onChange={(v) => void act(`suppliers/${s.vendorId}`, { status: v, note: s.note ?? "" }, "PUT").then((x) => x && onAfter())}
              options={["sent", "answered", "declined", "no_answer"].map((v) => ({ value: v, label: supplierWord(v) }))}
            />
          ) : null}
          {pageOf === s.vendorId ? (
            <RecordGate record={page}>
              {(p) =>
                p ? (
                  <>
                    <SelectField
                      label={t("requests.language")}
                      value={language}
                      onChange={setLanguage}
                      options={[
                        { value: "nl", label: "Nederlands" },
                        { value: "fr", label: "Français" },
                        { value: "en", label: "English" },
                      ]}
                    />
                    <div className="bo-request">
                      <h2>{p.number}</h2>
                      <p>{p.title}</p>
                      <p>{[p.from.name, p.from.address].filter(Boolean).join(", ")}</p>
                      <p>{p.to.name}</p>
                      {p.neededBy ? <p>{t("requests.pageNeeded", { day: p.neededBy })}</p> : null}
                      {p.replyBy ? <p>{t("requests.pageReply", { day: p.replyBy })}</p> : null}
                      <table className="bo-request__table">
                        <tbody>
                          {p.lines.map((l, i) => (
                            <tr key={i}>
                              <td>{l.name}</td>
                              <td>{`${l.qty} ${l.unit}`}</td>
                              <td>{l.packNote ?? ""}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      {p.note ? <p>{p.note}</p> : null}
                    </div>
                    {canWrite ? (
                      <Actions>
                        <Button
                          variant="secondary"
                          onClick={() => {
                            window.print();
                            void sent(s.vendorId, "print");
                          }}
                        >
                          {t("requests.print")}
                        </Button>
                        <Button
                          variant="secondary"
                          onClick={() =>
                            void copyText(p.text).then((ok) => {
                              if (ok) void sent(s.vendorId, "copied");
                              else setError(t("requests.copyFailed"));
                            })
                          }
                        >
                          {t("requests.copyText")}
                        </Button>
                        {p.email ? (
                          <a
                            className="fc-button fc-button--secondary"
                            href={`mailto:${encodeURIComponent(p.email).replace("%40", "@")}?subject=${encodeURIComponent(p.subject)}&body=${encodeURIComponent(p.text)}`}
                            onClick={() => void sent(s.vendorId, "mailto")}
                          >
                            {t("requests.mail")}
                          </a>
                        ) : (
                          <p className="fc-line__sub">{t("requests.noEmail")}</p>
                        )}
                      </Actions>
                    ) : null}
                  </>
                ) : null
              }
            </RecordGate>
          ) : null}
        </div>
      ))}
    </>
  );
}

const euros = (cents: number) => (cents / 100).toFixed(2);
const toCents = (text: string): number | null => (text.trim() === "" ? null : Math.round(Number(text.replace(",", ".")) * 100));
const numberOrNull = (text: string): number | null => (text.trim() === "" ? null : Number(text.replace(",", ".")));

interface SavedAnswers {
  terms: {
    deliveryCostCents: number | null;
    minOrderCents: number | null;
    freeDeliveryCents: number | null;
    daysToPay: number | null;
    validUntil: string | null;
  };
  lines: {
    lineId: string;
    available: boolean;
    packName: string | null;
    packQty: number | null;
    packUnit: string | null;
    packPriceCents: number | null;
    leadTimeDays: number | null;
    alternative: string | null;
  }[];
}
interface Row {
  lineId: string;
  available: boolean;
  packQty: string;
  packUnit: string;
  price: string;
  leadTime: string;
  alternative: string;
  /** Filled from a quote file and confirmed by saving. */
  read?: boolean;
}

interface ReadAnswer {
  proposals: { lineId: string; found: string; packQty: number; packUnit: string; packPriceCents: number; assumed: boolean }[];
  missing: string[];
  unused: string[];
  deliveryCostCents: number | null;
  warnings: string[];
}

/** What one supplier answered, typed in by hand: its terms, and for each line the pack and the price of one pack. */
function AnswerForm({ r, vendorId, name, onSaved }: { r: Full; vendorId: string; name: string; onSaved: () => void }) {
  const saved = useRecord<SavedAnswers>(
    () => api<SavedAnswers>(`/kitchen/price-requests/${r.id}/answers/${vendorId}`),
    `answers-${r.id}-${vendorId}`,
  );
  return (
    <RecordGate record={saved}>{(a) => <AnswerFields r={r} vendorId={vendorId} name={name} saved={a!} onSaved={onSaved} />}</RecordGate>
  );
}

function AnswerFields({
  r,
  vendorId,
  name,
  saved,
  onSaved,
}: {
  r: Full;
  vendorId: string;
  name: string;
  saved: SavedAnswers;
  onSaved: () => void;
}) {
  const [delivery, setDelivery] = useState(saved.terms.deliveryCostCents == null ? "" : euros(saved.terms.deliveryCostCents));
  const [minimum, setMinimum] = useState(saved.terms.minOrderCents == null ? "" : euros(saved.terms.minOrderCents));
  const [free, setFree] = useState(saved.terms.freeDeliveryCents == null ? "" : euros(saved.terms.freeDeliveryCents));
  const [daysToPay, setDaysToPay] = useState(saved.terms.daysToPay == null ? "" : String(saved.terms.daysToPay));
  const [validUntil, setValidUntil] = useState(saved.terms.validUntil ?? "");
  const [rows, setRows] = useState<Row[]>(
    r.lines.map((l) => {
      const a = saved.lines.find((x) => x.lineId === l.id);
      return {
        lineId: l.id,
        available: a ? a.available : true,
        packQty: a?.packQty == null ? "" : String(a.packQty),
        packUnit: a?.packUnit ?? l.unit,
        price: a?.packPriceCents == null ? "" : euros(a.packPriceCents),
        leadTime: a?.leadTimeDays == null ? "" : String(a.leadTimeDays),
        alternative: a?.alternative ?? "",
      };
    }),
  );
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string[]>([]);
  async function readFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);
    setNote([]);
    let res: Response;
    try {
      res = await fetch(`/api/kitchen/price-requests/${r.id}/read/${vendorId}?filename=${encodeURIComponent(file.name)}`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/octet-stream" },
        body: file,
      });
    } catch {
      setError(t("requests.readNoServer"));
      return;
    }
    const data = (await res.json().catch(() => ({}))) as Partial<ReadAnswer> & { error?: string };
    if (!res.ok) {
      setError(data.error ?? t("requests.readFailed"));
      return;
    }
    const found = new Map((data.proposals ?? []).map((p) => [p.lineId, p]));
    setRows((rs) =>
      rs.map((x) => {
        const p = found.get(x.lineId);
        return p
          ? { ...x, available: true, packQty: String(p.packQty), packUnit: p.packUnit, price: euros(p.packPriceCents), read: true }
          : x;
      }),
    );
    if (data.deliveryCostCents != null) setDelivery(euros(data.deliveryCostCents));
    setNote([
      t("requests.readFound", { found: found.size, total: r.lines.length }),
      ...(data.proposals ?? []).map((p) =>
        t(p.assumed ? "requests.readLineAssumed" : "requests.readLine", {
          name: r.lines.find((l) => l.id === p.lineId)?.name ?? "",
          found: p.found,
        }),
      ),
      ...(data.missing ?? []).map((n) => t("requests.readMissing", { name: n })),
      ...(data.unused ?? []).map((n) => t("requests.readUnused", { name: n })),
      ...(data.warnings ?? []),
    ]);
  }
  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((x, n) => (n === i ? { ...x, ...patch, read: false } : x)));
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api(`/kitchen/price-requests/${r.id}/answers/${vendorId}`, {
        method: "PUT",
        body: {
          terms: {
            deliveryCostCents: toCents(delivery),
            minOrderCents: toCents(minimum),
            freeDeliveryCents: toCents(free),
            daysToPay: numberOrNull(daysToPay),
            validUntil: validUntil || null,
          },
          lines: rows.map((x) =>
            x.available
              ? {
                  lineId: x.lineId,
                  available: true,
                  packQty: numberOrNull(x.packQty),
                  packUnit: numberOrNull(x.packQty) == null ? null : x.packUnit,
                  packPriceCents: toCents(x.price),
                  leadTimeDays: numberOrNull(x.leadTime),
                  alternative: x.alternative,
                  source: x.read ? "read" : "typed",
                }
              : { lineId: x.lineId, available: false },
          ),
        },
      });
      onSaved();
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <h4>{t("requests.answerTitle", { name })}</h4>
      <div className="fc-field">
        <label htmlFor={`quote-file-${vendorId}`}>{t("requests.readFile")}</label>
        <input
          id={`quote-file-${vendorId}`}
          type="file"
          accept=".pdf,.csv,.xlsx,image/jpeg,image/png,image/webp"
          onChange={(e) => void readFile(e)}
        />
      </div>
      <p className="fc-line__sub">{t("requests.readHint")}</p>
      {note.map((n, i) => (
        <p key={i} className="fc-line__sub">
          {n}
        </p>
      ))}
      <TextField label={t("requests.termDelivery")} value={delivery} onChange={setDelivery} inputMode="decimal" />
      <TextField label={t("requests.termMinimum")} value={minimum} onChange={setMinimum} inputMode="decimal" />
      <TextField label={t("requests.termFree")} value={free} onChange={setFree} inputMode="decimal" />
      <TextField label={t("requests.termDaysToPay")} value={daysToPay} onChange={setDaysToPay} inputMode="numeric" />
      <TextField label={t("requests.termValidUntil")} type="date" value={validUntil} onChange={setValidUntil} />
      {r.lines.map((l, i) => (
        <div key={rows[i]!.lineId}>
          <p className="fc-line__label">{`${l.name} · ${l.qty} ${l.unit}`}</p>
          <SelectField
            label={t("requests.answerAvailable", { name: l.name })}
            value={rows[i]!.available ? "yes" : "no"}
            onChange={(v) => set(i, { available: v === "yes" })}
            options={[
              { value: "yes", label: t("requests.availableYes") },
              { value: "no", label: t("requests.availableNo") },
            ]}
          />
          {rows[i]!.available ? (
            <>
              <TextField
                label={t("requests.answerPackQty", { name: l.name })}
                value={rows[i]!.packQty}
                onChange={(v) => set(i, { packQty: v })}
                inputMode="decimal"
              />
              <SelectField
                label={t("requests.answerPackUnit", { name: l.name })}
                value={rows[i]!.packUnit}
                onChange={(v) => set(i, { packUnit: v })}
                options={UNITS.map((u) => ({ value: u, label: u }))}
              />
              <TextField
                label={t("requests.answerPrice", { name: l.name })}
                value={rows[i]!.price}
                onChange={(v) => set(i, { price: v })}
                inputMode="decimal"
              />
              <TextField
                label={t("requests.answerLead", { name: l.name })}
                value={rows[i]!.leadTime}
                onChange={(v) => set(i, { leadTime: v })}
                inputMode="numeric"
              />
              <TextField
                label={t("requests.answerAlt", { name: l.name })}
                value={rows[i]!.alternative}
                onChange={(v) => set(i, { alternative: v })}
              />
            </>
          ) : null}
        </div>
      ))}
      <Actions>
        <Button type="submit">{t("requests.saveAnswer")}</Button>
      </Actions>
    </form>
  );
}

interface Compared {
  lines: {
    lineId: string;
    name: string;
    qty: number;
    unit: string;
    todayUnitCents: number | null;
    offers: {
      vendorId: string;
      available: boolean;
      packQty: number | null;
      packUnit: string | null;
      packPriceCents: number | null;
      unitCents: number | null;
      packs: number | null;
      lineCents: number | null;
      leadTimeDays: number | null;
      alternative: string | null;
      againstTodayPercent: number | null;
      cheapest: boolean;
    }[];
  }[];
  suppliers: {
    vendorId: string;
    name: string;
    priced: number;
    goodsCents: number;
    deliveryCents: number;
    totalCents: number;
    complete: boolean;
    belowMinimum: boolean;
    freeDelivery: boolean;
    terms: { daysToPay: number | null; validUntil: string | null };
  }[];
  bestSingle: { vendorId: string; totalCents: number } | null;
  bestMix: { picks: Record<string, string>; totalCents: number; deliveryCents: number; suppliers: string[]; unpriced: string[] } | null;
  mixSavesCents: number | null;
}

interface UsePreview {
  summary: { ingredients: number; recipes: number; menuItems: number; recipesCostUp: number; recipesCostDown: number };
  leftOut: string[];
}

/** The answers side by side: a row for each line, a column for each supplier, the totals, the cheapest single supplier and the cheapest mix. */
function Compare({ r, canWrite, canOrder, canPrice }: { r: Full; canWrite: boolean; canOrder: boolean; canPrice: boolean }) {
  const [stamp, setStamp] = useState(0);
  const cmp = useRecord<Compared>(() => api<Compared>(`/kitchen/price-requests/${r.id}/compare`), `compare-${r.id}-${stamp}`);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [ordersDone, setOrdersDone] = useState(r.ordersMadeAt != null);
  const [pricesDone, setPricesDone] = useState(r.pricesUsedAt != null);
  const [usage, setUsage] = useState<UsePreview | null>(null);
  const [setSupplier, setSetSupplier] = useState(false);
  async function makeOrders() {
    setError(null);
    setMessage(null);
    if (ordersDone && !again) {
      setAgain(true);
      setMessage(t("requests.ordersAgain"));
      return;
    }
    try {
      const done = await api<{ orders: unknown[]; leftOut: string[] }>(`/kitchen/price-requests/${r.id}/orders`, {
        method: "POST",
        body: again ? { again: true } : {},
      });
      setMessage(t("requests.ordersMade", { count: done.orders.length }));
      setAgain(false);
      setOrdersDone(true);
      setStamp((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }
  async function previewUse() {
    setError(null);
    setMessage(null);
    try {
      setUsage(await api<UsePreview>(`/kitchen/price-requests/${r.id}/use-prices`, { method: "POST", body: { dryRun: true } }));
    } catch (err) {
      setError(said(err));
    }
  }
  async function applyUse() {
    setError(null);
    try {
      const done = await api<UsePreview>(`/kitchen/price-requests/${r.id}/use-prices`, {
        method: "POST",
        body: { setSupplier, ...(pricesDone ? { again: true } : {}) },
      });
      setMessage(t("requests.pricesUsed", { count: done.summary.ingredients }));
      setUsage(null);
      setPricesDone(true);
      setStamp((n) => n + 1);
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <RecordGate record={cmp}>
      {(c) => {
        const answered = c!.suppliers.some((s) => s.priced > 0);
        if (!answered) return null;
        const nameOf = (id: string) => c!.suppliers.find((s) => s.vendorId === id)?.name ?? "";
        return (
          <>
            <h3>{t("requests.compareTitle")}</h3>
            {message ? <Notice tone="info">{message}</Notice> : null}
            {error ? (
              <Notice tone="error" toast>
                {error}
              </Notice>
            ) : null}
            <table className="bo-request__table">
              <thead>
                <tr>
                  <th>{t("requests.colLine")}</th>
                  {c!.suppliers.map((s) => (
                    <th key={s.vendorId}>{s.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {c!.lines.map((l) => (
                  <tr key={l.lineId}>
                    <td>
                      {l.name}
                      <br />
                      {t("requests.lineAmount", { qty: l.qty, unit: l.unit })}
                      {l.todayUnitCents != null ? <> · {t("requests.today", { price: euros(l.todayUnitCents), unit: l.unit })}</> : null}
                    </td>
                    {c!.suppliers.map((s) => {
                      const o = l.offers.find((x) => x.vendorId === s.vendorId);
                      if (!o) return <td key={s.vendorId}>{t("requests.noAnswerCell")}</td>;
                      if (!o.available) return <td key={s.vendorId}>{t("requests.notAvailable")}</td>;
                      return (
                        <td key={s.vendorId}>
                          {o.unitCents != null
                            ? t("requests.unitPrice", { price: euros(o.unitCents), unit: l.unit })
                            : t("requests.notComparable")}
                          {o.cheapest ? ` · ${t("requests.cheapest")}` : ""}
                          {o.againstTodayPercent != null ? (
                            <>
                              <br />
                              {t("requests.againstToday", { percent: o.againstTodayPercent })}
                            </>
                          ) : null}
                          {o.lineCents != null ? (
                            <>
                              <br />
                              {t("requests.packsLine", {
                                packs: o.packs ?? 0,
                                qty: o.packQty ?? 0,
                                unit: o.packUnit ?? "",
                                total: euros(o.lineCents),
                              })}
                            </>
                          ) : null}
                          {o.alternative ? (
                            <>
                              <br />
                              {o.alternative}
                            </>
                          ) : null}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {c!.suppliers.map((s) => (
              <Line
                key={s.vendorId}
                label={t("requests.supplierTotal", { name: s.name, priced: s.priced, lines: c!.lines.length })}
                sub={[
                  t("requests.totalParts", { goods: euros(s.goodsCents), delivery: euros(s.deliveryCents) }),
                  s.complete ? "" : t("requests.notComplete"),
                  s.belowMinimum ? t("requests.belowMinimum") : "",
                  s.freeDelivery ? t("requests.freeDeliveryReached") : "",
                  s.terms.daysToPay != null ? t("requests.daysToPay", { days: s.terms.daysToPay }) : "",
                  s.terms.validUntil ? t("requests.holdsUntil", { day: s.terms.validUntil }) : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
                value={euros(s.totalCents)}
              />
            ))}
            {c!.bestSingle ? (
              <Line label={t("requests.bestSingle", { name: nameOf(c!.bestSingle.vendorId) })} value={euros(c!.bestSingle.totalCents)} />
            ) : (
              <p className="fc-line__sub">{t("requests.noSingle")}</p>
            )}
            {c!.bestMix ? (
              <Line
                label={t("requests.bestMix", { names: c!.bestMix.suppliers.map(nameOf).join(", ") })}
                sub={c!.mixSavesCents ? t("requests.mixSaves", { amount: euros(c!.mixSavesCents) }) : undefined}
                value={euros(c!.bestMix.totalCents)}
              />
            ) : null}
            {canWrite && canOrder && c!.bestMix ? (
              <Actions>
                <Button variant="secondary" onClick={() => void makeOrders()}>
                  {t(again ? "requests.makeOrdersAgain" : "requests.makeOrders")}
                </Button>
              </Actions>
            ) : null}
            {canWrite && canPrice && c!.bestMix ? (
              <>
                {pricesDone ? <p className="fc-line__sub">{t("requests.pricesUsedBefore")}</p> : null}
                {usage ? (
                  <>
                    <h4>{t("requests.useTitle")}</h4>
                    <p className="fc-line__sub">
                      {t("requests.useEffect", {
                        count: usage.summary.ingredients,
                        recipes: usage.summary.recipes,
                        up: usage.summary.recipesCostUp,
                        down: usage.summary.recipesCostDown,
                        dishes: usage.summary.menuItems,
                      })}
                    </p>
                    {usage.leftOut.length ? (
                      <p className="fc-line__sub">{t("requests.useLeftOut", { names: usage.leftOut.join(", ") })}</p>
                    ) : null}
                    <label>
                      <input type="checkbox" checked={setSupplier} onChange={(e) => setSetSupplier(e.target.checked)} />{" "}
                      {t("requests.useSetSupplier")}
                    </label>
                    <Actions>
                      <Button onClick={() => void applyUse()}>{t("requests.useApply")}</Button>
                      <Button variant="secondary" onClick={() => setUsage(null)}>
                        {t("requests.useCancel")}
                      </Button>
                    </Actions>
                  </>
                ) : (
                  <Actions>
                    <Button variant="secondary" onClick={() => void previewUse()}>
                      {t("requests.usePrices")}
                    </Button>
                  </Actions>
                )}
              </>
            ) : null}
            <p className="fc-line__sub">{t("requests.compareNote")}</p>
          </>
        );
      }}
    </RecordGate>
  );
}
