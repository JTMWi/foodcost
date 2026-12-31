import { useState, type FormEvent } from "react";
import {
  EmptyState,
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
import en from "../locales/en/quotes.json";

const t = textsOf("admin", en);
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("quotes.failed"));
const euros = (cents: number) => (cents / 100).toFixed(2);
const toCents = (text: string): number => Math.round(Number(text.replace(",", ".")) * 100);
const statusWord = (s: string) =>
  ({
    draft: t("quotes.status_draft"),
    sent: t("quotes.status_sent"),
    accepted: t("quotes.status_accepted"),
    declined: t("quotes.status_declined"),
    withdrawn: t("quotes.status_withdrawn"),
    done: t("quotes.status_done"),
    expired: t("quotes.status_expired"),
  })[s] ?? s;

interface Item {
  id: string;
  number: string;
  status: string;
  contactName: string;
  title: string | null;
  eventDay: string | null;
  totalCents: number;
}
interface Contact {
  id: string;
  name: string;
}
interface Site {
  id: string;
  name: string;
}
interface Dish {
  id: string;
  name: string;
}
interface FullLine {
  kind: string;
  menuItemId: string | null;
  name: string;
  qty: number;
  unitCents: number;
  vatPercent: number;
}
interface Full {
  id: string;
  number: string;
  status: string;
  contact: Contact;
  siteId: string;
  audience: string;
  service: string;
  title: string | null;
  eventDay: string | null;
  guests: number | null;
  note: string | null;
  depositPercent: number | null;
  depositAmountCents: number | null;
  depositCents: number;
  depositDue: string | null;
  restDue: string | null;
  lines: FullLine[];
  totals: { netCents: number; vatCents: number; totalCents: number };
  costCents?: number;
  foodCostPercent?: number | null;
  version: number;
  changedSinceSent: boolean;
}
interface Draft {
  kind: string;
  menuItemId: string;
  name: string;
  qty: string;
  price: string;
  vat: string;
}

const blank = (kind: string): Draft => ({ kind, menuItemId: "", name: "", qty: "1", price: "", vat: "12" });

