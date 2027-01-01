import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  Notice,
  parseDecimal,
  ScreenHeader,
  SelectField,
  TextAreaField,
  TextField,
  textsOf,
  ToggleChips,
} from "@foodcost/ui";
import { api, type Asset, type BookingFull } from "../api.ts";
import en from "../locales/en/handover.json";
import enDamage from "../locales/en/damage.json";
import enChecklists from "../locales/en/checklists.json";

const t = textsOf("rentout", { ...en, ...enDamage, ...enChecklists });
const money = (currency: string, cents: number) => new Intl.NumberFormat(undefined, { style: "currency", currency }).format(cents / 100);
const euros = (cents: number) => (cents ? String(cents / 100) : "");
const fail = (e: unknown) => (e instanceof Error ? e.message : "");

interface Deposit {
  cents: number;
  state: "none" | "owed" | "held" | "settled";
  keptCents: number;
  note: string | null;
}
interface Check {
  id: string;
  label: string;
}
interface Inspection {
  lineId: string;
  assetName: string;
  qty: number;
  checks: Check[];
  done: { answers: { id: string; label: string; ok: boolean }[]; note: string | null; signedName: string | null; at: number } | null;
}
interface Handover {
  out: Inspection[];
  back: Inspection[];
}
interface PictureInfo {
  id: string;
  damageId: string | null;
  phase: "out" | "back" | null;
}
interface DamageLine {
  id: string;
  assetId: string;
  assetName: string;
  bookingId: string | null;
  qty: number;
  description: string;
  fixed: number | null;
  held: boolean;
  costCents?: number | null;
}

/** Everything that happens around the hand-over of one booking: the deposit, the checks out and back, pictures and damage. */
export function HandoverPanel({
  booking,
  mayHandover,
  mayWrite,
  mayMoney,
  currency,
  changed,
}: {
  booking: BookingFull;
  mayHandover: boolean;
  mayWrite: boolean;
  mayMoney: boolean;
  currency: string;
  changed: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [deposit, setDeposit] = useState<Deposit | null>(null);
  const [handover, setHandover] = useState<Handover | null>(null);
  const [pictures, setPictures] = useState<PictureInfo[]>([]);
  const [damage, setDamage] = useState<DamageLine[]>([]);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((n) => n + 1), []);
  const id = booking.id;
  useEffect(() => {
    if (mayMoney) api<Deposit>(`/rental/bookings/${id}/deposit`).then(setDeposit, () => setDeposit(null));
    api<Handover>(`/rental/bookings/${id}/handover`).then(setHandover, (e: unknown) => setError(fail(e)));
    api<PictureInfo[]>(`/rental/bookings/${id}/files`).then(setPictures, () => setPictures([]));
    api<DamageLine[]>(`/rental/damage?bookingId=${id}`).then(setDamage, () => setDamage([]));
  }, [id, mayMoney, tick, booking.status]);

  async function act(send: () => Promise<unknown>, then?: () => void) {
    setError(null);
    try {
      await send();
      reload();
      then?.();
    } catch (e) {
      setError(fail(e));
    }
  }
  if (booking.status === "request" || booking.status === "cancelled") return null;
  return (
    <section>
      {error ? <Notice tone="error">{error}</Notice> : null}
      {deposit ? <DepositBox d={deposit} id={id} mayWrite={mayWrite} mayHandover={mayHandover} currency={currency} act={act} /> : null}
      {handover && mayHandover && booking.status === "confirmed" ? (
        <InspectionForm phase="out" lines={handover.out} id={id} act={act} done={changed} />
      ) : null}
      {handover && mayHandover && booking.status === "out" ? (
        <InspectionForm phase="back" lines={handover.back} id={id} act={act} done={changed} />
      ) : null}
      {handover ? <Results handover={handover} /> : null}
      {mayHandover && booking.status === "returned" ? (
        <>
          <p>{t("handover.closeHint")}</p>
          <Actions>
            <Button onClick={() => void act(() => api(`/rental/bookings/${id}/close`, { method: "POST", body: {} }), changed)}>
              {t("handover.close")}
            </Button>
          </Actions>
        </>
      ) : null}
      <Pictures id={id} pictures={pictures} mayHandover={mayHandover} act={act} />
      <DamageBox booking={booking} list={damage} mayHandover={mayHandover} mayMoney={mayMoney} currency={currency} act={act} />
    </section>
  );
}

type Act = (send: () => Promise<unknown>, then?: () => void) => Promise<void>;

