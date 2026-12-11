import { useEffect, useState } from "react";
import { Actions, Body, Button, FilterChips, Notice, ScreenHeader, SelectField, Stepper, TextField } from "@foodcost/ui";
import { BarcodeInput } from "@foodcost/ui/scanner";
import { api, ApiError, type Barcode, type StockView } from "../api.ts";
import type { Company } from "../App.tsx";
import { packsAndLoose, plural, qty } from "../format.ts";
import { cached, keep } from "../offline.ts";

export type MoveKind = "received" | "moved" | "wasted";
const TITLE: Record<MoveKind, string> = { received: "A delivery came in", moved: "Move stock", wasted: "Throw away" };
const core = (code: string) => code.trim().replace(/^0+/, "");

/**
 * One form for the three ways stock moves by hand: a delivery put away, stock
 * moved from one place to another, and stock thrown away (with a reason).
 * These need signal: they change what the next person sees straight away.
 */
export function Movement({
  kind,
  itemId,
  company,
  go,
}: {
  kind: MoveKind;
  itemId?: string | undefined;
  company: Company;
  go: (path: string) => void;
}) {
  const [stock, setStock] = useState<StockView | null>(() => cached(company.id, "stock"));
  const [barcodes, setBarcodes] = useState<Barcode[]>(() => cached(company.id, "barcodes") ?? []);
  const [reasons, setReasons] = useState<string[]>(() => cached(company.id, "wasteReasons") ?? []);
  const [item, setItem] = useState(itemId ?? "");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [packs, setPacks] = useState(0);
  const [loose, setLoose] = useState(0);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<StockView>("/kitchen/stock").then(
      (v) => {
        setStock(v);
        keep(company.id, "stock", v);
      },
      () => {},
    );
    if (kind === "wasted")
      api<string[]>("/kitchen/stock/waste-reasons").then(
        (r) => {
          setReasons(r);
          keep(company.id, "wasteReasons", r);
        },
        () => {},
      );
    api<Barcode[]>("/kitchen/barcodes").then(
      (b) => {
        const slim = b.map(({ code, ingredientId, ingredient }) => ({ code, ingredientId, ingredient }));
        setBarcodes(slim);
        keep(company.id, "barcodes", slim);
      },
      () => {},
    );
  }, [company.id, kind]);

  const it = stock?.items.find((i) => i.id === item);
  const locations = stock?.locations ?? [];
  const kept = it ? locations.filter((l) => l.id in it.levels) : [];
  // Sensible places to start from: where the item is (from), its first place (to, for a delivery).
  useEffect(() => {
    if (!it) return;
    const first = locations.find((l) => l.id in it.levels)?.id ?? locations[0]?.id ?? "";
    setFrom((f) => (f && f in it.levels ? f : first));
    setTo((t) => t || (kind === "received" ? first : (locations.find((l) => l.id !== first)?.id ?? "")));
  }, [it?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!stock)
    return (
      <Body>
        <p>Loading…</p>
      </Body>
    );
  const hasPacks = !!(it?.packName && it.packSize);
  const amount = Math.round(((hasPacks ? packs * it!.packSize! : 0) + loose) * 10_000) / 10_000;

  function scanned(code: string) {
    const hit = barcodes.find((b) => core(b.code) === core(code));
    const found = hit ? stock!.items.find((i) => i.ingredientId === hit.ingredientId) : undefined;
    if (!found) return setError(hit ? `${hit.ingredient} isn't counted at this site.` : `No item has barcode ${code}.`);
    setItem(found.id);
    setScanning(false);
    setError(null);
  }

  async function save() {
    if (!it) return setError("Choose an item.");
    if (amount <= 0) return setError("Enter how much.");
    if (kind === "wasted" && !reason) return setError("Choose why it was thrown away.");
    setBusy(true);
    setError(null);
    try {
      if (kind === "moved") {
        await api("/kitchen/stock/moved", {
          method: "POST",
          body: { itemId: it.id, fromLocationId: from, toLocationId: to, qty: amount, note: note || null, eventId: crypto.randomUUID() },
        });
      } else {
        await api("/kitchen/stock/used", {
          method: "POST",
          body: {
            kind,
            ingredientId: it.ingredientId,
            qty: amount,
            unit: it.unit,
            locationId: kind === "received" ? to : from,
            reason: kind === "wasted" ? reason : null,
            note: note || null,
            eventId: crypto.randomUUID(),
          },
        });
      }
      const where = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
      const what = packsAndLoose(amount, it.unit, it.packName, it.packSize);
      setDone(
        kind === "received"
          ? `${what} ${it.name} put in ${where(to)}.`
          : kind === "moved"
            ? `${what} ${it.name} moved from ${where(from)} to ${where(to)}.`
            : `${what} ${it.name} thrown away (${reason.toLowerCase()}).`,
      );
      setPacks(0);
      setLoose(0);
      setNote("");
      api<StockView>("/kitchen/stock").then(
        (v) => {
          setStock(v);
          keep(company.id, "stock", v);
        },
        () => {},
      );
    } catch (e) {
      setError(
        e instanceof ApiError && e.status === 0
          ? "This needs signal. Nothing was saved; try again when you have it."
          : (e as Error).message,
      );
    } finally {
      setBusy(false);
    }
  }

  const locOptions = (list: { id: string; name: string }[]) =>
    list.map((l) => ({
      value: l.id,
      label: it && l.id in it.levels ? `${l.name} (${packsAndLoose(it.levels[l.id]!, it.unit, it.packName, it.packSize)})` : l.name,
    }));
  return (
    <>
      <ScreenHeader kicker="Stock" title={TITLE[kind]} />
      <Body>
        {done ? <Notice>{done}</Notice> : null}
        {error ? <Notice tone="error">{error}</Notice> : null}
        <SelectField
          label="Item"
          value={item}
          onChange={(v) => {
            setItem(v);
            setDone(null);
          }}
          options={[{ value: "", label: "Choose…" }, ...stock.items.map((i) => ({ value: i.id, label: i.name }))]}
        />
        <div className="inv-scan">
          {scanning ? (
            <BarcodeInput label="Barcode on the pack" onCode={scanned} autoFocus />
          ) : (
            <Button variant="secondary" onClick={() => setScanning(true)}>
              Find by barcode
            </Button>
          )}
        </div>
        {it ? (
          <>
            {kind !== "received" ? (
              <SelectField
                label={kind === "moved" ? "From" : "Thrown away from"}
                value={from}
                onChange={setFrom}
                options={locOptions(kept.length ? kept : locations)}
              />
            ) : null}
            {kind !== "wasted" ? (
              <SelectField
                label={kind === "moved" ? "To" : "Put in"}
                value={to}
                onChange={setTo}
                options={locOptions(locations.filter((l) => kind !== "moved" || l.id !== from))}
              />
            ) : null}
            <div className="inv-panel">
              {hasPacks ? (
                <div className="inv-panel__row">
                  <span>
                    {plural(it.packName!)}{" "}
                    <span className="fc-muted">
                      of {qty(it.packSize!)} {it.unit}
                    </span>
                  </span>
                  <Stepper label={`${plural(it.packName!)}`} value={packs} onChange={(v) => setPacks(Math.round(v))} format={qty} />
                </div>
              ) : null}
              <div className="inv-panel__row">
                <span>{hasPacks ? `loose ${it.unit}` : it.unit}</span>
                <Stepper label={hasPacks ? `loose ${it.unit}` : it.unit} value={loose} step={it.step} onChange={setLoose} format={qty} />
              </div>
              {hasPacks ? (
                <p className="fc-muted">
                  {qty(amount)} {it.unit} in all
                </p>
              ) : null}
            </div>
            {kind === "wasted" ? (
              <>
                <p className="inv-ask">Why was it thrown away?</p>
                <FilterChips label="Why" value={reason} onChange={setReason} options={reasons.map((r) => ({ value: r, label: r }))} />
              </>
            ) : null}
            <TextField
              label="Note (optional)"
              value={note}
              onChange={setNote}
              hint={kind === "received" ? "For example the delivery note number" : undefined}
            />
          </>
        ) : null}
        <Actions>
          <Button onClick={() => void save()} disabled={busy || !it}>
            {busy ? "Saving…" : kind === "received" ? "Put it in stock" : kind === "moved" ? "Move it" : "Throw it away"}
          </Button>
          {it ? (
            <Button variant="secondary" onClick={() => go(`item/${it.id}`)}>
              See {it.name}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("home")}>
            Back
          </Button>
        </Actions>
      </Body>
    </>
  );
}