/** Quotes for customers (ADR 0038): the list, and one quote to make, send and answer. */
export function QuotesScreen({ role, go }: { role: string; go: (path: string) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  const [stamp, setStamp] = useState(0);
  const list = useRecord<Item[]>(() => api<Item[]>("/kitchen/quotes"), `quotes-${stamp}`);
  const canWrite = may(role, "quote", "write");
  return (
    <>
      <ScreenHeader
        kicker={t("quotes.backOffice")}
        title={t("quotes.title")}
        actionMenu={
          canWrite && open === null ? (
            <Button onClick={() => setOpen("new")}>{t("quotes.new")}</Button>
          ) : (
            <Button variant="secondary" onClick={() => (open === null ? go("home") : setOpen(null))}>
              {t("quotes.back")}
            </Button>
          )
        }
      />
      <Body>
        {open === null ? (
          <>
            <p className="fc-line__sub">{t("quotes.intro")}</p>
            {canWrite ? <SellerForm /> : null}
            <RecordGate record={list}>
              {(rows) => (
                <>
                  {rows!.length === 0 ? <EmptyState>{t("quotes.empty")}</EmptyState> : null}
                  {rows!.map((q) => (
                    <button key={q.id} type="button" className="fc-chip" onClick={() => setOpen(q.id)}>
                      <Line
                        label={t("quotes.listLine", { number: q.number, name: q.contactName })}
                        sub={t("quotes.listSub", { status: statusWord(q.status), day: q.eventDay ?? t("quotes.noDay") })}
                        value={euros(q.totalCents)}
                      />
                    </button>
                  ))}
                </>
              )}
            </RecordGate>
          </>
        ) : (
          <QuoteEditor
            key={open}
            id={open === "new" ? null : open}
            role={role}
            onChanged={() => setStamp((n) => n + 1)}
            onClose={() => {
              setOpen(null);
              setStamp((n) => n + 1);
            }}
            onOpen={setOpen}
          />
        )}
      </Body>
    </>
  );
}

function QuoteEditor({
  id,
  role,
  onChanged,
  onClose,
  onOpen,
}: {
  id: string | null;
  role: string;
  onChanged: () => void;
  onClose: () => void;
  onOpen: (id: string) => void;
}) {
  const [version, setVersion] = useState(0);
  const quote = useRecord<Full | null>(() => (id ? api<Full>(`/kitchen/quotes/${id}`) : Promise.resolve(null)), `quote-${id}-${version}`);
  const contacts = useRecord<Contact[]>(() => api<Contact[]>("/kitchen/quote-contacts"), "quote-contacts");
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "quote-sites");
  const dishes = useRecord<Dish[]>(() => api<Dish[]>("/kitchen/menu"), "quote-dishes");
  return (
    <RecordGate record={quote}>
      {(q) => (
        <RecordGate record={contacts}>
          {(cs) => (
            <RecordGate record={sites}>
              {(ss) => (
                <RecordGate record={dishes}>
                  {(ds) => (
                    <Form
                      q={q}
                      contacts={cs!}
                      sites={ss!}
                      dishes={ds!}
                      role={role}
                      onSaved={(newId) => {
                        onChanged();
                        if (newId !== id) onOpen(newId);
                        else setVersion((n) => n + 1);
                      }}
                      onAfterAction={() => {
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
  q,
  contacts,
  sites,
  dishes,
  role,
  onSaved,
  onAfterAction,
  onClose,
  onCopied,
}: {
  q: Full | null;
  contacts: Contact[];
  sites: Site[];
  dishes: Dish[];
  role: string;
  onSaved: (id: string) => void;
  onAfterAction: () => void;
  onClose: () => void;
  onCopied: (id: string) => void;
}) {
  const [contactId, setContactId] = useState(q?.contact.id ?? "new");
  const [name, setName] = useState("");
  const [business, setBusiness] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [siteId, setSiteId] = useState(q?.siteId ?? sites[0]?.id ?? "");
  const [audience, setAudience] = useState(q?.audience ?? "private");
  const [service, setService] = useState(q?.service ?? "served");
  const [title, setTitle] = useState(q?.title ?? "");
  const [day, setDay] = useState(q?.eventDay ?? "");
  const [guests, setGuests] = useState(q?.guests ? String(q.guests) : "");
  const [deposit, setDeposit] = useState(q?.depositPercent ? String(q.depositPercent) : "");
  const [depositAmount, setDepositAmount] = useState(q?.depositAmountCents ? centsToText(q.depositAmountCents) : "");
  const [depositDue, setDepositDue] = useState(q?.depositDue ?? "");
  const [restDue, setRestDue] = useState(q?.restDue ?? "");
  const [note, setNote] = useState(q?.note ?? "");
  const [lines, setLines] = useState<Draft[]>(
    q?.lines.map((l) => ({
      kind: l.kind,
      menuItemId: l.menuItemId ?? "",
      name: l.name,
      qty: String(l.qty),
      price: euros(l.unitCents),
      vat: String(l.vatPercent),
    })) ?? [],
  );
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sure, setSure] = useState(false);
  const [who, setWho] = useState("");
  const canWrite = may(role, "quote", "write");
  const canSend = may(role, "quote", "send");
  const locked = q !== null && q.status !== "draft";
  const set = (i: number, patch: Partial<Draft>) => setLines((ls) => ls.map((l, n) => (n === i ? { ...l, ...patch } : l)));

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      let cid = contactId;
      if (cid === "new") {
        const made = await api<Contact>("/kitchen/quote-contacts", {
          method: "POST",
          body: { name, business, email, phone },
        });
        cid = made.id;
      }
      const body = {
        contactId: cid,
        siteId,
        audience,
        service,
        title,
        eventDay: day || null,
        guests: guests ? Number(guests) : null,
        depositPercent: deposit ? Number(deposit) : null,
        depositCents: textToCents(depositAmount),
        depositDue: depositDue || null,
        restDue: restDue || null,
        note,
        lines: lines.map((l) => ({
          kind: l.kind,
          menuItemId: l.kind === "dish" ? l.menuItemId : null,
          name: l.name,
          qty: Number(l.qty.replace(",", ".")),
          ...(l.kind === "dish" && l.price === "" ? {} : { unitCents: toCents(l.price || "0") }),
          ...(l.kind === "dish" || l.vat === "" ? {} : { vatPercent: Number(l.vat) }),
        })),
      };
      const r = q
        ? await api<{ id: string }>(`/kitchen/quotes/${q.id}`, { method: "PUT", body })
        : await api<{ id: string }>("/kitchen/quotes", { method: "POST", body });
      setMessage(t("quotes.saved"));
      onSaved(r.id);
    } catch (err) {
      setError(said(err));
    }
  }
  async function act(path: string, body?: unknown) {
    setError(null);
    setMessage(null);
    try {
      return await api<unknown>(`/kitchen/quotes/${q!.id}/${path}`, { method: "POST", ...(body ? { body } : {}) });
    } catch (err) {
      setError(said(err));
      return undefined;
    }
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      <h2>{q ? `${q.number} · ${statusWord(q.status)}` : t("quotes.editTitle")}</h2>
      {q?.changedSinceSent ? <Notice tone="info">{t("quotes.changedSince")}</Notice> : null}
      <SelectField
        label={t("quotes.contactChoice")}
        value={contactId}
        onChange={setContactId}
        disabled={locked}
        options={[...contacts.map((c) => ({ value: c.id, label: c.name })), { value: "new", label: t("quotes.contactNew") }]}
      />
      {contactId === "new" ? (
        <>
          <TextField label={t("quotes.contactName")} value={name} onChange={setName} required />
          <TextField label={t("quotes.contactBusiness")} value={business} onChange={setBusiness} />
          <TextField label={t("quotes.contactEmail")} value={email} onChange={setEmail} />
          <TextField label={t("quotes.contactPhone")} value={phone} onChange={setPhone} />
        </>
      ) : null}
      <SelectField
        label={t("quotes.site")}
        value={siteId}
        onChange={setSiteId}
        disabled={locked}
        options={sites.map((s) => ({ value: s.id, label: s.name }))}
      />
      <SelectField
        label={t("quotes.audience")}
        value={audience}
        onChange={setAudience}
        disabled={locked}
        options={[
          { value: "private", label: t("quotes.audience_private") },
          { value: "business", label: t("quotes.audience_business") },
        ]}
      />
      <SelectField
        label={t("quotes.service")}
        value={service}
        onChange={setService}
        disabled={locked}
        options={[
          { value: "served", label: t("quotes.service_served") },
          { value: "collected", label: t("quotes.service_collected") },
          { value: "delivered", label: t("quotes.service_delivered") },
        ]}
      />
      <TextField label={t("quotes.quoteTitle")} value={title} onChange={setTitle} />
      <TextField label={t("quotes.eventDay")} type="date" value={day} onChange={setDay} />
      <TextField label={t("quotes.guests")} value={guests} onChange={setGuests} inputMode="numeric" />
      <TextField label={t("quotes.deposit")} value={deposit} onChange={setDeposit} inputMode="numeric" />
      <TextField label={t("quotes.depositAmount")} value={depositAmount} onChange={setDepositAmount} inputMode="decimal" />
      <TextField label={t("quotes.depositDue")} type="date" value={depositDue} onChange={setDepositDue} />
      <TextField label={t("quotes.restDue")} type="date" value={restDue} onChange={setRestDue} />
      <TextField label={t("quotes.note")} value={note} onChange={setNote} />
      <h3>{t("quotes.lines")}</h3>
      {lines.map((l, i) => (
        <div key={i}>
          {l.kind === "dish" ? (
            <SelectField
              label={t("quotes.lineDish")}
              value={l.menuItemId}
              onChange={(v) => set(i, { menuItemId: v, name: dishes.find((d) => d.id === v)?.name ?? "" })}
              options={[{ value: "", label: "" }, ...dishes.map((d) => ({ value: d.id, label: d.name }))]}
            />
          ) : (
            <TextField label={t("quotes.lineName")} value={l.name} onChange={(v) => set(i, { name: v })} />
          )}
          <TextField label={t("quotes.lineQty")} value={l.qty} onChange={(v) => set(i, { qty: v })} inputMode="decimal" />
          {l.kind !== "dish" ? (
            <>
              <TextField label={t("quotes.linePrice")} value={l.price} onChange={(v) => set(i, { price: v })} inputMode="decimal" />
              <TextField label={t("quotes.lineVat")} value={l.vat} onChange={(v) => set(i, { vat: v })} inputMode="decimal" />
            </>
          ) : null}
          <Button variant="secondary" onClick={() => setLines((ls) => ls.filter((_, n) => n !== i))}>
            {t("quotes.removeLine", { n: i + 1 })}
          </Button>
        </div>
      ))}
      <Actions>
        <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blank("dish")])}>
          {t("quotes.addDish")}
        </Button>
        <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blank("free")])}>
          {t("quotes.addFree")}
        </Button>
        <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blank("fee")])}>
          {t("quotes.addFee")}
        </Button>
        <Button variant="secondary" onClick={() => setLines((ls) => [...ls, blank("discount")])}>
          {t("quotes.addDiscount")}
        </Button>
      </Actions>
      {q ? (
        <>
          <Line label={t("quotes.totalLine", { net: euros(q.totals.netCents), vat: euros(q.totals.vatCents) })} value="" />
          <Line total label={t("quotes.total")} value={euros(q.totals.totalCents)} />
          {q.depositCents > 0 ? <Line label={t("quotes.deposit_amount")} value={euros(q.depositCents)} /> : null}
          {q.costCents !== undefined ? (
            <Line label={t("quotes.cost")} value={t("quotes.costValue", { cost: euros(q.costCents), percent: q.foodCostPercent ?? 0 })} />
          ) : null}
        </>
      ) : null}
      {canWrite && !locked ? (
        <Actions>
          <Button type="submit">{t("quotes.save")}</Button>
        </Actions>
      ) : null}
      {q && canSend && q.version > 0 && q.status !== "withdrawn" ? <CustomerLink quoteId={q.id} /> : null}
      {q && canWrite && q.status === "accepted" ? <TurnIntoWork quoteId={q.id} onAfter={onAfterAction} /> : null}
      {q && canWrite && (q.status === "accepted" || q.status === "done") ? (
        <InvoiceFromQuote quoteId={q.id} onAfter={onAfterAction} />
      ) : null}
      {q && canSend ? (
        <Actions>
          {q.status === "draft" || q.status === "sent" ? (
            <Button
              variant="secondary"
              onClick={() =>
                void act("send").then((r) => {
                  if (r) {
                    setMessage(t("quotes.sent", { version: (r as { version?: number }).version ?? q.version + 1 }));
                    onAfterAction();
                  }
                })
              }
            >
              {t("quotes.send")}
            </Button>
          ) : null}
          {q.status === "sent" || q.status === "expired" ? (
            <>
              <TextField label={t("quotes.answerName")} value={who} onChange={setWho} />
              <Button
                variant="secondary"
                onClick={() => void act("answer", { answer: "accepted", name: who }).then((r) => r && onAfterAction())}
              >
                {t("quotes.accept")}
              </Button>
              <Button
                variant="secondary"
                onClick={() => void act("answer", { answer: "declined", name: who }).then((r) => r && onAfterAction())}
              >
                {t("quotes.decline")}
              </Button>
            </>
          ) : null}
          {q.status === "sent" || q.status === "accepted" ? (
            <Button variant="secondary" onClick={() => void act("withdraw").then((r) => r && onAfterAction())}>
              {t("quotes.withdraw")}
            </Button>
          ) : null}
        </Actions>
      ) : null}
      {q && canWrite ? (
        <Actions>
          {q.status === "accepted" ? (
            <Button variant="secondary" onClick={() => void act("done").then((r) => r && onAfterAction())}>
              {t("quotes.done")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => void act("copy").then((r) => r && onCopied((r as { id: string }).id))}>
            {t("quotes.copy")}
          </Button>
          {q.status === "draft" ? (
            <Button
              variant="secondary"
              onClick={() => {
                if (!sure) return setSure(true);
                api(`/kitchen/quotes/${q.id}`, { method: "DELETE" }).then(onClose, (err: unknown) => setError(said(err)));
              }}
            >
              {sure ? t("quotes.deleteSure") : t("quotes.delete")}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={onClose}>
            {t("quotes.back")}
          </Button>
        </Actions>
      ) : null}
    </form>
  );
}

interface Seller {
  name: string;
  address: string;
  vatNumber: string;
  email: string;
  phone: string;
  footer: string;
}

/** Who makes the offer: typed once, copied into each version when it is sent, and shown on the customer's page. */
function SellerForm() {
  const seller = useRecord<Seller>(() => api<Seller>("/kitchen/quotes/seller"), "quote-seller");
  return <RecordGate record={seller}>{(s) => <SellerFields start={s!} />}</RecordGate>;
}
function SellerFields({ start }: { start: Seller }) {
  const [v, setV] = useState(start);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const field = (k: keyof Seller, label: string) => <TextField label={label} value={v[k]} onChange={(x) => setV({ ...v, [k]: x })} />;
  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      setV(await api<Seller>("/kitchen/quotes/seller", { method: "PUT", body: v }));
      setMessage(t("quotes.sellerSaved"));
    } catch (err) {
      setError(said(err));
    }
  }
  return (
    <form onSubmit={(e) => void save(e)}>
      <h2>{t("quotes.sellerTitle")}</h2>
      <p className="fc-line__sub">{t("quotes.sellerHint")}</p>
      {message ? <Notice tone="info">{message}</Notice> : null}
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {field("name", t("quotes.sellerName"))}
      {field("address", t("quotes.sellerAddress"))}
      {field("vatNumber", t("quotes.sellerVat"))}
      {field("email", t("quotes.sellerEmail"))}
      {field("phone", t("quotes.sellerPhone"))}
      {field("footer", t("quotes.sellerFooter"))}
      <Actions>
        <Button type="submit" variant="secondary">
          {t("quotes.sellerSave")}
        </Button>
      </Actions>
    </form>
  );
}

