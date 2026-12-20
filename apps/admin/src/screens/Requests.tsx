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
  lines: { ingredientId: string | null; name: string; qty: number; unit: string; packNote: string | null }[];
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
        tools={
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
  onChanged,
  onOpen,
  onClose,
}: {
  id: string | null;
  canWrite: boolean;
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
        <TextField label={t("requests.requestTitle")} value={title} onChange={setTitle} />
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