function DepositBox({
  d,
  id,
  mayWrite,
  mayHandover,
  currency,
  act,
}: {
  d: Deposit;
  id: string;
  mayWrite: boolean;
  mayHandover: boolean;
  currency: string;
  act: Act;
}) {
  const [amount, setAmount] = useState(euros(d.cents));
  const [kept, setKept] = useState("");
  const [why, setWhy] = useState("");
  const [bad, setBad] = useState<string | null>(null);
  const words =
    d.state === "none"
      ? t("handover.depositNone")
      : d.state === "owed"
        ? t("handover.depositOwed", { amount: money(currency, d.cents) })
        : d.state === "held"
          ? t("handover.depositHeld", { amount: money(currency, d.cents) })
          : t("handover.depositSettled", { amount: money(currency, d.cents), kept: money(currency, d.keptCents) });
  const number = (text: string) => (text.trim() === "" ? 0 : parseDecimal(text));
  return (
    <>
      <h2 className="fc-h2">{t("handover.deposit")}</h2>
      <p>{words}</p>
      {d.note ? <p>{t("handover.depositNote", { note: d.note })}</p> : null}
      <p>{t("handover.depositOnlyRecorded")}</p>
      {bad ? <Notice tone="error">{bad}</Notice> : null}
      {mayWrite && (d.state === "none" || d.state === "owed") ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = number(amount);
            if (n === null || Number.isNaN(n)) return setBad(t("handover.depositAmount"));
            setBad(null);
            void act(() => api(`/rental/bookings/${id}/deposit`, { method: "PUT", body: { cents: Math.round(n * 100) } }));
          }}
        >
          <TextField label={t("handover.depositAmount")} inputMode="decimal" value={amount} onChange={setAmount} />
          <Actions>
            <Button type="submit" variant="secondary">
              {t("handover.depositSave")}
            </Button>
          </Actions>
        </form>
      ) : null}
      {mayHandover && d.state === "owed" ? (
        <Actions>
          <Button
            variant="secondary"
            onClick={() => void act(() => api(`/rental/bookings/${id}/deposit/take`, { method: "POST", body: {} }))}
          >
            {t("handover.depositTake")}
          </Button>
        </Actions>
      ) : null}
      {mayHandover && d.state === "held" ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = number(kept);
            if (n === null || Number.isNaN(n)) return setBad(t("handover.depositKept"));
            setBad(null);
            void act(() =>
              api(`/rental/bookings/${id}/deposit/settle`, { method: "POST", body: { keptCents: Math.round(n * 100), note: why } }),
            );
          }}
        >
          <TextField
            label={t("handover.depositKept")}
            inputMode="decimal"
            value={kept}
            onChange={setKept}
            hint={t("handover.depositKeptHint")}
          />
          <TextField label={t("handover.depositReason")} value={why} onChange={setWhy} />
          <Actions>
            <Button type="submit" variant="secondary">
              {t("handover.depositSettle")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </>
  );
}

function InspectionForm({
  phase,
  lines,
  id,
  act,
  done,
}: {
  phase: "out" | "back";
  lines: Inspection[];
  id: string;
  act: Act;
  done: () => void;
}) {
  const [ok, setOk] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(lines.map((l) => [l.lineId, phase === "out" ? l.checks.map((c) => c.id) : []])),
  );
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [name, setName] = useState("");
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void act(
          () =>
            api(`/rental/bookings/${id}/${phase === "out" ? "hand-out" : "take-back"}`, {
              method: "POST",
              body: {
                signedName: name,
                lines: lines.map((l) => ({ lineId: l.lineId, ok: ok[l.lineId] ?? [], note: notes[l.lineId] ?? "" })),
              },
            }),
          done,
        );
      }}
    >
      <h2 className="fc-h2">{phase === "out" ? t("handover.out") : t("handover.back")}</h2>
      <p>{t("handover.checkHint")}</p>
      {lines.map((l) => (
        <div key={l.lineId}>
          <ToggleChips
            label={t("handover.itemChecks", { name: l.assetName, qty: l.qty })}
            options={l.checks.map((c) => ({ value: c.id, label: c.label }))}
            value={ok[l.lineId] ?? []}
            onChange={(v) => setOk((all) => ({ ...all, [l.lineId]: v }))}
          />
          <TextField
            label={t("handover.lineNote", { name: l.assetName })}
            value={notes[l.lineId] ?? ""}
            onChange={(v) => setNotes((all) => ({ ...all, [l.lineId]: v }))}
          />
        </div>
      ))}
      <TextField label={t("handover.signature")} value={name} onChange={setName} />
      <Actions>
        <Button type="submit">{phase === "out" ? t("handover.confirmOut") : t("handover.confirmBack")}</Button>
      </Actions>
    </form>
  );
}

