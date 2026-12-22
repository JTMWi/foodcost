import { createHash } from "node:crypto";
import { InputError, type CompanyScope } from "@foodcost/db";
import { getContact, languageOf, text, type Contact, type QuoteLanguage } from "./contacts.ts";
import { depositOf, totalsOf, type Totals } from "./totals.ts";

/*
 * Quotes for customers (ADR 0038). A quote is an offer, never a sale: it moves no stock, touches no till and no books. It is written
 * with plain statements (no change history): what was sent is kept in its versions, which the database refuses to change. Costs are
 * staff-only and never reach a version, an answer or anything a customer sees.
 */
export const AUDIENCES = ["private", "business"] as const;
export const SERVICES = ["collected", "delivered", "served"] as const;
export const LINE_KINDS = ["dish", "free", "fee", "discount"] as const;
export type Audience = (typeof AUDIENCES)[number];
export type Service = (typeof SERVICES)[number];
export type LineKind = (typeof LINE_KINDS)[number];
export type QuoteStatus = "draft" | "sent" | "accepted" | "declined" | "withdrawn" | "done";
/** What a reader sees: `expired` is a sent quote whose last day has passed (worked out on read, nothing runs when the day comes). */
export type ShownStatus = QuoteStatus | "expired";

/** The menu channel whose price a service starts from. */
export const CHANNEL_OF_SERVICE = { collected: "takeaway", delivered: "delivery", served: "dine_in" } as const;
export const LINES_MAX = 200;
export const GUESTS_MAX = 100_000;
export const QTY_MAX = 1_000_000;
export const CENTS_MAX = 100_000_000;
export const VALID_DAYS = 14;

/** What the menu says about a dish for one audience and service. Filled in by the route (the menu and its costing live in food costing). */
export interface DishPrice {
  name: string;
  /** With VAT for a private quote, without for a business quote; null when the dish has no price for the channel. */
  unitCents: number | null;
  vatPercent: number | null;
  /** The cost of one portion now; null when it can't be worked out or the reader may not see costs. */
  costCents: number | null;
}
export type DishLookup = (ids: string[], audience: Audience, service: Service) => Promise<Map<string, DishPrice>>;

export interface LineInput {
  id?: unknown;
  kind?: unknown;
  heading?: unknown;
  menuItemId?: unknown;
  name?: unknown;
  qty?: unknown;
  unitCents?: unknown;
  vatPercent?: unknown;
  note?: unknown;
}
export interface QuoteInput {
  contactId?: unknown;
  siteId?: unknown;
  language?: unknown;
  audience?: unknown;
  service?: unknown;
  title?: unknown;
  eventDay?: unknown;
  eventMinute?: unknown;
  guests?: unknown;
  eventAddress?: unknown;
  validUntil?: unknown;
  note?: unknown;
  depositPercent?: unknown;
  /** A fixed deposit in cents, instead of a percentage. */
  depositCents?: unknown;
  depositDue?: unknown;
  restDue?: unknown;
  lines?: unknown;
}