/** The customer's address for a quote that was sent: made here, shown once, never read back. */
function CustomerLink({ quoteId }: { quoteId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const [exists, setExists] = useState<boolean | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const known = useRecord<{ exists: boolean }>(() => api<{ exists: boolean }>(`/kitchen/quotes/${quoteId}/link`), `quote-link-${quoteId}`);
  return (
    <RecordGate record={known}>
      {(k) => {
        const has = exists ?? k!.exists;
        return (
          <>
            <h3>{t("quotes.linkTitle")}</h3>
            <p className="fc-line__sub">{has ? t("quotes.linkHas") : t("quotes.linkNone")}</p>
            {error ? (
              <Notice tone="error" toast>
                {error}
              </Notice>
            ) : null}
            {message ? <Notice tone="info">{message}</Notice> : null}
            {url ? <Line label={t("quotes.linkAddress")} value={url} /> : null}
            <Actions>
              <Button
                variant="secondary"
                onClick={() => {
                  setError(null);
                  setMessage(null);
                  api<{ path: string }>(`/kitchen/quotes/${quoteId}/link`, { method: "POST" }).then(
                    async (r) => {
                      const full = `${window.location.origin}${r.path}`;
                      setUrl(full);
                      setExists(true);
                      setMessage((await copyText(full)) ? t("quotes.linkCopied") : t("quotes.linkMade"));
                    },
                    (e: unknown) => setError(said(e)),
                  );
                }}
              >
                {has ? t("quotes.linkNew") : t("quotes.linkMake")}
              </Button>
              {has ? (
                <Button
                  variant="secondary"
                  onClick={() =>
                    api(`/kitchen/quotes/${quoteId}/link`, { method: "DELETE" }).then(
                      () => {
                        setUrl(null);
                        setExists(false);
                        setMessage(t("quotes.linkRemoved"));
                      },
                      (e: unknown) => setError(said(e)),
                    )
                  }
                >
                  {t("quotes.linkRemove")}
                </Button>
              ) : null}
            </Actions>
          </>
        );
      }}
    </RecordGate>
  );
}

interface WorkPreview {
  may: boolean;
  stockOn: boolean;
  done: boolean;
  eventDay: string | null;
  plans: { recipeId: string; name: string; servings: number }[];
  notPlanned: string[];
  parkedOrder: boolean;
  made: { planIds: string[]; orderId: string | null; supplierOrderIds: string[] } | null;
}
interface WorkMade {
  planIds: string[];
  orderId: string | null;
  supplierOrderIds: string[];
  notes: string[];
}

/** An accepted quote becomes drafts by one press: planned batches, a parked kitchen order and supplier orders. Nothing is sent or booked as sold. */
function TurnIntoWork({ quoteId, onAfter }: { quoteId: string; onAfter: () => void }) {
  const [stamp, setStamp] = useState(0);
  const [made, setMade] = useState<WorkMade | null>(null);
  const [error, setError] = useState<string | null>(null);
  const preview = useRecord<WorkPreview>(() => api<WorkPreview>(`/kitchen/quotes/${quoteId}/work`), `quote-work-${quoteId}-${stamp}`);
  return (
    <RecordGate record={preview}>
      {(p) => {
        if (!p) return null;
        if (!p.may && !p.done) return null;
        const counts = made ?? (p.made ? { ...p.made, notes: [] } : null);
        return (
          <>
            <h3>{t("quotes.workTitle")}</h3>
            {error ? (
              <Notice tone="error" toast>
                {error}
              </Notice>
            ) : null}
            {counts ? (
              <>
                <p className="fc-line__sub">
                  {t("quotes.workMade", { plans: counts.planIds.length, orders: counts.supplierOrderIds.length })}{" "}
                  {counts.orderId ? t("quotes.workMadeParked") : t("quotes.workMadeNoParked")}
                </p>
                {counts.notes.map((n) => (
                  <p key={n} className="fc-muted">
                    {n}
                  </p>
                ))}
              </>
            ) : (
              <>
                <p className="fc-line__sub">{t("quotes.workIntro")}</p>
                {p.plans.map((pl) => (
                  <Line key={pl.recipeId} label={pl.name} value={t("quotes.workServings", { count: pl.servings })} />
                ))}
                {p.notPlanned.length ? <p className="fc-muted">{t("quotes.workNotPlanned", { names: p.notPlanned.join(", ") })}</p> : null}
                {!p.eventDay ? <p className="fc-muted">{t("quotes.workNoDay")}</p> : null}
                {!p.stockOn ? <p className="fc-muted">{t("quotes.workNoStock")}</p> : null}
                <Actions>
                  <Button
                    variant="secondary"
                    disabled={!p.eventDay || !p.stockOn}
                    onClick={() => {
                      setError(null);
                      api<WorkMade>(`/kitchen/quotes/${quoteId}/work`, { method: "POST" }).then(
                        (r) => {
                          setMade(r);
                          setStamp((n) => n + 1);
                          onAfter();
                        },
                        (e: unknown) => setError(said(e)),
                      );
                    }}
                  >
                    {t("quotes.workMake")}
                  </Button>
                </Actions>
              </>
            )}
          </>
        );
      }}
    </RecordGate>
  );
}

/** Euros as typed ("12,50") to whole cents; empty = none; anything else is sent as a number the server refuses. */
const textToCents = (v: string): number | null => (v.trim() === "" ? null : Math.round(Number(v.trim().replace(",", ".")) * 100));
const centsToText = (c: number): string => (c / 100).toFixed(2);

interface InvoiceStep {
  totalCents?: number;
  made: { id: string; number: string | null; totalCents: number | null } | null;
}
interface InvoicePreview {
  may: boolean;
  audience: string;
  depositPercent: number | null;
  depositAmountCents: number | null;
  depositCents: number;
  depositDue: string | null;
  restDue: string | null;
  deposit: InvoiceStep;
  rest: InvoiceStep;
  differenceCents: number;
}

/** The invoices of an accepted quote: one for the deposit when one was asked, and one for the rest (ADR 0038, phase Q4). */
function InvoiceFromQuote({ quoteId, onAfter }: { quoteId: string; onAfter: () => void }) {
  const [stamp, setStamp] = useState(0);
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);
  const preview = useRecord<InvoicePreview>(
    () => api<InvoicePreview>(`/kitchen/quotes/${quoteId}/invoice`),
    `quote-invoice-${quoteId}-${stamp}`,
  );
  const make = (step: "deposit" | "rest") => {
    setError(null);
    api(`/kitchen/quotes/${quoteId}/invoice`, { method: "POST", body: { step, date } }).then(
      () => {
        setStamp((n) => n + 1);
        onAfter();
      },
      (e: unknown) => setError(said(e)),
    );
  };
  return (
    <RecordGate record={preview}>
      {(p) => {
        if (!p || (!p.may && !p.deposit.made && !p.rest.made)) return null;
        const deposit = p.depositCents > 0 ? p.deposit : null;
        const row = (step: "deposit" | "rest", title: string, s: InvoiceStep, ready: boolean) =>
          s.made ? (
            <Line key={step} label={title} value={t("quotes.invoiceMade", { number: s.made.number ?? "" })} />
          ) : s.totalCents == null ? null : (
            <div key={step}>
              <Line label={title} value={euros(s.totalCents)} />
              <Actions>
                <Button variant="secondary" disabled={!p.may || !ready} onClick={() => make(step)}>
                  {step === "deposit" ? t("quotes.invoiceMakeDeposit") : t("quotes.invoiceMakeRest")}
                </Button>
              </Actions>
            </div>
          );
        return (
          <>
            <h3>{t("quotes.invoiceTitle")}</h3>
            {error ? (
              <Notice tone="error" toast>
                {error}
              </Notice>
            ) : null}
            {
              <>
                <p className="fc-line__sub">{t("quotes.invoiceIntro")}</p>
                {p.audience !== "private" ? <p className="fc-muted">{t("quotes.invoiceCompany")}</p> : null}
                {p.may ? <Terms key={stamp} quoteId={quoteId} p={p} onSaved={() => setStamp((n) => n + 1)} /> : null}
                <TextField label={t("quotes.invoiceDate")} type="date" value={date} onChange={setDate} />
                {deposit
                  ? row(
                      "deposit",
                      p.depositPercent ? t("quotes.invoiceDeposit", { percent: p.depositPercent }) : t("quotes.invoiceDepositAmount"),
                      deposit,
                      true,
                    )
                  : null}
                {row("rest", deposit ? t("quotes.invoiceRest") : t("quotes.invoiceWhole"), p.rest, !deposit || !!deposit.made)}
                {p.differenceCents ? (
                  <p className="fc-muted">{t("quotes.invoiceDifference", { cents: Math.abs(p.differenceCents) })}</p>
                ) : null}
              </>
            }
          </>
        );
      }}
    </RecordGate>
  );
}

