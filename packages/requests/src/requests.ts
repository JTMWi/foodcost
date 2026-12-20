import { InputError, UNIT_NAMES, type CompanyScope } from "@foodcost/db";

/*
 * Price requests to suppliers (ADR 0039, phase R1). One list of ingredients and quantities goes to several suppliers, who answer
 * with prices. A request is paperwork only: it moves no stock, makes no order and changes no price. It is written with plain
 * statements (no change history). Ingredient and supplier ids are plain data: a line keeps the words as written and a supplier row
 * keeps the name, so archiving either leaves the request readable.
 */
export const REQUEST_STATUSES = ["draft", "sent", "closed", "cancelled"] as const;
export const SUPPLIER_STATUSES = ["not_sent", "sent", "answered", "declined", "no_answer"] as const;
export const SEND_WAYS = ["print", "copied", "mailto"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export type SupplierStatus = (typeof SUPPLIER_STATUSES)[number];
export type SendWay = (typeof SEND_WAYS)[number];
export const LINES_MAX = 100;
export const SUPPLIERS_MAX = 20;
export const QTY_MAX = 10_000_000;

export interface RequestLineInput {
  id?: unknown;
  ingredientId?: unknown;
  name?: unknown;
  qty?: unknown;
  unit?: unknown;
  packNote?: unknown;
  note?: unknown;
}
export interface RequestInput {
  siteId?: unknown;
  title?: unknown;
  neededBy?: unknown;
  replyBy?: unknown;
  note?: unknown;
  lines?: unknown;
  vendorIds?: unknown;
}
export interface RequestLine {
  id: string;
  ingredientId: string | null;
  name: string;
  qty: number;
  unit: string;
  packNote: string | null;
  note: string | null;
}
export interface RequestSupplier {
  vendorId: string;
  name: string;
  status: SupplierStatus;
  sentAt: number | null;
  sentHow: SendWay | null;
  note: string | null;
  /** From the supplier's own record, for sending: where mail goes, never a price. */
  email: string | null;
}
export interface PriceRequest {
  id: string;
  number: string;
  status: RequestStatus;
  siteId: string;
  title: string;
  neededBy: string | null;
  replyBy: string | null;
  note: string | null;
  /** When draft orders were made from the answers, and when the quoted prices were put on the price list; null until then. */
  ordersMadeAt: number | null;
  pricesUsedAt: number | null;
  lines: RequestLine[];
  suppliers: RequestSupplier[];
  createdAt: number;
  updatedAt: number;
}
export interface RequestListItem {
  id: string;
  number: string;
  status: RequestStatus;
  title: string;
  replyBy: string | null;
  lines: number;
  suppliers: number;
  answered: number;
  updatedAt: number;
}

const pad = (n: number) => String(n).padStart(4, "0");
export const numberLabel = (year: number, n: number) => `PR${year}-${pad(n)}`;
const isIsoDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

function text(raw: unknown, max: number, field: string, what: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") throw new InputError(`Type the ${what} as text.`, field);
  const t = raw.trim().replace(/[ \t]+/g, " ");
  if (!t) return null;
  if (t.length > max) throw new InputError(`Keep the ${what} under ${max} characters.`, field);
  return t;
}
function day(raw: unknown, field: string, what: string): string | null {
  if (raw === undefined || raw === null || raw === "") return null;
  if (!isIsoDay(raw)) throw new InputError(`Choose the ${what}.`, field);
  return raw;
}

type Row = {
  id: string;
  year: number;
  number: number;
  status: string;
  site_id: string;
  title: string;
  needed_by: string | null;
  reply_by: string | null;
  note: string | null;
  created_at: number;
  updated_at: number;
  orders_made_at: number | null;
  prices_used_at: number | null;
};

async function loadRow(scope: CompanyScope, id: string): Promise<Row> {
  const r = await scope.selectFrom("price_requests").selectAll().where("id", "=", id).executeTakeFirst();
  if (!r) throw new InputError("That request is gone.");
  return r as Row;
}

/** Makes a request, or changes one: while it is a draft everything, once sent only the title, the dates and the note. */
export async function saveRequest(
  scope: CompanyScope,
  input: RequestInput,
  by: { userId: string | null },
  id?: string,
  now = Date.now(),
): Promise<string> {
  const old = id ? await loadRow(scope, id) : null;
  if (old && old.status !== "draft" && old.status !== "sent") throw new InputError("This request is closed. Make a copy to change it.");
  const title = text(input.title, 120, "title", "title");
  if (!title) throw new InputError("Give the request a title, so you can find it again.", "title");
  const header = {
    title,
    needed_by: day(input.neededBy, "neededBy", "day the goods are needed"),
    reply_by: day(input.replyBy, "replyBy", "day an answer is wanted by"),
    note: text(input.note, 2000, "note", "note"),
    updated_at: now,
  };
  const listOnly = old && old.status === "sent";

  let lines: ReturnType<typeof cleanLines> = [];
  let vendors: { id: string; name: string }[] = [];
  let siteId = old?.site_id ?? "";
  if (!listOnly) {
    if (typeof input.siteId === "string") {
      const site = await scope.selectFrom("sites").select("id").where("id", "=", input.siteId).executeTakeFirst();
      if (!site) throw new InputError("Choose the site.", "siteId");
      siteId = site.id;
    } else if (!old) throw new InputError("Choose the site.", "siteId");
    lines = cleanLines(input.lines);
    if (!lines.length) throw new InputError("Add at least one ingredient to ask for.", "lines");
    const names = await ingredientNames(
      scope,
      lines.map((l) => l.ingredientId),
    );
    lines = lines.map((l, i) => {
      if (l.ingredientId && !names.has(l.ingredientId)) throw new InputError("That ingredient is gone.", `lines.${i}.ingredientId`);
      const name = l.name || (l.ingredientId ? names.get(l.ingredientId) : "") || "";
      if (!name) throw new InputError("Say which ingredient this line asks for.", `lines.${i}.name`);
      return { ...l, name };
    });
    vendors = await chosenVendors(scope, input.vendorIds);
  }

  const requestId = old?.id ?? crypto.randomUUID();
  if (!old) {
    const year = new Date(now).getUTCFullYear();
    const last = await scope
      .selectFrom("price_requests")
      .select((eb) => eb.fn.max("number").as("n"))
      .where("year", "=", year)
      .executeTakeFirst();
    await scope
      .insertInto("price_requests", {
        id: requestId,
        year,
        number: Number(last?.n ?? 0) + 1,
        status: "draft",
        site_id: siteId,
        created_by: by.userId,
        created_at: now,
        ...header,
      })
      .execute();
  } else
    await scope
      .updateTable("price_requests")
      .set({ ...header, site_id: siteId })
      .where("id", "=", requestId)
      .execute();
  if (listOnly) return requestId;

  // Only the lines that changed are written.
  const before = new Map(
    (await scope.selectFrom("price_request_lines").selectAll().where("request_id", "=", requestId).execute()).map((r) => [r.id, r]),
  );
  const keep = new Set<string>();
  for (const [position, l] of lines.entries()) {
    const row = {
      position,
      ingredient_id: l.ingredientId,
      name: l.name,
      qty: l.qty,
      unit: l.unit,
      pack_note: l.packNote,
      note: l.note,
    };
    const was = l.id ? before.get(l.id) : undefined;
    if (was) {
      keep.add(was.id);
      const same = (Object.keys(row) as (keyof typeof row)[]).every((k) => was[k] === row[k]);
      if (!same) await scope.updateTable("price_request_lines").set(row).where("id", "=", was.id).execute();
    } else await scope.insertInto("price_request_lines", { id: crypto.randomUUID(), request_id: requestId, ...row }).execute();
  }
  const gone = [...before.keys()].filter((k) => !keep.has(k));
  if (gone.length) await scope.deleteFrom("price_request_lines").where("id", "in", gone).execute();

  // The suppliers: new ones are added as not sent, ones taken off the list go, the rest are left as they are.
  const have = new Map(
    (await scope.selectFrom("price_request_suppliers").selectAll().where("request_id", "=", requestId).execute()).map((r) => [
      r.vendor_id,
      r,
    ]),
  );
  for (const v of vendors)
    if (!have.has(v.id))
      await scope
        .insertInto("price_request_suppliers", {
          id: crypto.randomUUID(),
          request_id: requestId,
          vendor_id: v.id,
          vendor_name: v.name,
          status: "not_sent",
          sent_at: null,
          sent_how: null,
          note: null,
          delivery_cost_cents: null,
          min_order_cents: null,
          free_delivery_cents: null,
          days_to_pay: null,
          valid_until: null,
        })
        .execute();
  const chosen = new Set(vendors.map((v) => v.id));
  const dropped = [...have.values()].filter((r) => !chosen.has(r.vendor_id)).map((r) => r.id);
  if (dropped.length) await scope.deleteFrom("price_request_suppliers").where("id", "in", dropped).execute();
  return requestId;
}

function cleanLines(raw: unknown) {
  if (!Array.isArray(raw)) throw new InputError("Add at least one ingredient to ask for.", "lines");
  if (raw.length > LINES_MAX) throw new InputError(`A request has at most ${LINES_MAX} lines.`, "lines");
  return raw.map((x, i) => {
    const o = (x ?? {}) as RequestLineInput;
    const f = (k: string) => `lines.${i}.${k}`;
    const qty = o.qty;
    if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > QTY_MAX)
      throw new InputError("The quantity is a number above 0.", f("qty"));
    const unit = typeof o.unit === "string" ? o.unit : "";
    if (!(UNIT_NAMES as readonly string[]).includes(unit)) throw new InputError("Choose the unit.", f("unit"));
    return {
      id: typeof o.id === "string" && o.id ? o.id : null,
      ingredientId: typeof o.ingredientId === "string" && o.ingredientId ? o.ingredientId : null,
      name: text(o.name, 200, f("name"), "name") ?? "",
      qty,
      unit,
      packNote: text(o.packNote, 120, f("packNote"), "pack size"),
      note: text(o.note, 200, f("note"), "note"),
    };
  });
}