export interface QuoteLine {
  id: string;
  kind: LineKind;
  heading: string | null;
  menuItemId: string | null;
  name: string;
  qty: number;
  unitCents: number;
  vatPercent: number;
  /** What the customer reads for this line. */
  lineCents: number;
  note: string | null;
  /** Staff only: the cost of one portion when the line was made. Left out for a reader without cost rights. */
  costCents?: number | null;
}
export interface Quote {
  id: string;
  number: string;
  status: ShownStatus;
  contact: Contact;
  siteId: string;
  language: QuoteLanguage;
  audience: Audience;
  service: Service;
  title: string | null;
  eventDay: string | null;
  eventMinute: number | null;
  guests: number | null;
  eventAddress: string | null;
  validUntil: string | null;
  note: string | null;
  depositPercent: number | null;
  /** The deposit as typed in cents, when it is an amount and not a percentage; null otherwise. */
  depositAmountCents: number | null;
  /** What the deposit comes to, whichever way it was asked (an amount never goes over the total). */
  depositCents: number;
  /** The pay-before days (ISO dates) of the two invoices. */
  depositDue: string | null;
  restDue: string | null;
  lines: QuoteLine[];
  totals: Totals;
  /** Staff only (a reader with cost rights): what the dishes cost and the share of the net price that is. */
  costCents?: number;
  foodCostPercent?: number | null;
  /** The number of the last version sent; 0 = never sent. */
  version: number;
  /** Edited after the last version was sent: the customer still sees the older one. */
  changedSinceSent: boolean;
  answer: { answer: "accepted" | "declined"; name: string; message: string | null; source: "staff" | "link"; at: number } | null;
  /** The invoice for the rest (or for everything when no deposit was asked), and the one for the deposit; null until made. */
  saleId: string | null;
  depositSaleId: string | null;
  planIds: string[];
  /** The draft parked order and supplier orders made from the accepted quote; null until the button was pressed. */
  work: QuoteWork | null;
  paidAtTill: boolean;
  createdAt: number;
  updatedAt: number;
}
export interface QuoteListItem {
  id: string;
  number: string;
  status: ShownStatus;
  contactName: string;
  title: string | null;
  eventDay: string | null;
  validUntil: string | null;
  totalCents: number;
  updatedAt: number;
}

const pad = (n: number) => String(n).padStart(4, "0");
/** What one press of "Turn into work" made: ids only. */
export interface QuoteWork {
  orderId: string | null;
  supplierOrderIds: string[];
}
export const numberLabel = (year: number, n: number) => `Q${year}-${pad(n)}`;
export const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isIsoDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
export const addDays = (day: string, n: number) => isoDay(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000);

type QuoteRow = {
  id: string;
  year: number;
  number: number;
  site_id: string;
  contact_id: string;
  status: QuoteStatus;
  language: string;
  audience: string;
  service: string;
  title: string | null;
  event_day: string | null;
  event_minute: number | null;
  guests: number | null;
  event_address: string | null;
  valid_until: string | null;
  note: string | null;
  deposit_percent: number | null;
  deposit_cents: number | null;
  deposit_due: string | null;
  rest_due: string | null;
  sale_id: string | null;
  deposit_sale_id: string | null;
  plan_ids: string | null;
  work: string | null;
  paid_at_till: number;
  created_at: number;
  updated_at: number;
};

/** The status a reader sees on `today`. */
export function shownStatus(status: QuoteStatus, validUntil: string | null, today: string): ShownStatus {
  return status === "sent" && validUntil !== null && validUntil < today ? "expired" : status;
}

const pick = <T extends string>(raw: unknown, list: readonly T[], message: string, field: string, fallback?: T): T => {
  if ((raw === undefined || raw === null || raw === "") && fallback) return fallback;
  if (typeof raw === "string" && (list as readonly string[]).includes(raw)) return raw as T;
  throw new InputError(message, field);
};
const whole = (raw: unknown, min: number, max: number, message: string, field: string): number | null => {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < min || raw > max) throw new InputError(message, field);
  return raw;
};

/** The deposit (a percentage or an amount, never both) and the two pay-before days, checked. */
function cleanTerms(input: { depositPercent?: unknown; depositCents?: unknown; depositDue?: unknown; restDue?: unknown }) {
  const percent = whole(input.depositPercent, 1, 100, "The deposit is a percentage from 1 to 100.", "depositPercent");
  const cents = whole(input.depositCents, 1, 100_000_000, "The deposit is an amount above zero.", "depositCents");
  if (percent !== null && cents !== null)
    throw new InputError("Ask for the deposit as a percentage or as an amount, not both.", "depositCents");
  const due = (raw: unknown, field: string, message: string): string | null => {
    if (raw === undefined || raw === null || raw === "") return null;
    if (!isIsoDay(raw)) throw new InputError(message, field);
    return raw;
  };
  return {
    deposit_percent: percent,
    deposit_cents: cents,
    deposit_due: due(input.depositDue, "depositDue", "Choose the day the deposit must be paid before."),
    rest_due: due(input.restDue, "restDue", "Choose the day the rest must be paid before."),
  };
}

