import { useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  FilterChips,
  Line,
  LinkLine,
  Meter,
  Missing,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
} from "@foodcost/ui";
import { api, ApiError, costReportHref, editsMenu, seesCosts } from "../api.ts";
import { Labels, type LabelView } from "./Labels.tsx";
import { CostTrend } from "./PriceHistory.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import { money, parseNumber, qty, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";

type Channel = "dine_in" | "takeaway" | "delivery";
const CHANNELS: Channel[] = ["dine_in", "takeaway", "delivery"];
const CHANNEL_NAME: Record<Channel, string> = { dine_in: "Dine in", takeaway: "Takeaway", delivery: "Delivery" };

interface Figures {
  channel: Channel;
  priceCents: number;
  vatPercent: number;
  netCents: number;
  grossCents: number;
  foodCostPercent: number | null;
  marginCents: number | null;
  suggestedNetCents: number | null;
  suggestedGrossCents: number | null;
  meetsTarget: boolean | null;
}
interface MenuListItem {
  id: string;
  name: string;
  category: string | null;
  targetPercent: number;
  costCents?: number;
  incompleteComponents?: number;
  main?: Figures | null;
}
interface MenuItemView {
  id: string;
  name: string;
  category: string | null;
  ownTargetPercent: number | null;
  targetPercent: number;
  components: {
    id: string;
    recipeId: string | null;
    ingredientId: string | null;
    name: string;
    qty: number;
    unit: string;
    costCents?: number | null;
    problem?: string;
    incomplete?: boolean;
  }[];
  prices?: { channel: Channel; priceCents: number; vatPercent: number }[];
  labels: LabelView;
  cost?: { cents: number; incompleteComponents: number };
  channels?: Figures[];
}
interface MenuSettings {
  targetPercent: number;
  vat: Record<Channel, number>;
  pricesIncludeTax: boolean;
}

const pct = (n: number) => `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(n)}%`;
const centsFrom = (s: string) => {
  const n = parseNumber(s);
  return n == null ? null : Math.round(n * 100);
};
const decimal = (cents: number) => (cents / 100).toFixed(2);

export function MenuList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<MenuListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "over">("all");
  useEffect(() => {
    api<MenuListItem[]>("/kitchen/menu").then(setItems, (e: Error) => setError(e.message));
  }, []);
  const over = (m: MenuListItem) => m.main?.meetsTarget === false;
  const overCount = items?.filter(over).length ?? 0;
  const shown = (items ?? [])
    .filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()))
    .filter((m) => filter === "all" || over(m));
  const costs = seesCosts(role);
  return (
    <>
      <ScreenHeader
        kicker={
          items
            ? `${items.length} ${items.length === 1 ? "dish" : "dishes"}${costs && overCount ? `, ${overCount} over target` : ""}`
            : "Loading…"
        }
        title="Menu"
      />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <TextField label="Find a dish" type="search" value={q} onChange={setQ} />
        {costs && overCount ? (
          <FilterChips
            label="Show"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All" },
              { value: "over", label: `Over target (${overCount})` },
            ]}
          />
        ) : null}
        {shown.map((m) => (
          <LinkLine
            key={m.id}
            href={`#menu/${m.id}`}
            onOpen={() => go(`menu/${m.id}`)}
            label={<strong>{m.name}</strong>}
            sub={m.category ?? ""}
            {...(costs
              ? { status: over(m) ? ("bad" as const) : !m.main || m.incompleteComponents ? ("attention" as const) : ("good" as const) }
              : {})}
            value={
              !costs ? (
                ""
              ) : !m.main ? (
                <Missing>No price yet</Missing>
              ) : (
                <>
                  {money(m.main.priceCents, currency)}
                  <span className={over(m) ? "fc-delta--bad fc-block" : "fc-line__sub"}>
                    {m.main.foodCostPercent == null ? "No cost yet" : `${pct(m.main.foodCostPercent)} food cost`}
                  </span>
                </>
              )
            }
          />
        ))}
        {items && shown.length === 0 ? <p>{items.length === 0 ? "No dishes yet." : `Nothing matches "${q}".`}</p> : null}
        {editsMenu(role) ? (
          <Actions>
            <Button onClick={() => go("menu/new")}>Add a dish</Button>
            <Button variant="secondary" onClick={() => go("menu/settings")}>
              Target and VAT
            </Button>
          </Actions>
        ) : null}
        {costs && items?.length ? (
          <Actions>
            <ButtonLink href={costReportHref("menu")} download>
              Download menu costs (CSV)
            </ButtonLink>
          </Actions>
        ) : null}
      </Body>
    </>
  );
}