async function ingredientNames(scope: CompanyScope, ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const rows = await scope.selectFrom("ingredients").select(["id", "name"]).where("id", "in", wanted).execute();
  return new Map(rows.map((r) => [r.id, r.name]));
}

async function chosenVendors(scope: CompanyScope, raw: unknown): Promise<{ id: string; name: string }[]> {
  if (!Array.isArray(raw) || raw.length === 0) throw new InputError("Choose at least one supplier to ask.", "vendorIds");
  const ids = [...new Set(raw.filter((x): x is string => typeof x === "string" && !!x))];
  if (ids.length !== new Set(raw).size || ids.length > SUPPLIERS_MAX)
    throw new InputError(`Choose from 1 to ${SUPPLIERS_MAX} suppliers.`, "vendorIds");
  const rows = await scope.selectFrom("vendors").select(["id", "name", "archived_at"]).where("id", "in", ids).execute();
  if (rows.length !== ids.length || rows.some((r) => r.archived_at != null))
    throw new InputError("One of those suppliers is gone.", "vendorIds");
  const order = new Map(ids.map((x, i) => [x, i]));
  return rows.map((r) => ({ id: r.id, name: r.name })).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
}

async function build(scope: CompanyScope, r: Row): Promise<PriceRequest> {
  const lines = await scope.selectFrom("price_request_lines").selectAll().where("request_id", "=", r.id).orderBy("position").execute();
  const sups = await scope.selectFrom("price_request_suppliers").selectAll().where("request_id", "=", r.id).execute();
  const emails = sups.length
    ? new Map(
        (
          await scope
            .selectFrom("vendors")
            .select(["id", "order_email"])
            .where(
              "id",
              "in",
              sups.map((s) => s.vendor_id),
            )
            .execute()
        ).map((v) => [v.id, v.order_email]),
      )
    : new Map<string, string | null>();
  return {
    id: r.id,
    number: numberLabel(r.year, r.number),
    status: r.status as RequestStatus,
    siteId: r.site_id,
    title: r.title,
    neededBy: r.needed_by,
    replyBy: r.reply_by,
    note: r.note,
    ordersMadeAt: r.orders_made_at == null ? null : Number(r.orders_made_at),
    pricesUsedAt: r.prices_used_at == null ? null : Number(r.prices_used_at),
    lines: lines.map((l) => ({
      id: l.id,
      ingredientId: l.ingredient_id,
      name: l.name,
      qty: l.qty,
      unit: l.unit,
      packNote: l.pack_note,
      note: l.note,
    })),
    suppliers: sups
      .sort((a, b) => a.vendor_name.localeCompare(b.vendor_name))
      .map((s) => ({
        vendorId: s.vendor_id,
        name: s.vendor_name,
        status: s.status as SupplierStatus,
        sentAt: s.sent_at,
        sentHow: s.sent_how as SendWay | null,
        note: s.note,
        email: emails.get(s.vendor_id) ?? null,
      })),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function getRequest(scope: CompanyScope, id: string): Promise<PriceRequest> {
  return build(scope, await loadRow(scope, id));
}

export async function listRequests(scope: CompanyScope, f: { status?: string } = {}): Promise<RequestListItem[]> {
  let q = scope.selectFrom("price_requests").selectAll();
  if (f.status && (REQUEST_STATUSES as readonly string[]).includes(f.status)) q = q.where("status", "=", f.status as RequestStatus);
  const rows = await q.orderBy("updated_at", "desc").limit(500).execute();
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const lines = await scope.selectFrom("price_request_lines").select("request_id").where("request_id", "in", ids).execute();
  const sups = await scope.selectFrom("price_request_suppliers").select(["request_id", "status"]).where("request_id", "in", ids).execute();
  return rows.map((r) => ({
    id: r.id,
    number: numberLabel(r.year, r.number),
    status: r.status as RequestStatus,
    title: r.title,
    replyBy: r.reply_by,
    lines: lines.filter((l) => l.request_id === r.id).length,
    suppliers: sups.filter((s) => s.request_id === r.id).length,
    answered: sups.filter((s) => s.request_id === r.id && s.status === "answered").length,
    updatedAt: r.updated_at,
  }));
}

/** Marks the chosen suppliers as asked (by print, copy or mail link), and the request as sent. Nothing leaves the system from here. */
export async function markSent(scope: CompanyScope, id: string, vendorIds: unknown, how: unknown, now = Date.now()): Promise<void> {
  const r = await loadRow(scope, id);
  if (r.status !== "draft" && r.status !== "sent") throw new InputError("This request is closed. Make a copy to ask again.");
  if (typeof how !== "string" || !(SEND_WAYS as readonly string[]).includes(how)) throw new InputError("Choose how it was sent.", "how");
  if (!Array.isArray(vendorIds) || !vendorIds.length) throw new InputError("Choose the suppliers it was sent to.", "vendorIds");
  const lines = await scope.selectFrom("price_request_lines").select("id").where("request_id", "=", id).execute();
  if (!lines.length) throw new InputError("Add at least one ingredient first.", "lines");
  const sups = await scope.selectFrom("price_request_suppliers").selectAll().where("request_id", "=", id).execute();
  const picked = sups.filter((s) => vendorIds.includes(s.vendor_id));
  if (picked.length !== new Set(vendorIds).size) throw new InputError("One of those suppliers is not on this request.", "vendorIds");
  for (const s of picked)
    await scope
      .updateTable("price_request_suppliers")
      .set({ status: s.status === "not_sent" ? "sent" : s.status, sent_at: now, sent_how: how as SendWay })
      .where("id", "=", s.id)
      .execute();
  await scope.updateTable("price_requests").set({ status: "sent", updated_at: now }).where("id", "=", id).execute();
}

/** What became of one supplier's answer: answered, declined, no answer, or asked again. */
export async function setSupplierStatus(
  scope: CompanyScope,
  id: string,
  vendorId: string,
  input: { status?: unknown; note?: unknown },
  now = Date.now(),
): Promise<void> {
  const r = await loadRow(scope, id);
  if (r.status !== "sent") throw new InputError("Mark a supplier's answer after the request was sent, and before it is closed.");
  const status = input.status;
  if (typeof status !== "string" || !(SUPPLIER_STATUSES as readonly string[]).includes(status) || status === "not_sent")
    throw new InputError("Choose what became of it.", "status");
  const s = await scope
    .selectFrom("price_request_suppliers")
    .select("id")
    .where("request_id", "=", id)
    .where("vendor_id", "=", vendorId)
    .executeTakeFirst();
  if (!s) throw new InputError("That supplier is not on this request.", "vendorId");
  await scope
    .updateTable("price_request_suppliers")
    .set({ status: status as SupplierStatus, note: text(input.note, 300, "note", "note") })
    .where("id", "=", s.id)
    .execute();
  await scope.updateTable("price_requests").set({ updated_at: now }).where("id", "=", id).execute();
}

export async function closeRequest(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const r = await loadRow(scope, id);
  if (r.status !== "sent") throw new InputError("Only a request that was sent can be closed.");
  await scope.updateTable("price_requests").set({ status: "closed", updated_at: now }).where("id", "=", id).execute();
}

export async function cancelRequest(scope: CompanyScope, id: string, now = Date.now()): Promise<void> {
  const r = await loadRow(scope, id);
  if (r.status !== "draft" && r.status !== "sent") throw new InputError("This request is closed already.");
  await scope.updateTable("price_requests").set({ status: "cancelled", updated_at: now }).where("id", "=", id).execute();
}

/** Only a draft that was never sent can be deleted; anything else is kept as a record and cancelled or closed instead. */
export async function deleteRequest(scope: CompanyScope, id: string): Promise<void> {
  const r = await loadRow(scope, id);
  if (r.status !== "draft") throw new InputError("Only a draft can be deleted. Cancel a request that was sent.");
  await scope.deleteFrom("price_requests").where("id", "=", id).execute();
}

/** A new draft with the same lines and suppliers, to ask again. */
export async function copyRequest(scope: CompanyScope, id: string, by: { userId: string | null }, now = Date.now()): Promise<string> {
  const r = await build(scope, await loadRow(scope, id));
  return saveRequest(
    scope,
    {
      siteId: r.siteId,
      title: r.title,
      neededBy: r.neededBy,
      replyBy: null,
      note: r.note,
      lines: r.lines.map((l) => ({
        ingredientId: l.ingredientId,
        name: l.name,
        qty: l.qty,
        unit: l.unit,
        packNote: l.packNote,
        note: l.note,
      })),
      vendorIds: r.suppliers.map((s) => s.vendorId),
    },
    by,
    undefined,
    now,
  );
}