interface CleanLine {
  id: string | null;
  kind: LineKind;
  heading: string | null;
  menuItemId: string | null;
  name: string;
  qty: number;
  unitCents: number | null;
  vatPercent: number | null;
  note: string | null;
}
function cleanLines(raw: unknown): CleanLine[] {
  if (!Array.isArray(raw)) throw new InputError("Add at least one line.", "lines");
  if (raw.length > LINES_MAX) throw new InputError(`A quote has at most ${LINES_MAX} lines.`, "lines");
  return raw.map((r, i): CleanLine => {
    const o = r && typeof r === "object" ? (r as LineInput) : {};
    const f = (k: string) => `lines.${i}.${k}`;
    const kind = pick(o.kind, LINE_KINDS, "Choose what kind of line this is.", f("kind"), "free");
    const menuItemId = o.menuItemId === undefined || o.menuItemId === null || o.menuItemId === "" ? null : o.menuItemId;
    if (menuItemId !== null && typeof menuItemId !== "string") throw new InputError("Choose a dish from the menu.", f("menuItemId"));
    if (kind === "dish" && !menuItemId) throw new InputError("Choose a dish from the menu.", f("menuItemId"));
    const qty = o.qty === undefined ? 1 : o.qty;
    if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > QTY_MAX)
      throw new InputError("How many is a number above 0.", f("qty"));
    if (Math.round(qty * 1000) / 1000 !== qty) throw new InputError("Use at most 3 decimals for how many.", f("qty"));
    let unitCents: number | null = null;
    if (o.unitCents !== undefined && o.unitCents !== null && o.unitCents !== "") {
      if (typeof o.unitCents !== "number" || !Number.isInteger(o.unitCents) || Math.abs(o.unitCents) > CENTS_MAX)
        throw new InputError("The price is a whole number of cents.", f("unitCents"));
      if (o.unitCents < 0 && kind !== "discount") throw new InputError("Only a discount can be below zero.", f("unitCents"));
      if (o.unitCents > 0 && kind === "discount") throw new InputError("A discount is a price below zero.", f("unitCents"));
      unitCents = o.unitCents;
    } else if (kind !== "dish") throw new InputError("Type the price.", f("unitCents"));
    let vatPercent: number | null = null;
    if (o.vatPercent !== undefined && o.vatPercent !== null && o.vatPercent !== "") {
      if (typeof o.vatPercent !== "number" || !Number.isFinite(o.vatPercent) || o.vatPercent < 0 || o.vatPercent > 50)
        throw new InputError("VAT is a percentage from 0 to 50.", f("vatPercent"));
      vatPercent = o.vatPercent;
    } else if (kind !== "dish") throw new InputError("Choose the VAT percentage.", f("vatPercent"));
    const name = text(o.name, 200, f("name"), "name");
    if (!name && kind !== "dish") throw new InputError("Say what this line is.", f("name"));
    return {
      id: typeof o.id === "string" && o.id ? o.id : null,
      kind,
      heading: text(o.heading, 80, f("heading"), "heading"),
      menuItemId: menuItemId as string | null,
      name: name ?? "",
      qty,
      unitCents,
      vatPercent,
      note: text(o.note, 200, f("note"), "note"),
    };
  });
}

async function loadRow(scope: CompanyScope, id: string): Promise<QuoteRow> {
  const r = await scope.selectFrom("quotes").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That quote is gone.");
  return r as QuoteRow;
}