export function MenuDetail({ id, currency, role, go }: { id: string; currency: string; role: string; go: (path: string) => void }) {
  const [m, setM] = useState<MenuItemView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  useEffect(() => {
    api<MenuItemView>(`/kitchen/menu/${id}`).then(setM, (e: Error) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <Body>
        <Notice tone="error">{error}</Notice>
      </Body>
    );
  if (!m)
    return (
      <Body>
        <p>Loading…</p>
      </Body>
    );
  const f = m.channels?.find((c) => c.channel === channel) ?? m.channels?.[0];
  const cost = m.cost;
  return (
    <>
      <ScreenHeader kicker={m.category ? `Menu, ${m.category}` : "Menu"} title={m.name} />
      <Body>
        {m.channels && m.channels.length > 1 ? (
          <FilterChips
            label="Sales channel"
            value={f!.channel}
            onChange={setChannel}
            options={m.channels.map((c) => ({ value: c.channel, label: CHANNEL_NAME[c.channel] }))}
          />
        ) : null}
        {cost && f && f.foodCostPercent != null ? <Meter label="Food cost" value={f.foodCostPercent} target={m.targetPercent} /> : null}
        {cost && !f ? <Notice>This dish has no price yet, so there's no food cost to show. Add a price to see it.</Notice> : null}
        {cost?.incompleteComponents ? (
          <Notice>Some parts have no usable price, so the cost is too low. Fix the parts marked below.</Notice>
        ) : null}
        {f && cost ? (
          <>
            <Line
              label={`Price on the menu${m.channels!.length === 1 ? `, ${CHANNEL_NAME[f.channel].toLowerCase()}` : ""}`}
              value={money(f.grossCents, currency)}
            />
            <Line label={`VAT ${pct(f.vatPercent)}`} value={money(f.grossCents - f.netCents, currency)} />
            <Line label="Net price" value={money(f.netCents, currency)} />
            <Line label="Cost of one plate" value={money(cost.cents, currency)} />
            <Line total label="You keep" value={money(f.marginCents ?? f.netCents, currency)} />
            {f.meetsTarget === false && f.suggestedGrossCents != null ? (
              <p className="fc-line__sub">
                At {pct(m.targetPercent)} food cost the menu price would be {money(f.suggestedGrossCents, currency)}.
              </p>
            ) : null}
          </>
        ) : null}
        <h2 className="fc-h2">On the plate</h2>
        {m.components.map((c) => (
          <Line
            key={c.id}
            {...(cost ? { status: c.costCents == null || c.incomplete ? ("attention" as const) : ("good" as const) } : {})}
            label={`${qty(c.qty)} ${c.recipeId ? (c.qty === 1 ? "serving" : "servings") : c.unit} ${c.name}`}
            {...(cost && c.incomplete ? { sub: "Some of this recipe's lines have no price" } : {})}
            value={cost ? c.costCents == null ? <Missing>No price</Missing> : money(c.costCents, currency) : ""}
          />
        ))}
        {m.components.length === 0 ? (
          <p>Nothing on the plate yet.</p>
        ) : (
          <>
            {cost ? <CostTrend path={`/kitchen/menu/${id}/cost-trend`} currency={currency} per="per portion" /> : null}
            <Labels labels={m.labels} per="portion" />
          </>
        )}
        {editsMenu(role) ? (
          <Actions>
            <Button onClick={() => go(`menu/${id}/edit`)}>Edit dish</Button>
          </Actions>
        ) : null}
        {editsMenu(role) ? (
          <DeleteButton
            label="Delete this dish"
            confirm={`Yes, delete ${m.name}`}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/menu/${id}`, { method: "DELETE" });
              offerUndo(`Deleted ${m.name} from the menu.`, out.batchId, `menu/${id}`);
              go("menu");
            }}
          />
        ) : null}
      </Body>
    </>
  );
}

type Part = { key: string; target: string; qty: string; unit: string };
type PriceDraft = Record<Channel, { price: string; vat: string }>;
let partKey = 0;
const blankPart = (): Part => ({ key: String(++partKey), target: "", qty: "1", unit: "g" });

export function MenuEditor({ id, go }: { id: string | null; go: (path: string) => void }) {
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  const [target, setTarget] = useState("");
  const [prices, setPrices] = useState<PriceDraft | null>(null);
  const [parts, setParts] = useState<Part[]>([blankPart()]);
  const [settings, setSettings] = useState<MenuSettings | null>(null);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<{ id: string; name: string }[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
    api<{ id: string; name: string }[]>("/kitchen/recipes").then(setRecipes, () => {});
    void (async () => {
      try {
        const s = await api<MenuSettings>("/kitchen/menu-settings");
        setSettings(s);
        const draft = Object.fromEntries(CHANNELS.map((c) => [c, { price: "", vat: String(s.vat[c]) }])) as PriceDraft;
        if (id) {
          const m = await api<MenuItemView>(`/kitchen/menu/${id}`);
          setName(m.name);
          setCategory(m.category ?? "");
          setTarget(m.ownTargetPercent == null ? "" : String(m.ownTargetPercent));
          for (const p of m.prices ?? []) draft[p.channel] = { price: decimal(p.priceCents), vat: String(p.vatPercent) };
          setParts(
            m.components.length
              ? m.components.map((c) => ({
                  key: String(++partKey),
                  target: c.recipeId ? `r:${c.recipeId}` : `i:${c.ingredientId}`,
                  qty: String(c.qty),
                  unit: c.recipeId ? "g" : c.unit,
                }))
              : [blankPart()],
          );
        }
        setPrices(draft);
      } catch (e) {
        setErrors({ form: e instanceof Error ? e.message : "Couldn't load the dish." });
      }
    })();
  }, [id]);

  const options = [
    { value: "", label: "Choose…" },
    ...recipes.map((r) => ({ value: `r:${r.id}`, label: `Recipe: ${r.name}` })),
    ...ingredients.map((i) => ({ value: `i:${i.id}`, label: i.name })),
  ];
  const setPart = (key: string, patch: Partial<Part>) => setParts((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const setPrice = (c: Channel, patch: Partial<PriceDraft[Channel]>) =>
    setPrices((ps) => (ps ? { ...ps, [c]: { ...ps[c], ...patch } } : ps));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!prices) return;
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = "Give the dish a name.";
    const t = target.trim() ? parseNumber(target) : null;
    if (target.trim() && (t == null || t <= 0 || t >= 100)) errs.targetPercent = "Enter a percentage between 1 and 99, or leave it empty.";
    const priceList: { channel: Channel; priceCents: number; vatPercent: number }[] = [];
    CHANNELS.forEach((c) => {
      if (!prices[c].price.trim()) return;
      const cents = centsFrom(prices[c].price);
      const vat = parseNumber(prices[c].vat);
      if (cents == null || cents < 0) errs[`price.${c}`] = "Enter a price like 14.50, or leave it empty.";
      else if (vat == null || vat < 0 || vat > 100) errs[`price.${c}`] = "Enter the VAT rate, for example 12.";
      else priceList.push({ channel: c, priceCents: cents, vatPercent: vat });
    });
    const used = parts.filter((p) => p.target);
    // Errors go on the part as shown: parts with nothing chosen are left out of what is sent.
    const shownAt = (i: number) => parts.indexOf(used[i]!);
    const components = used.map((p, i) => {
      const n = parseNumber(p.qty);
      if (n == null || n <= 0) errs[`components.${shownAt(i)}`] = "Enter an amount.";
      const [kind, ref] = p.target.split(":") as ["r" | "i", string];
      return kind === "r" ? { recipeId: ref, qty: n ?? 0 } : { ingredientId: ref, qty: n ?? 0, unit: p.unit };
    });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = { name, category: category || null, targetPercent: t, prices: priceList, components };
    try {
      if (id) {
        await api(`/kitchen/menu/${id}`, { method: "PUT", body });
        go(`menu/${id}`);
      } else {
        const r = await api<{ id: string }>("/kitchen/menu", { method: "POST", body });
        go(`menu/${r.id}`);
      }
    } catch (err) {
      const field =
        err instanceof ApiError && err.field
          ? err.field
              .replace(/^prices\.(\d)\..*/, (_, i: string) => `price.${priceList[Number(i)]?.channel}`)
              .replace(/\.(qty|unit)$/, "")
              .replace(/^components\.(\d+)$/, (_, i: string) => `components.${shownAt(Number(i))}`)
          : "form";
      setErrors({ [field]: err instanceof Error ? err.message : "Something went wrong." });
    } finally {
      setBusy(false);
    }
  }

  const tax = settings?.pricesIncludeTax ?? true;
  return (
    <>
      <ScreenHeader kicker="Menu" title={id ? "Edit dish" : "New dish"} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField label="Name" value={name} onChange={setName} error={errors.name} required />
          <TextField label="Category (optional)" value={category} onChange={setCategory} hint="For example Starters or Brunch" />
          <TextField
            label="Food cost target, % (optional)"
            value={target}
            onChange={setTarget}
            inputMode="decimal"
            error={errors.targetPercent}
            hint={settings ? `Leave empty to use your usual ${settings.targetPercent}%` : ""}
          />
          <h2 className="fc-h2">Prices</h2>
          <p className="fc-line__sub">
            {tax ? "Prices as on the menu, VAT included." : "Prices before tax."} Leave a channel empty if you don't sell the dish there.
          </p>
          {prices ? (
            CHANNELS.map((c) => (
              <div key={c} className="fc-row">
                <TextField
                  label={CHANNEL_NAME[c]}
                  value={prices[c].price}
                  onChange={(v) => setPrice(c, { price: v })}
                  inputMode="decimal"
                  error={errors[`price.${c}`]}
                />
                <TextField label="VAT %" value={prices[c].vat} onChange={(v) => setPrice(c, { vat: v })} inputMode="decimal" />
              </div>
            ))
          ) : (
            <p>Loading…</p>
          )}
          <h2 className="fc-h2">On the plate</h2>
          {parts.map((p, i) => (
            <fieldset key={p.key} className="fc-lineedit">
              <legend>Part {i + 1}</legend>
              <SelectField
                label="Recipe or ingredient"
                value={p.target}
                onChange={(v) => setPart(p.key, { target: v })}
                options={options}
                error={errors[`components.${i}`]}
              />
              <div className="fc-row">
                <TextField
                  label={p.target.startsWith("r:") ? "Servings" : "Amount"}
                  value={p.qty}
                  onChange={(v) => setPart(p.key, { qty: v })}
                  inputMode="decimal"
                />
                {p.target.startsWith("r:") ? null : (
                  <SelectField
                    label="Unit"
                    value={p.unit}
                    onChange={(v) => setPart(p.key, { unit: v })}
                    options={UNITS.map((u) => ({ value: u, label: u }))}
                  />
                )}
              </div>
              <Button variant="secondary" onClick={() => setParts((ps) => ps.filter((x) => x.key !== p.key))}>
                Remove part {i + 1}
              </Button>
            </fieldset>
          ))}
          <Button variant="secondary" onClick={() => setParts((ps) => [...ps, blankPart()])}>
            Add a part
          </Button>
          <Actions>
            <Button type="submit" disabled={busy || !prices}>
              {busy ? "Saving…" : "Save dish"}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? `menu/${id}` : "menu")}>
              Cancel
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}

export function MenuSettingsForm({ go }: { go: (path: string) => void }) {
  const [target, setTarget] = useState("");
  const [vat, setVat] = useState<Record<Channel, string> | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<MenuSettings>("/kitchen/menu-settings").then(
      (s) => {
        setTarget(String(s.targetPercent));
        setVat(Object.fromEntries(CHANNELS.map((c) => [c, String(s.vat[c])])) as Record<Channel, string>);
      },
      (e: Error) => setErrors({ form: e.message }),
    );
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!vat) return;
    setBusy(true);
    try {
      await api("/kitchen/menu-settings", {
        method: "PUT",
        body: { targetPercent: parseNumber(target), vat: Object.fromEntries(CHANNELS.map((c) => [c, parseNumber(vat[c])])) },
      });
      go("menu");
    } catch (err) {
      setErrors({
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker="Menu" title="Target and VAT" />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField
            label="Usual food cost target, %"
            value={target}
            onChange={setTarget}
            inputMode="decimal"
            error={errors.targetPercent}
            hint="Dishes use this unless they have their own target"
          />
          <h2 className="fc-h2">VAT for new dishes</h2>
          {vat ? (
            CHANNELS.map((c) => (
              <TextField
                key={c}
                label={`${CHANNEL_NAME[c]}, %`}
                value={vat[c]}
                onChange={(v) => setVat({ ...vat, [c]: v })}
                inputMode="decimal"
                error={errors[`vat.${c}`]}
              />
            ))
          ) : (
            <p>Loading…</p>
          )}
          <p className="fc-line__sub">Changing these doesn't change dishes you already saved.</p>
          <Actions>
            <Button type="submit" disabled={busy || !vat}>
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button variant="secondary" onClick={() => go("menu")}>
              Cancel
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