function Results({ handover }: { handover: Handover }) {
  const part = (title: string, lines: Inspection[]) => {
    const done = lines.filter((l) => l.done);
    if (done.length === 0) return null;
    return (
      <>
        <h2 className="fc-h2">{title}</h2>
        <ul className="fc-lines">
          {done.map((l) => {
            const bad = l.done!.answers.filter((a) => !a.ok).map((a) => a.label);
            return (
              <li key={l.lineId}>
                {`${l.assetName} × ${l.qty}: `}
                {bad.length === 0 ? t("handover.allFine") : t("handover.problems", { list: bad.join(", ") })}
                {l.done!.note ? ` · ${l.done!.note}` : ""}
                {l.done!.signedName ? ` · ${t("handover.signedBy", { name: l.done!.signedName })}` : ""}
              </li>
            );
          })}
        </ul>
      </>
    );
  };
  return (
    <>
      {part(t("handover.outDone"), handover.out)}
      {part(t("handover.backDone"), handover.back)}
    </>
  );
}

function Pictures({ id, pictures, mayHandover, act }: { id: string; pictures: PictureInfo[]; mayHandover: boolean; act: Act }) {
  const [phase, setPhase] = useState<"out" | "back">("out");
  const [key, setKey] = useState(0);
  const upload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void act(
      async () => {
        const res = await fetch(`/api/rental/bookings/${id}/files?phase=${phase}`, {
          method: "POST",
          credentials: "same-origin",
          body: file,
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(data.error ?? "");
        }
      },
      () => setKey((n) => n + 1),
    );
  };
  if (pictures.length === 0 && !mayHandover) return null;
  return (
    <>
      <h2 className="fc-h2">{t("handover.pictures")}</h2>
      <div className="fc-chips">
        {pictures.map((p, i) => (
          <span key={p.id}>
            <img src={`/api/rental/files/${p.id}`} alt={t("handover.pictureAlt", { n: i + 1 })} width={96} height={96} />
            {mayHandover ? (
              <Button variant="secondary" onClick={() => void act(() => api(`/rental/files/${p.id}`, { method: "DELETE" }))}>
                {t("handover.removePicture", { n: i + 1 })}
              </Button>
            ) : null}
          </span>
        ))}
      </div>
      {mayHandover ? (
        <>
          <SelectField<"out" | "back">
            label={t("handover.addPicture")}
            value={phase}
            onChange={setPhase}
            options={[
              { value: "out", label: t("handover.pictureOut") },
              { value: "back", label: t("handover.pictureBack") },
            ]}
          />
          <input key={key} type="file" accept="image/png,image/jpeg,image/webp" aria-label={t("handover.addPicture")} onChange={upload} />
        </>
      ) : null}
    </>
  );
}

