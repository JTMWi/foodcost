import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  FilterChips,
  Notice,
  ScreenHeader,
  SelectField,
  Stepper,
  TextField,
  couldNotTellIfSaved,
  textsOf,
  unitName,
  unitShort,
  useAttemptId,
  useUnsavedEntry,
  wasteName,
} from "@foodcost/ui";
import { BarcodeInput } from "@foodcost/ui/scanner";
import { api, ApiError, type Barcode, type StockItem, type StockView } from "../api.ts";
import type { Company } from "../App.tsx";
import { packsAndLoose, plural, qty } from "../format.ts";
import { cached, keep } from "../offline.ts";
import { scanAmount } from "../pack-scan.ts";
import { readScaleLabel, type ScaleLabelFormat } from "@foodcost/till-contract/scale-label";
import { cachedStock, keepStock, useSite } from "../site.ts";
import { SitePicker } from "../SitePicker.tsx";
import en from "../locales/en/movement.json";

const t = textsOf("inventory", en);

export type MoveKind = "received" | "moved" | "wasted";
const TITLE = (): Record<MoveKind, string> => ({
  received: t("movement.aDeliveryCameIn"),
  moved: t("movement.moveStock"),
  wasted: t("movement.throwAway"),
});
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
  const site = useSite(company);
  const [stock, setStock] = useState<StockView | null>(() => cachedStock(company.id, site.siteId));
  const [barcodes, setBarcodes] = useState<Barcode[]>(() => cached(company.id, "barcodes") ?? []);
  const [labels, setLabels] = useState<ScaleLabelFormat | null>(() => cached(company.id, "scaleLabels") ?? null);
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
  const attempt = useAttemptId();
  // A delivery that is typed in and not put in stock yet: going to another screen asks first.
  const unsaved = useUnsavedEntry(kind === "received" && !!item && (packs > 0 || loose > 0 || note.trim() !== ""));

  useEffect(() => {
    api<StockView>(`/kitchen/stock${site.query}`).then(
      (v) => {
        setStock(v);
        keepStock(company.id, site.siteId, v);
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
    api<{ enabled: boolean; valueDigits: 4 | 5 }>("/kitchen/barcodes/scale-labels").then(
      (l) => {
        const format = l.enabled ? { valueDigits: l.valueDigits } : null;
        setLabels(format);
        keep(company.id, "scaleLabels", format);
      },
      () => {},
    );
    api<Barcode[]>("/kitchen/barcodes").then(
      (b) => {
        const slim = b.map(({ code, ingredientId, ingredient, packQty, packUnit }) => ({
          code,
          ingredientId,
          ingredient,
          packQty,
          packUnit,
        }));
        setBarcodes(slim);
        keep(company.id, "barcodes", slim);
      },
      () => {},
    );
  }, [company.id, kind, site.siteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const it = stock?.items.find((i) => i.id === item);
  const locations = stock?.locations ?? [];
  const kept = it ? locations.filter((l) => l.id in it.levels) : [];
  // Sensible places to start from: where the item is (from), its first place (to, for a delivery).
  useEffect(() => {
    if (!it) return;
    const first = locations.find((l) => l.id in it.levels)?.id ?? locations[0]?.id ?? "";
    setFrom((f) => (f && f in it.levels ? f : first));
    setTo((now) => now || (kind === "received" ? first : (locations.find((l) => l.id !== first)?.id ?? "")));
  }, [it?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!stock)
    return (
      <Body>
        <p>{t("movement.loading")}</p>
      </Body>
    );
  const hasPacks = !!(it?.packName && it.packSize);
  // "pc." alone doesn't say what is being counted: say pieces.
  const pieces = it?.unit === "each";
  const unitText = !it ? "" : pieces ? unitName("each", 2) : unitShort(it.unit);
  const looseLabel = pieces ? t("movement.extraSinglePieces") : t("movement.loose", { unit: unitText });
  const amount = Math.round(((hasPacks ? packs * it!.packSize! : 0) + loose) * 10_000) / 10_000;

  function scanned(code: string) {
    // A label from the business's label scale: its product part names the ingredient, the rest is the weight in grams.
    const label = labels && !barcodes.some((b) => core(b.code) === core(code)) ? readScaleLabel(code, labels) : null;
    const hit = barcodes.find((b) => core(b.code) === core(label ? label.key : code));
    const found = hit ? stock!.items.find((i) => i.ingredientId === hit.ingredientId) : undefined;
    if (!found)
      return setError(hit ? t("movement.isnTCountedAtThisSite", { ingredient: hit.ingredient }) : t("movement.noItemHasBarcode", { code }));
    // A code that knows its pack adds one such pack each time it is scanned; the same item scanned again adds another.
    const one = label ? scanAmount(label.grams, "g", found.unit) : scanAmount(hit?.packQty, hit?.packUnit, found.unit);
    if (one != null) {
      if (item === found.id) addScanned(found, one);
      else {
        setPacks(0);
        setLoose(0);
        addScanned(found, one, true);
      }
    }
    setItem(found.id);
    setScanning(false);
    setError(null);
  }
  function addScanned(found: StockItem, one: number, fresh = false) {
    if (found.packSize && one === found.packSize) setPacks((p) => (fresh ? 0 : p) + 1);
    else setLoose((l) => Math.round(((fresh ? 0 : l) + one) * 10_000) / 10_000);
  }

  async function save() {
    if (!it) return setError(t("movement.chooseAnItem"));
    if (amount <= 0) return setError(t("movement.enterHowMuch"));
    if (kind === "wasted" && !reason) return setError(t("movement.chooseWhyItWasThrownAway"));
    setBusy(true);
    setError(null);
    try {
      if (kind === "moved") {
        const sent = { itemId: it.id, fromLocationId: from, toLocationId: to, qty: amount, note: note || null };
        await api("/kitchen/stock/moved", { method: "POST", body: { ...sent, eventId: attempt.idFor({ kind, ...sent }) } });
      } else {
        const sent = {
          kind,
          ingredientId: it.ingredientId,
          qty: amount,
          unit: it.unit,
          locationId: kind === "received" ? to : from,
          ...(site.siteId ? { siteId: site.siteId } : {}),
          reason: kind === "wasted" ? reason : null,
          note: note || null,
        };
        await api("/kitchen/stock/used", { method: "POST", body: { ...sent, eventId: attempt.idFor(sent) } });
      }
      attempt.settled();
      const where = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
      const what = packsAndLoose(amount, it.unit, it.packName, it.packSize);
      setDone(
        kind === "received"
          ? t("movement.putIn", { what, name: it.name, to: where(to) })
          : kind === "moved"
            ? t("movement.movedFromTo", { what, name: it.name, from: where(from), to: where(to) })
            : t("movement.thrownAway", { what, name: it.name, reason: wasteName(reason).toLowerCase() }),
      );
      setPacks(0);
      setLoose(0);
      setNote("");
      api<StockView>(`/kitchen/stock${site.query}`).then(
        (v) => {
          setStock(v);
          keepStock(company.id, site.siteId, v);
        },
        () => {},
      );
    } catch (e) {
      // No answer: it may have been saved. An answer that refuses it means it was not, so the next try is a new movement.
      if (e instanceof ApiError && e.status === 0) setError(couldNotTellIfSaved());
      else {
        attempt.settled();
        setError((e as Error).message);
      }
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
      <ScreenHeader kicker={t("movement.stock")} title={TITLE()[kind]} />
      <Body>
        <SitePicker
          choice={site}
          onChange={(id) => {
            setStock(cachedStock(company.id, id));
            setItem("");
            setFrom("");
            setTo("");
          }}
        />
        {done ? <Notice toast>{done}</Notice> : null}
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {unsaved.askedFor !== null ? (
          <div className="inv-panel" role="alertdialog" aria-label={t("movement.notSavedYet")}>
            <p>{t("movement.notSavedYet")}</p>
            <Actions>
              <Button onClick={unsaved.stay}>{t("movement.stayHere")}</Button>
              <Button variant="secondary" onClick={() => go(unsaved.leave() ?? "home")}>
                {t("movement.leaveWithoutSaving")}
              </Button>
            </Actions>
          </div>
        ) : null}
        <SelectField
          label={t("movement.item")}
          value={item}
          onChange={(v) => {
            setItem(v);
            setDone(null);
          }}
          options={[{ value: "", label: t("movement.choose") }, ...stock.items.map((i) => ({ value: i.id, label: i.name }))]}
        />
        <div className="inv-scan">
          {scanning ? (
            <BarcodeInput label={t("movement.barcodeOnThePack")} onCode={scanned} autoFocus />
          ) : (
            <Button variant="secondary" onClick={() => setScanning(true)}>
              {t("movement.findByBarcode")}
            </Button>
          )}
        </div>
        {it ? (
          <>
            {kind !== "received" ? (
              <SelectField
                label={kind === "moved" ? t("movement.from") : t("movement.thrownAwayFrom")}
                value={from}
                onChange={setFrom}
                options={locOptions(kept.length ? kept : locations)}
              />
            ) : null}
            {kind !== "wasted" ? (
              <SelectField
                label={kind === "moved" ? t("movement.to") : t("movement.putIn2")}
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
                    <span className="fc-muted">{t("movement.of", { packSize: qty(it.packSize!), unit: unitText })}</span>
                  </span>
                  <Stepper label={`${plural(it.packName!)}`} value={packs} onChange={(v) => setPacks(Math.round(v))} format={qty} />
                </div>
              ) : null}
              <div className="inv-panel__row">
                <span>{hasPacks ? looseLabel : unitText}</span>
                <Stepper label={hasPacks ? looseLabel : unitText} value={loose} step={it.step} onChange={setLoose} format={qty} />
              </div>
              {hasPacks ? <p className="fc-muted">{t("movement.inAll", { amount: qty(amount), unit: unitText })}</p> : null}
            </div>
            {kind === "wasted" ? (
              <>
                <p className="inv-ask">{t("movement.whyWasItThrownAway")}</p>
                <FilterChips
                  label={t("movement.why")}
                  value={reason}
                  onChange={setReason}
                  options={reasons.map((r) => ({ value: r, label: wasteName(r) }))}
                />
              </>
            ) : null}
            <TextField
              label={t("movement.noteOptional")}
              value={note}
              onChange={setNote}
              hint={kind === "received" ? t("movement.forExampleTheDeliveryNoteNumber") : undefined}
            />
          </>
        ) : null}
        <Actions>
          <Button onClick={() => void save()} disabled={busy || !it}>
            {busy
              ? t("movement.saving")
              : kind === "received"
                ? t("movement.putItInStock")
                : kind === "moved"
                  ? t("movement.moveIt")
                  : t("movement.throwItAway")}
          </Button>
          {it ? (
            <Button variant="secondary" onClick={() => go(`item/${it.id}`)}>
              {t("movement.see", { name: it.name })}
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => go("home")}>
            {t("movement.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