/** Makes or changes a draft or a sent quote (a sent one keeps what the customer saw until it is sent again). */
export async function saveQuote(
  scope: CompanyScope,
  input: QuoteInput,
  by: { userId: string | null },
  dishes: DishLookup,
  id?: string,
  now = Date.now(),
): Promise<string> {
  const old = id ? await loadRow(scope, id) : null;
  if (old && old.status !== "draft" && old.status !== "sent")
    throw new InputError("This quote was answered or closed. Make a copy to change it.");
  const contact = await getContact(scope, typeof input.contactId === "string" ? input.contactId : "");
  if (contact.archived) throw new InputError("That contact is archived.", "contactId");
  const site =
    typeof input.siteId === "string"
      ? await scope.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst()
      : undefined;
  if (!site) throw new InputError("Choose the site.", "siteId");
  const audience = pick(input.audience, AUDIENCES, "Choose private or business.", "audience", "private");
  const service = pick(input.service, SERVICES, "Choose collected, delivered or served.", "service", "collected");
  const eventDay = input.eventDay === undefined || input.eventDay === null || input.eventDay === "" ? null : input.eventDay;
  if (eventDay !== null && !isIsoDay(eventDay)) throw new InputError("Choose the day of the event.", "eventDay");
  const validUntil = input.validUntil === undefined || input.validUntil === null || input.validUntil === "" ? null : input.validUntil;
  if (validUntil !== null && !isIsoDay(validUntil)) throw new InputError("Choose the last day of the offer.", "validUntil");
  const lines = cleanLines(input.lines);
  const dishIds = [...new Set(lines.map((l) => l.menuItemId).filter((x): x is string => !!x))];
  const found = dishIds.length ? await dishes(dishIds, audience, service) : new Map<string, DishPrice>();
  const priced = lines.map((l, i) => {
    const dish = l.menuItemId ? found.get(l.menuItemId) : undefined;
    if (l.menuItemId && !dish) throw new InputError("That dish is not on the menu any more.", `lines.${i}.menuItemId`);
    const unitCents = l.unitCents ?? dish?.unitCents ?? null;
    const vatPercent = l.vatPercent ?? dish?.vatPercent ?? null;
    if (unitCents === null || vatPercent === null)
      throw new InputError("This dish has no price for that kind of service. Type a price.", `lines.${i}.unitCents`);
    return { ...l, name: l.name || dish?.name || "", unitCents, vatPercent, costCents: dish?.costCents ?? null };
  });
  const header = {
    site_id: site.id,
    contact_id: contact.id,
    language: languageOf(input.language, contact.language),
    audience,
    service,
    title: text(input.title, 120, "title", "title"),
    event_day: eventDay as string | null,
    event_minute: whole(input.eventMinute, 0, 1439, "Choose a time of day.", "eventMinute"),
    guests: whole(input.guests, 1, GUESTS_MAX, "The number of guests is a whole number above 0.", "guests"),
    event_address: text(input.eventAddress, 300, "eventAddress", "address"),
    valid_until: validUntil as string | null,
    note: text(input.note, 2000, "note", "note"),
    ...cleanTerms(input),
    updated_at: now,
  };
  const quoteId = old?.id ?? crypto.randomUUID();
  if (!old) {
    const year = new Date(now).getUTCFullYear();
    const last = await scope
      .selectFrom("quotes")
      .select((eb) => eb.fn.max("number").as("n"))
      .where("year", "=", year)
      .executeTakeFirst();
    await scope
      .insertInto("quotes", {
        id: quoteId,
        year,
        number: Number(last?.n ?? 0) + 1,
        status: "draft",
        paid_at_till: 0,
        sale_id: null,
        deposit_sale_id: null,
        plan_ids: null,
        work: null,
        created_by: by.userId,
        created_at: now,
        ...header,
      })
      .execute();
  } else await scope.updateTable("quotes").set(header).where("id", "=", quoteId).execute();

  // Only the lines that changed are written.
  const before = new Map(
    (await scope.selectFrom("quote_lines").selectAll().where("quote_id", "=", quoteId).execute()).map((r) => [r.id, r]),
  );
  const keep = new Set<string>();
  for (const [position, l] of priced.entries()) {
    const row = {
      position,
      heading: l.heading,
      kind: l.kind,
      menu_item_id: l.menuItemId,
      name: l.name,
      qty: l.qty,
      unit_cents: l.unitCents,
      vat_percent: l.vatPercent,
      cost_cents: l.costCents,
      note: l.note,
    };
    const was = l.id ? before.get(l.id) : undefined;
    if (was) {
      keep.add(was.id);
      const same = (Object.keys(row) as (keyof typeof row)[]).every((k) => was[k] === row[k]);
      if (!same) await scope.updateTable("quote_lines").set(row).where("id", "=", was.id).execute();
    } else await scope.insertInto("quote_lines", { id: crypto.randomUUID(), quote_id: quoteId, ...row }).execute();
  }
  const gone = [...before.keys()].filter((k) => !keep.has(k));
  if (gone.length) await scope.deleteFrom("quote_lines").where("id", "in", gone).execute();
  return quoteId;
}