function DamageBox({
  booking,
  list,
  mayHandover,
  mayMoney,
  currency,
  act,
}: {
  booking: BookingFull;
  list: DamageLine[];
  mayHandover: boolean;
  mayMoney: boolean;
  currency: string;
  act: Act;
}) {
  const [asset, setAsset] = useState(booking.lines[0]?.assetId ?? "");
  const [qty, setQty] = useState("1");
  const [what, setWhat] = useState("");
  const [cost, setCost] = useState("");
  const [hold, setHold] = useState<string[]>([]);
  return (
    <>
      <h2 className="fc-h2">{t("handover.damage")}</h2>
      {list.length === 0 ? <EmptyState>{t("handover.damageNone")}</EmptyState> : null}
      <ul className="fc-lines">
        {list.map((d) => (
          <li key={d.id}>
            {t("handover.damageLine", { name: d.assetName, qty: d.qty, what: d.description })}
            {d.costCents ? ` · ${t("handover.damageCost", { amount: money(currency, d.costCents) })}` : ""}
            {d.held ? ` · ${t("handover.damageHeld")}` : ""}
            {d.fixed !== null ? ` · ${t("handover.damageFixed")}` : ""}
            {mayHandover && d.fixed === null ? (
              <Button variant="secondary" onClick={() => void act(() => api(`/rental/damage/${d.id}/fixed`, { method: "POST", body: {} }))}>
                {t("handover.markFixed")}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {mayHandover ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const n = cost.trim() === "" ? null : parseDecimal(cost);
            void act(
              () =>
                api("/rental/damage", {
                  method: "POST",
                  body: {
                    assetId: asset,
                    bookingId: booking.id,
                    qty: Number(qty),
                    description: what,
                    ...(mayMoney && n !== null && !Number.isNaN(n) ? { costCents: Math.round(n * 100) } : {}),
                    hold: hold.length > 0,
                  },
                }),
              () => {
                setWhat("");
                setCost("");
                setHold([]);
              },
            );
          }}
        >
          <SelectField
            label={t("handover.damageItem")}
            value={asset}
            onChange={setAsset}
            options={booking.lines.map((l) => ({ value: l.assetId, label: l.assetName }))}
          />
          <TextField label={t("handover.damageQty")} type="number" value={qty} onChange={setQty} />
          <TextField label={t("handover.damageWhat")} value={what} onChange={setWhat} />
          {mayMoney ? <TextField label={t("handover.damageCostField")} inputMode="decimal" value={cost} onChange={setCost} /> : null}
          <ToggleChips
            label={t("handover.damageHold")}
            options={[{ value: "hold", label: t("handover.damageHold") }]}
            value={hold}
            onChange={setHold}
          />
          <Actions>
            <Button type="submit" variant="secondary">
              {t("handover.damageSave")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </>
  );
}

/** Everything that waits to be fixed, across bookings. */
export function DamageList({ mayHandover, currency }: { mayHandover: boolean; currency: string }) {
  const [list, setList] = useState<DamageLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    api<DamageLine[]>("/rental/damage?open=1").then(setList, (e: unknown) => setError(fail(e)));
  }, [tick]);
  return (
    <>
      <ScreenHeader title={t("damage.title")} action={<a href="#bookings">{t("damage.back")}</a>} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {list && list.length === 0 ? <EmptyState>{t("damage.empty")}</EmptyState> : null}
        <ul className="fc-lines">
          {list?.map((d) => (
            <li key={d.id}>
              {t("handover.damageLine", { name: d.assetName, qty: d.qty, what: d.description })}
              {d.costCents ? ` · ${t("handover.damageCost", { amount: money(currency, d.costCents) })}` : ""}
              {d.held ? ` · ${t("handover.damageHeld")}` : ""}
              {d.bookingId ? (
                <>
                  {" · "}
                  <a href={`#bookings/${d.bookingId}`}>{t("damage.openBooking")}</a>
                </>
              ) : null}
              {mayHandover ? (
                <Button
                  variant="secondary"
                  onClick={() =>
                    api(`/rental/damage/${d.id}/fixed`, { method: "POST", body: {} }).then(
                      () => setTick((n) => n + 1),
                      (e: unknown) => setError(fail(e)),
                    )
                  }
                >
                  {t("handover.markFixed")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </Body>
    </>
  );
}

interface ListOf {
  category: string | null;
  items: Check[];
  isDefault: boolean;
}

/** The checks for each kind of item. The empty category is the list for everything else. */
export function Checklists({ mayWrite }: { mayWrite: boolean }) {
  const [categories, setCategories] = useState<(string | null)[]>([null]);
  const [lists, setLists] = useState<Record<string, ListOf>>({});
  const [text, setText] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const keyOf = (c: string | null) => c ?? "";
  const load = useCallback(async () => {
    try {
      const assets = await api<Asset[]>("/rental/assets");
      const cats = [null, ...Array.from(new Set(assets.map((a) => a.category).filter((c): c is string => !!c))).sort()];
      setCategories(cats);
      const got: Record<string, ListOf> = {};
      for (const c of cats) got[keyOf(c)] = await api<ListOf>(`/rental/checklists?category=${encodeURIComponent(c ?? "")}`);
      setLists(got);
      setText(Object.fromEntries(Object.entries(got).map(([k, v]) => [k, v.items.map((i) => i.label).join("\n")])));
    } catch (e) {
      setError(fail(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <>
      <ScreenHeader title={t("checklists.title")} action={<a href="#bookings">{t("checklists.back")}</a>} />
      <Body>
        <p>{t("checklists.intro")}</p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {saved ? <Notice tone="info">{t("checklists.saved")}</Notice> : null}
        {categories.map((c) => {
          const k = keyOf(c);
          const l = lists[k];
          return (
            <form
              key={k}
              onSubmit={(e) => {
                e.preventDefault();
                setError(null);
                setSaved(false);
                api("/rental/checklists", {
                  method: "PUT",
                  body: {
                    category: c,
                    items: (text[k] ?? "")
                      .split("\n")
                      .map((x) => x.trim())
                      .filter(Boolean),
                  },
                }).then(
                  () => {
                    setSaved(true);
                    void load();
                  },
                  (err: unknown) => setError(fail(err)),
                );
              }}
            >
              <h2 className="fc-h2">{c === null ? t("checklists.rest") : t("checklists.category", { name: c })}</h2>
              {l?.isDefault ? <p>{t("checklists.builtIn")}</p> : null}
              <TextAreaField label={t("checklists.items")} value={text[k] ?? ""} onChange={(v) => setText((all) => ({ ...all, [k]: v }))} />
              {mayWrite ? (
                <Actions>
                  <Button type="submit" variant="secondary">
                    {t("checklists.save")}
                  </Button>
                  {l && !l.isDefault ? (
                    <Button
                      variant="secondary"
                      onClick={() =>
                        api(`/rental/checklists?category=${encodeURIComponent(c ?? "")}`, { method: "DELETE" }).then(
                          () => void load(),
                          (err: unknown) => setError(fail(err)),
                        )
                      }
                    >
                      {t("checklists.remove")}
                    </Button>
                  ) : null}
                </Actions>
              ) : null}
            </form>
          );
        })}
      </Body>
    </>
  );
}