/** The deposit and the pay-before days of the two invoices, set when an accepted quote becomes a job (before the invoices are made). */
function Terms({ quoteId, p, onSaved }: { quoteId: string; p: InvoicePreview; onSaved: () => void }) {
  const [percent, setPercent] = useState(p.depositPercent ? String(p.depositPercent) : "");
  const [amount, setAmount] = useState(p.depositAmountCents ? centsToText(p.depositAmountCents) : "");
  const [depositDue, setDepositDue] = useState(p.depositDue ?? "");
  const [restDue, setRestDue] = useState(p.restDue ?? "");
  const [error, setError] = useState<string | null>(null);
  const depositLocked = !!p.deposit.made;
  const save = () => {
    setError(null);
    api(`/kitchen/quotes/${quoteId}/terms`, {
      method: "PUT",
      body: {
        depositPercent: percent ? Number(percent) : null,
        depositCents: textToCents(amount),
        depositDue: depositDue || null,
        restDue: restDue || null,
      },
    }).then(onSaved, (e: unknown) => setError(said(e)));
  };
  return (
    <>
      <h4>{t("quotes.termsTitle")}</h4>
      <p className="fc-muted">{t("quotes.termsIntro")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {depositLocked ? null : (
        <>
          <TextField label={t("quotes.deposit")} value={percent} onChange={setPercent} inputMode="numeric" />
          <TextField label={t("quotes.depositAmount")} value={amount} onChange={setAmount} inputMode="decimal" />
          <TextField label={t("quotes.depositDue")} type="date" value={depositDue} onChange={setDepositDue} />
        </>
      )}
      {p.rest.made ? null : <TextField label={t("quotes.restDue")} type="date" value={restDue} onChange={setRestDue} />}
      <Actions>
        <Button variant="secondary" onClick={save}>
          {t("quotes.termsSave")}
        </Button>
      </Actions>
    </>
  );
}