async function build(scope: CompanyScope, r: QuoteRow, opts: { withCosts: boolean; today: string }): Promise<Quote> {
  const contact = await getContact(scope, r.contact_id);
  const lineRows = await scope.selectFrom("quote_lines").selectAll().where("quote_id", "=", r.id).orderBy("position").execute();
  const includesVat = r.audience === "private";
  const totals = totalsOf(
    lineRows.map((l) => ({ qty: l.qty, unitCents: l.unit_cents, vatPercent: l.vat_percent })),
    includesVat,
  );
  const versions = await scope
    .selectFrom("quote_versions")
    .select(["id", "number", "sent_at"])
    .where("quote_id", "=", r.id)
    .orderBy("number", "desc")
    .execute();
  const last = versions[0];
  const a = await scope
    .selectFrom("quote_answers")
    .selectAll()
    .where("quote_id", "=", r.id)
    .orderBy("answered_at", "desc")
    .executeTakeFirst();
  const quote: Quote = {
    id: r.id,
    number: numberLabel(r.year, r.number),
    status: shownStatus(r.status, r.valid_until, opts.today),
    contact,
    siteId: r.site_id,
    language: languageOf(r.language),
    audience: r.audience as Audience,
    service: r.service as Service,
    title: r.title,
    eventDay: r.event_day,
    eventMinute: r.event_minute,
    guests: r.guests,
    eventAddress: r.event_address,
    validUntil: r.valid_until,
    note: r.note,
    depositPercent: r.deposit_percent,
    depositAmountCents: r.deposit_cents,
    depositCents: depositOf(totals.totalCents, r.deposit_percent, r.deposit_cents),
    depositDue: r.deposit_due,
    restDue: r.rest_due,
    lines: lineRows.map((l, i) => ({
      id: l.id,
      kind: l.kind,
      heading: l.heading,
      menuItemId: l.menu_item_id,
      name: l.name,
      qty: l.qty,
      unitCents: l.unit_cents,
      vatPercent: l.vat_percent,
      lineCents: totals.lineCents[i]!,
      note: l.note,
      ...(opts.withCosts ? { costCents: l.cost_cents } : {}),
    })),
    totals,
    version: last?.number ?? 0,
    changedSinceSent: !!last && r.updated_at > last.sent_at,
    answer: a ? { answer: a.answer, name: a.name, message: a.message, source: a.source, at: a.answered_at } : null,
    saleId: r.sale_id,
    depositSaleId: r.deposit_sale_id,
    planIds: r.plan_ids ? (JSON.parse(r.plan_ids) as string[]) : [],
    work: r.work ? (JSON.parse(r.work) as QuoteWork) : null,
    paidAtTill: r.paid_at_till === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
  if (opts.withCosts) {
    const cost = lineRows.reduce((s, l) => s + (l.cost_cents === null ? 0 : Math.round(l.qty * l.cost_cents)), 0);
    quote.costCents = cost;
    quote.foodCostPercent = totals.netCents > 0 ? Math.round((cost / totals.netCents) * 1000) / 10 : null;
  }
  return quote;
}

export async function getQuote(scope: CompanyScope, id: string, opts: { withCosts: boolean; today: string }): Promise<Quote> {
  return build(scope, await loadRow(scope, id), opts);
}

export async function listQuotes(scope: CompanyScope, opts: { today: string; status?: string | null }): Promise<QuoteListItem[]> {
  const rows = (await scope.selectFrom("quotes").selectAll().orderBy("updated_at", "desc").execute()) as QuoteRow[];
  const out: QuoteListItem[] = [];
  for (const r of rows) {
    const status = shownStatus(r.status, r.valid_until, opts.today);
    if (opts.status && opts.status !== status) continue;
    const q = await build(scope, r, { withCosts: false, today: opts.today });
    out.push({
      id: r.id,
      number: q.number,
      status,
      contactName: q.contact.business ? `${q.contact.name} (${q.contact.business})` : q.contact.name,
      title: r.title,
      eventDay: r.event_day,
      validUntil: r.valid_until,
      totalCents: q.totals.totalCents,
      updatedAt: r.updated_at,
    });
  }
  return out;
}

/** What a version keeps of who made the offer: the seller details as typed when it was sent. */
export type SellerCopy = { name: string | null } & Partial<Record<"address" | "vatNumber" | "email" | "phone" | "footer", string>>;

/** What the customer sees of a version: the words, the lines and the totals, and nothing about costs. Its keys are tested. */
export function snapshotOf(q: Quote, seller: SellerCopy): Record<string, unknown> {
  return {
    number: q.number,
    version: q.version,
    seller: seller.name
      ? {
          name: seller.name,
          address: seller.address ?? "",
          vatNumber: seller.vatNumber ?? "",
          email: seller.email ?? "",
          phone: seller.phone ?? "",
          footer: seller.footer ?? "",
        }
      : null,
    language: q.language,
    audience: q.audience,
    service: q.service,
    title: q.title,
    contact: { name: q.contact.name, business: q.contact.business, vatNumber: q.contact.vatNumber, address: q.contact.address },
    event: { day: q.eventDay, minute: q.eventMinute, guests: q.guests, address: q.eventAddress },
    validUntil: q.validUntil,
    note: q.note,
    lines: q.lines.map((l) => ({
      heading: l.heading,
      name: l.name,
      qty: l.qty,
      unitCents: l.unitCents,
      vatPercent: l.vatPercent,
      lineCents: l.lineCents,
      note: l.note,
    })),
    totals: { byRate: q.totals.byRate, netCents: q.totals.netCents, vatCents: q.totals.vatCents, totalCents: q.totals.totalCents },
    deposit: q.depositCents > 0 ? { percent: q.depositPercent, cents: q.depositCents } : null,
  };
}

/** Sends a quote: writes the next version (what the customer will see, with its fingerprint) and marks the quote sent. */
export async function sendQuote(
  scope: CompanyScope,
  id: string,
  by: { userId: string | null },
  seller: SellerCopy,
  today: string,
  now = Date.now(),
): Promise<{ version: number; hash: string }> {
  const row = await loadRow(scope, id);
  if (row.status !== "draft" && row.status !== "sent")
    throw new InputError("This quote was answered or closed. Make a copy to send a new one.");
  const q = await build(scope, row, { withCosts: false, today });
  if (q.lines.length === 0) throw new InputError("Add at least one line before sending.");
  if (q.totals.totalCents <= 0) throw new InputError("The total must be above zero before sending.");
  if (!q.validUntil) throw new InputError("Choose how long the offer is open.", "validUntil");
  if (q.validUntil < today) throw new InputError("The last day of the offer has passed. Choose a later day.", "validUntil");
  if (q.version > 0 && !q.changedSinceSent) throw new InputError(`Nothing changed since version ${q.version} was sent.`);
  const number = q.version + 1;
  const snapshot = JSON.stringify(snapshotOf({ ...q, version: number }, seller));
  const hash = createHash("sha256").update(snapshot).digest("hex");
  await scope
    .insertInto("quote_versions", { id: crypto.randomUUID(), quote_id: id, number, snapshot, hash, sent_by: by.userId, sent_at: now })
    .execute();
  await scope.updateTable("quotes").set({ status: "sent" }).where("id", "=", id).execute();
  return { version: number, hash };
}

export async function latestVersion(scope: CompanyScope, id: string) {
  return scope.selectFrom("quote_versions").selectAll().where("quote_id", "=", id).orderBy("number", "desc").executeTakeFirst();
}

/** Records the customer's answer to the latest version (said on the phone, or at the link in a later phase). */
export async function answerQuote(
  scope: CompanyScope,
  id: string,
  input: { answer?: unknown; name?: unknown; message?: unknown },
  by: { userId: string | null; source: "staff" | "link" },
  today: string,
  now = Date.now(),
): Promise<"accepted" | "declined"> {
  const row = await loadRow(scope, id);
  if (row.status !== "sent") throw new InputError("Only a quote that was sent can be answered.");
  const version = await latestVersion(scope, id);
  if (!version) throw new InputError("Send the quote first.");
  const answer = pick(input.answer, ["accepted", "declined"] as const, "Choose accepted or declined.", "answer");
  if (answer === "accepted" && row.valid_until && row.valid_until < today)
    throw new InputError(`This offer ended on ${row.valid_until}. Choose a later day and send it again.`);
  const contact = await getContact(scope, row.contact_id);
  const name = text(input.name, 120, "name", "name") ?? (answer === "declined" ? contact.name : null);
  if (!name) throw new InputError("Whose yes is this? Type the name.", "name");
  if (await scope.selectFrom("quote_answers").select("id").where("version_id", "=", version.id).executeTakeFirst())
    throw new InputError("This version was answered already.");
  await scope
    .insertInto("quote_answers", {
      id: crypto.randomUUID(),
      quote_id: id,
      version_id: version.id,
      answer,
      source: by.source,
      name,
      message: text(input.message, 1000, "message", "message"),
      recorded_by: by.userId,
      answered_at: now,
    })
    .execute();
  await scope.updateTable("quotes").set({ status: answer, updated_at: row.updated_at }).where("id", "=", id).execute();
  return answer;
}

export async function withdrawQuote(scope: CompanyScope, id: string): Promise<void> {
  const row = await loadRow(scope, id);
  if (row.status !== "sent") throw new InputError("Only a quote that was sent can be withdrawn.");
  await scope.updateTable("quotes").set({ status: "withdrawn" }).where("id", "=", id).execute();
}
export async function finishQuote(scope: CompanyScope, id: string): Promise<void> {
  const row = await loadRow(scope, id);
  if (row.status !== "accepted") throw new InputError("Only an accepted quote can be marked done.");
  await scope.updateTable("quotes").set({ status: "done" }).where("id", "=", id).execute();
}
/** A draft that was never sent can go; anything sent is kept. */
export async function deleteQuote(scope: CompanyScope, id: string): Promise<void> {
  const row = await loadRow(scope, id);
  if (row.status !== "draft" || (await latestVersion(scope, id)))
    throw new InputError("A quote that was sent is kept. Withdraw it instead.");
  await scope.deleteFrom("quote_links").where("quote_id", "=", id).execute();
  await scope.deleteFrom("quote_lines").where("quote_id", "=", id).execute();
  await scope.deleteFrom("quotes").where("id", "=", id).execute();
}
/** A new draft with the same contact, event and lines. */
export async function copyQuote(
  scope: CompanyScope,
  id: string,
  by: { userId: string | null },
  dishes: DishLookup,
  today: string,
  now = Date.now(),
): Promise<string> {
  const q = await getQuote(scope, id, { withCosts: true, today });
  return saveQuote(
    scope,
    {
      contactId: q.contact.id,
      siteId: q.siteId,
      language: q.language,
      audience: q.audience,
      service: q.service,
      title: q.title,
      eventDay: q.eventDay,
      eventMinute: q.eventMinute,
      guests: q.guests,
      eventAddress: q.eventAddress,
      validUntil: addDays(today, VALID_DAYS),
      note: q.note,
      depositPercent: q.depositPercent,
      depositCents: q.depositAmountCents,
      depositDue: q.depositDue,
      restDue: q.restDue,
      lines: q.lines.map((l) => ({
        kind: l.kind,
        heading: l.heading,
        menuItemId: l.menuItemId,
        name: l.name,
        qty: l.qty,
        unitCents: l.unitCents,
        vatPercent: l.vatPercent,
        note: l.note,
      })),
    },
    by,
    dishes,
    undefined,
    now,
  );
}

/**
 * Remembers an invoice made from an accepted quote: `deposit` for the deposit, `rest` for the rest (or for the whole price when no deposit
 * was asked). The invoices are the books' own; only their ids are kept here, one of each kind.
 */
export async function markInvoiced(scope: CompanyScope, id: string, kind: "deposit" | "rest", saleId: string): Promise<void> {
  const row = await loadRow(scope, id);
  if (row.status !== "accepted" && row.status !== "done") throw new InputError("Only a quote the customer accepted can be invoiced.");
  if (kind === "deposit" ? row.deposit_sale_id : row.sale_id) throw new InputError("That invoice was made already.");
  await scope
    .updateTable("quotes")
    .set(kind === "deposit" ? { deposit_sale_id: saleId } : { sale_id: saleId })
    .where("id", "=", id)
    .execute();
}

/**
 * Remembers what an accepted quote was turned into. Once: a second press is refused, so the same quote never makes its work twice
 * (the plans and orders themselves can be changed or removed on their own).
 */
export async function markWork(scope: CompanyScope, id: string, made: { planIds: string[]; work: QuoteWork }): Promise<void> {
  const row = await loadRow(scope, id);
  if (row.status !== "accepted") throw new InputError("Only a quote the customer accepted can be turned into work.");
  if (row.plan_ids || row.work) throw new InputError("This quote was turned into work already.");
  await scope
    .updateTable("quotes")
    .set({ plan_ids: JSON.stringify(made.planIds), work: JSON.stringify(made.work), updated_at: row.updated_at })
    .where("id", "=", id)
    .execute();
}

/**
 * Sets the payment terms of an accepted quote, for the dialogue that turns it into a job: the deposit (a percentage or an amount) and the
 * day each invoice must be paid before. The deposit can change until its invoice is made, a pay-before day until its own invoice is made.
 * What the customer accepted stays as it was sent (the versions are never changed).
 */
export async function setTerms(
  scope: CompanyScope,
  id: string,
  input: { depositPercent?: unknown; depositCents?: unknown; depositDue?: unknown; restDue?: unknown },
): Promise<void> {
  const row = await loadRow(scope, id);
  if (row.status !== "accepted" && row.status !== "done") throw new InputError("Only a quote the customer accepted has terms to set.");
  const t = cleanTerms(input);
  const depositChanged = t.deposit_percent !== row.deposit_percent || t.deposit_cents !== row.deposit_cents;
  if (depositChanged && row.deposit_sale_id)
    throw new InputError("The deposit invoice was made already: its deposit can't change.", "depositPercent");
  if (t.deposit_due !== row.deposit_due && row.deposit_sale_id) throw new InputError("The deposit invoice was made already.", "depositDue");
  if (t.rest_due !== row.rest_due && row.sale_id) throw new InputError("The invoice for the rest was made already.", "restDue");
  await scope.updateTable("quotes").set(t).where("id", "=", id).execute();
}
