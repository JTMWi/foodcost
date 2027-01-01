import { useCallback, useEffect, useState } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  LinkLine,
  Notice,
  parseDecimal,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextAreaField,
  TextField,
  textsOf,
  useRecord,
} from "@foodcost/ui";
import { api, ApiError, PERIODS, type Asset, type Block, type Calendar, type Kind, type Per, type Site } from "../api.ts";
import en from "../locales/en/items.json";
import { momentOf, shortMoment } from "./times.ts";

const t = textsOf("rentout", en);
const periodName = (p: Per) =>
  p === "hour"
    ? t("items.period.hour")
    : p === "day"
      ? t("items.period.day")
      : p === "weekend"
        ? t("items.period.weekend")
        : t("items.period.week");
const euros = (cents: number | null | undefined) => (cents === null || cents === undefined ? "" : String(cents / 100));
const cents = (text: string): number | null | undefined => {
  if (text.trim() === "") return null;
  const n = parseDecimal(text);
  return n === null ? undefined : Math.round(n * 100);
};

/** The list of items. */
export function Items({ mayWrite }: { mayWrite: boolean }) {
  const [archived, setArchived] = useState(false);
  const [items, setItems] = useState<Asset[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Asset[]>(`/rental/assets${archived ? "?archived=1" : ""}`).then(setItems, (e: unknown) =>
      setError(e instanceof Error ? e.message : ""),
    );
  }, [archived]);
  return (
    <>
      <ScreenHeader
        title={t("items.title")}
        actionMenu={mayWrite ? <Button onClick={() => (window.location.hash = "items/new")}>{t("items.add")}</Button> : undefined}
      />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {items && items.length === 0 ? <EmptyState>{t("items.empty")}</EmptyState> : null}
        {items?.map((a) => (
          <LinkLine
            key={a.id}
            href={`#items/${a.id}`}
            label={a.name}
            value=""
            sub={[
              a.category,
              a.kind === "single" ? t("items.single") : t("items.quantity", { count: a.quantity }),
              a.archivedAt ? t("items.archivedMark") : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          />
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => setArchived((a) => !a)}>
            {archived ? t("items.hideArchived") : t("items.showArchived")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** One item: its form, the days it is free and what is taken out of use. `id` null makes a new one. */
export function Item({ id, mayWrite, mayPrice }: { id: string | null; mayWrite: boolean; mayPrice: boolean }) {
  const record = useRecord<{ asset: Asset | null; sites: Site[] }>(
    () =>
      Promise.all([id ? api<Asset>(`/rental/assets/${id}`) : Promise.resolve(null), api<Site[]>("/kitchen/sites")]).then(
        ([asset, sites]) => ({ asset, sites }),
      ),
    id ?? "new",
  );
  return (
    <>
      <ScreenHeader
        kicker={t("items.title")}
        title={id ? t("items.edit") : t("items.add")}
        action={<a href="#items">{t("items.back")}</a>}
      />
      <Body>
        <RecordGate record={record}>
          {(v) => (v ? <ItemForm asset={v.asset} sites={v.sites} mayWrite={mayWrite} mayPrice={mayPrice} /> : null)}
        </RecordGate>
      </Body>
    </>
  );
}

function ItemForm({ asset, sites, mayWrite, mayPrice }: { asset: Asset | null; sites: Site[]; mayWrite: boolean; mayPrice: boolean }) {
  const [name, setName] = useState(asset?.name ?? "");
  const [category, setCategory] = useState(asset?.category ?? "");
  const [kind, setKind] = useState<Kind>(asset?.kind ?? "single");
  const [quantity, setQuantity] = useState(String(asset?.quantity ?? 1));
  const [siteId, setSiteId] = useState(asset?.siteId ?? sites[0]?.id ?? "");
  const [buffer, setBuffer] = useState(String(asset?.bufferMinutes ?? 0));
  const [serial, setSerial] = useState(asset?.serialNumber ?? "");
  const [note, setNote] = useState(asset?.note ?? "");
  const [bought, setBought] = useState(euros(asset?.purchaseValueCents));
  const [replace, setReplace] = useState(euros(asset?.replacementValueCents));
  const [rates, setRates] = useState<Record<Per, string>>(() => {
    const r = {} as Record<Per, string>;
    for (const p of PERIODS) r[p] = euros(asset?.rates?.find((x) => x.per === p)?.priceCents);
    return r;
  });
  const [error, setError] = useState<{ message: string; field: string | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const at = (f: string) => (error?.field === f ? error.message : null);
  const isNew = asset === null;

  async function save() {
    setError(null);
    setSaved(false);
    const body: Record<string, unknown> = {
      siteId,
      name,
      category,
      kind,
      quantity: kind === "single" ? 1 : Number(quantity),
      bufferMinutes: Number(buffer),
      serialNumber: serial,
      note,
    };
    if (mayPrice) {
      const list: { per: Per; priceCents: number; minPeriods: number }[] = [];
      for (const p of PERIODS) {
        const c = cents(rates[p]);
        if (c === undefined) return setError({ message: t("items.rateHint", { period: periodName(p) }), field: `rate.${p}` });
        if (c !== null) list.push({ per: p, priceCents: c, minPeriods: 1 });
      }
      body.rates = list;
      for (const [key, text] of [
        ["purchaseValueCents", bought],
        ["replacementValueCents", replace],
      ] as const) {
        const c = cents(text);
        if (c === undefined) return setError({ message: t("items.rateHint", { period: "" }), field: key });
        body[key] = c;
      }
    }
    try {
      if (isNew) {
        const made = await api<{ id: string }>("/rental/assets", { method: "POST", body });
        window.location.hash = `items/${made.id}`;
      } else {
        await api(`/rental/assets/${asset.id}`, { method: "PUT", body });
        setSaved(true);
      }
    } catch (e) {
      setError({ message: e instanceof Error ? e.message : "", field: (e as { field?: string }).field ?? null });
    }
  }

  return (
    <>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextField label={t("items.name")} value={name} onChange={setName} error={at("name")} />
        <TextField label={t("items.category")} value={category} onChange={setCategory} error={at("category")} />
        <SelectField<Kind>
          label={t("items.kind")}
          value={kind}
          onChange={setKind}
          options={[
            { value: "single", label: t("items.kindSingle") },
            { value: "quantity", label: t("items.kindQuantity") },
          ]}
        />
        {kind === "quantity" ? (
          <TextField label={t("items.howMany")} type="number" value={quantity} onChange={setQuantity} error={at("quantity")} />
        ) : null}
        {sites.length === 0 ? (
          <Notice tone="error">{t("items.noSite")}</Notice>
        ) : (
          <SelectField
            label={t("items.site")}
            value={siteId}
            onChange={setSiteId}
            options={sites.map((s) => ({ value: s.id, label: s.name }))}
            error={at("siteId")}
          />
        )}
        <TextField
          label={t("items.buffer")}
          type="number"
          value={buffer}
          onChange={setBuffer}
          hint={t("items.bufferHint")}
          error={at("bufferMinutes")}
        />
        <TextField label={t("items.serial")} value={serial} onChange={setSerial} error={at("serialNumber")} />
        <TextAreaField label={t("items.note")} value={note} onChange={setNote} error={at("note")} />
        {mayPrice ? (
          <>
            <h2 className="fc-h2">{t("items.prices")}</h2>
            {PERIODS.map((p) => (
              <TextField
                key={p}
                label={t("items.rate", { period: periodName(p) })}
                inputMode="decimal"
                value={rates[p]}
                onChange={(v) => setRates((r) => ({ ...r, [p]: v }))}
                hint={t("items.rateHint", { period: periodName(p) })}
                error={at(`rate.${p}`) ?? at(`rates.${PERIODS.indexOf(p)}.priceCents`)}
              />
            ))}
            <TextField
              label={t("items.purchaseValue")}
              inputMode="decimal"
              value={bought}
              onChange={setBought}
              error={at("purchaseValueCents")}
            />
            <TextField
              label={t("items.replacementValue")}
              inputMode="decimal"
              value={replace}
              onChange={setReplace}
              error={at("replacementValueCents")}
            />
          </>
        ) : null}
        {error && !error.field ? <Notice tone="error">{error.message}</Notice> : null}
        {saved ? <Notice toast>{t("items.saved")}</Notice> : null}
        {mayWrite ? (
          <Actions>
            <Button type="submit">{t("items.save")}</Button>
          </Actions>
        ) : null}
      </form>
      {asset ? <ItemUpkeep asset={asset} mayWrite={mayWrite} /> : null}
    </>
  );
}

/** What follows once the item exists: the days it is free, what is out of use, and putting it away. */
function ItemUpkeep({ asset, mayWrite }: { asset: Asset; mayWrite: boolean }) {
  const [calendar, setCalendar] = useState<Calendar | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fromDay, setFromDay] = useState("");
  const [fromTime, setFromTime] = useState("00:00");
  const [toDay, setToDay] = useState("");
  const [toTime, setToTime] = useState("23:59");
  const [qty, setQty] = useState("1");
  const [reason, setReason] = useState("");
  const [sure, setSure] = useState(false);

  const load = useCallback(async () => {
    const today = new Date();
    const first = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
    try {
      const [c, b] = await Promise.all([
        api<Calendar>(`/rental/assets/${asset.id}/calendar?from=${first}&days=14`),
        api<Block[]>(`/rental/assets/${asset.id}/blocks`),
      ]);
      setCalendar(c);
      setBlocks(b);
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    }
  }, [asset.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, after?: () => void) => {
    setError(null);
    try {
      await fn();
      after?.();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "");
    }
  };

  return (
    <>
      <h2 className="fc-h2">{t("items.calendar")}</h2>
      {calendar ? (
        <ul className="fc-lines">
          {calendar.days.map((d) => (
            <li key={d.day}>{t("items.calendarDay", { day: d.day, free: d.free, total: calendar.total })}</li>
          ))}
        </ul>
      ) : null}
      <h2 className="fc-h2">{t("items.blocks")}</h2>
      {blocks.length === 0 ? <EmptyState>{t("items.noBlocks")}</EmptyState> : null}
      <ul className="fc-lines">
        {blocks.map((b) => (
          <li key={b.id}>
            {b.reason
              ? t("items.blockWithReason", { from: shortMoment(b.from), to: shortMoment(b.to), qty: b.qty, reason: b.reason })
              : t("items.blockLine", { from: shortMoment(b.from), to: shortMoment(b.to), qty: b.qty })}
            {mayWrite ? (
              <Button variant="secondary" onClick={() => void run(() => api(`/rental/blocks/${b.id}`, { method: "DELETE" }), load)}>
                {t("items.blockRemove")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {mayWrite ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const from = momentOf(fromDay, fromTime);
            const to = momentOf(toDay, toTime);
            void run(
              () => api(`/rental/assets/${asset.id}/blocks`, { method: "POST", body: { from, to, qty: Number(qty), reason } }),
              () => {
                setReason("");
                void load();
              },
            );
          }}
        >
          <TextField label={t("items.blockFrom")} type="date" value={fromDay} onChange={setFromDay} />
          <TextField label={t("items.blockFromTime")} type="time" value={fromTime} onChange={setFromTime} />
          <TextField label={t("items.blockTo")} type="date" value={toDay} onChange={setToDay} />
          <TextField label={t("items.blockToTime")} type="time" value={toTime} onChange={setToTime} />
          {asset.kind === "quantity" ? <TextField label={t("items.blockQty")} type="number" value={qty} onChange={setQty} /> : null}
          <TextField label={t("items.blockReason")} value={reason} onChange={setReason} />
          <Actions>
            <Button type="submit" variant="secondary">
              {t("items.blockAdd")}
            </Button>
          </Actions>
        </form>
      ) : null}
      {error ? <Notice tone="error">{error}</Notice> : null}
      {mayWrite ? (
        <Actions>
          <Button
            variant="secondary"
            onClick={() =>
              void run(
                () => api(`/rental/assets/${asset.id}/${asset.archivedAt ? "restore" : "archive"}`, { method: "POST", body: {} }),
                () => (window.location.hash = "items"),
              )
            }
          >
            {asset.archivedAt ? t("items.restore") : t("items.archive")}
          </Button>
          <Button
            variant="secondary"
            onClick={() => {
              if (!sure) return setSure(true);
              void run(
                () => api(`/rental/assets/${asset.id}`, { method: "DELETE" }),
                () => (window.location.hash = "items"),
              );
            }}
          >
            {sure ? t("items.deleteSure") : t("items.delete")}
          </Button>
        </Actions>
      ) : null}
    </>
  );
}
