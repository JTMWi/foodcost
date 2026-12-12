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
  numberFormatter,
  textsOf,
} from "@foodcost/ui";
import { api, ApiError, costReportHref, editsMenu, seesCosts } from "../api.ts";
import { Labels, type LabelView } from "./Labels.tsx";
import { CostTrend } from "./PriceHistory.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import { money, parseNumber, qty, UNITS } from "../format.ts";
import type { Ingredient } from "./Prices.tsx";
import en from "../locales/en/menu.json";

const t = textsOf("web", en);

type Channel = "dine_in" | "takeaway" | "delivery";
const CHANNELS: Channel[] = ["dine_in", "takeaway", "delivery"];
const CHANNEL_NAME = (): Record<Channel, string> => ({
  dine_in: t("menu.dineIn"),
  takeaway: t("menu.takeaway"),
  delivery: t("menu.delivery"),
});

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

const pct = (n: number) => `${numberFormatter({ maximumFractionDigits: 1 }).format(n)}%`;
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
            ? `${items.length} ${t("menu.dishes", { count: items.length })}${costs && overCount ? t("menu.overTarget", { overCount }) : ""}`
            : t("menu.loading")
        }
        title={t("menu.menu")}
      />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <TextField label={t("menu.findADish")} type="search" value={q} onChange={setQ} />
        {costs && overCount ? (
          <FilterChips
            label={t("menu.show")}
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: t("menu.all") },
              { value: "over", label: t("menu.overTarget2", { overCount }) },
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
                <Missing>{t("menu.noPriceYet")}</Missing>
              ) : (
                <>
                  {money(m.main.priceCents, currency)}
                  <span className={over(m) ? "fc-delta--bad fc-block" : "fc-line__sub"}>
                    {m.main.foodCostPercent == null
                      ? t("menu.noCostYet")
                      : t("menu.foodCost", { foodCostPercent: pct(m.main.foodCostPercent) })}
                  </span>
                </>
              )
            }
          />
        ))}
        {items && shown.length === 0 ? <p>{items.length === 0 ? t("menu.noDishesYet") : t("menu.nothingMatches", { q })}</p> : null}
        {editsMenu(role) ? (
          <Actions>
            <Button onClick={() => go("menu/new")}>{t("menu.addADish")}</Button>
            <Button variant="secondary" onClick={() => go("menu/settings")}>
              {t("menu.targetAndVat")}
            </Button>
          </Actions>
        ) : null}
        {costs && items?.length ? (
          <Actions>
            <ButtonLink href={costReportHref("menu")} download>
              {t("menu.downloadMenuCostsCsv")}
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
        <p>{t("menu.loading")}</p>
      </Body>
    );
  const f = m.channels?.find((c) => c.channel === channel) ?? m.channels?.[0];
  const cost = m.cost;
  return (
    <>
      <ScreenHeader kicker={m.category ? t("menu.menu2", { category: m.category }) : t("menu.menu")} title={m.name} />
      <Body>
        {m.channels && m.channels.length > 1 ? (
          <FilterChips
            label={t("menu.salesChannel")}
            value={f!.channel}
            onChange={setChannel}
            options={m.channels.map((c) => ({ value: c.channel, label: CHANNEL_NAME()[c.channel] }))}
          />
        ) : null}
        {cost && f && f.foodCostPercent != null ? (
          <Meter label={t("menu.foodCost2")} value={f.foodCostPercent} target={m.targetPercent} />
        ) : null}
        {cost && !f ? <Notice>{t("menu.thisDishHasNoPriceYet")}</Notice> : null}
        {cost?.incompleteComponents ? <Notice>{t("menu.somePartsHaveNoUsablePrice")}</Notice> : null}
        {f && cost ? (
          <>
            <Line
              label={t("menu.priceOnTheMenu", { value: m.channels!.length === 1 ? `, ${CHANNEL_NAME()[f.channel].toLowerCase()}` : "" })}
              value={money(f.grossCents, currency)}
            />
            <Line label={t("menu.vat", { vatPercent: pct(f.vatPercent) })} value={money(f.grossCents - f.netCents, currency)} />
            <Line label={t("menu.netPrice")} value={money(f.netCents, currency)} />
            <Line label={t("menu.costOfOnePlate")} value={money(cost.cents, currency)} />
            <Line total label={t("menu.youKeep")} value={money(f.marginCents ?? f.netCents, currency)} />
            {f.meetsTarget === false && f.suggestedGrossCents != null ? (
              <p className="fc-line__sub">
                {t("menu.atFoodCostTheMenuPrice", {
                  targetPercent: pct(m.targetPercent),
                  suggestedGrossCents: money(f.suggestedGrossCents, currency),
                })}
              </p>
            ) : null}
          </>
        ) : null}
        <h2 className="fc-h2">{t("menu.onThePlate")}</h2>
        {m.components.map((c) => (
          <Line
            key={c.id}
            {...(cost ? { status: c.costCents == null || c.incomplete ? ("attention" as const) : ("good" as const) } : {})}
            label={`${qty(c.qty)} ${c.recipeId ? t("menu.servings", { count: c.qty }) : c.unit} ${c.name}`}
            {...(cost && c.incomplete ? { sub: t("menu.someOfThisRecipeSLines") } : {})}
            value={cost ? c.costCents == null ? <Missing>{t("menu.noPrice")}</Missing> : money(c.costCents, currency) : ""}
          />
        ))}
        {m.components.length === 0 ? (
          <p>{t("menu.nothingOnThePlateYet")}</p>
        ) : (
          <>
            {cost ? <CostTrend path={`/kitchen/menu/${id}/cost-trend`} currency={currency} per={t("menu.perPortion")} /> : null}
            <Labels labels={m.labels} per="portion" />
          </>
        )}
        {editsMenu(role) ? (
          <Actions>
            <Button onClick={() => go(`menu/${id}/edit`)}>{t("menu.editDish")}</Button>
          </Actions>
        ) : null}
        {editsMenu(role) ? (
          <DeleteButton
            label={t("menu.deleteThisDish")}
            confirm={t("menu.yesDelete", { name: m.name })}
            onDelete={async () => {
              const out = await api<{ batchId: string }>(`/kitchen/menu/${id}`, { method: "DELETE" });
              offerUndo(t("menu.deletedFromTheMenu", { name: m.name }), out.batchId, `menu/${id}`);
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
        setErrors({ form: e instanceof Error ? e.message : t("menu.couldnTLoadTheDish") });
      }
    })();
  }, [id]);

  const options = [
    { value: "", label: t("menu.choose") },
    ...recipes.map((r) => ({ value: `r:${r.id}`, label: t("menu.recipe", { name: r.name }) })),
    ...ingredients.map((i) => ({ value: `i:${i.id}`, label: i.name })),
  ];
  const setPart = (key: string, patch: Partial<Part>) => setParts((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const setPrice = (c: Channel, patch: Partial<PriceDraft[Channel]>) =>
    setPrices((ps) => (ps ? { ...ps, [c]: { ...ps[c], ...patch } } : ps));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!prices) return;
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = t("menu.giveTheDishAName");
    const wanted = target.trim() ? parseNumber(target) : null;
    if (target.trim() && (wanted == null || wanted <= 0 || wanted >= 100)) errs.targetPercent = t("menu.enterAPercentageBetween1And");
    const priceList: { channel: Channel; priceCents: number; vatPercent: number }[] = [];
    CHANNELS.forEach((c) => {
      if (!prices[c].price.trim()) return;
      const cents = centsFrom(prices[c].price);
      const vat = parseNumber(prices[c].vat);
      if (cents == null || cents < 0) errs[`price.${c}`] = t("menu.enterAPriceLike1450");
      else if (vat == null || vat < 0 || vat > 100) errs[`price.${c}`] = t("menu.enterTheVatRateForExample");
      else priceList.push({ channel: c, priceCents: cents, vatPercent: vat });
    });
    const used = parts.filter((p) => p.target);
    // Errors go on the part as shown: parts with nothing chosen are left out of what is sent.
    const shownAt = (i: number) => parts.indexOf(used[i]!);
    const components = used.map((p, i) => {
      const n = parseNumber(p.qty);
      if (n == null || n <= 0) errs[`components.${shownAt(i)}`] = t("menu.enterAnAmount");
      const [kind, ref] = p.target.split(":") as ["r" | "i", string];
      return kind === "r" ? { recipeId: ref, qty: n ?? 0 } : { ingredientId: ref, qty: n ?? 0, unit: p.unit };
    });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = { name, category: category || null, targetPercent: wanted, prices: priceList, components };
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
      setErrors({ [field]: err instanceof Error ? err.message : t("menu.somethingWentWrong") });
    } finally {
      setBusy(false);
    }
  }

  const tax = settings?.pricesIncludeTax ?? true;
  return (
    <>
      <ScreenHeader kicker={t("menu.menu")} title={id ? t("menu.editDish") : t("menu.newDish")} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField label={t("menu.name")} value={name} onChange={setName} error={errors.name} required />
          <TextField
            label={t("menu.categoryOptional")}
            value={category}
            onChange={setCategory}
            hint={t("menu.forExampleStartersOrBrunch")}
          />
          <TextField
            label={t("menu.foodCostTargetOptional")}
            value={target}
            onChange={setTarget}
            inputMode="decimal"
            error={errors.targetPercent}
            hint={settings ? t("menu.leaveEmptyToUseYourUsual", { targetPercent: settings.targetPercent }) : ""}
          />
          <h2 className="fc-h2">{t("menu.prices")}</h2>
          <p className="fc-line__sub">
            {tax ? t("menu.pricesAsOnTheMenuVat") : t("menu.pricesBeforeTax")} {t("menu.leaveAChannelEmptyIfYou")}
          </p>
          {prices ? (
            CHANNELS.map((c) => (
              <div key={c} className="fc-row">
                <TextField
                  label={CHANNEL_NAME()[c]}
                  value={prices[c].price}
                  onChange={(v) => setPrice(c, { price: v })}
                  inputMode="decimal"
                  error={errors[`price.${c}`]}
                />
                <TextField label={t("menu.vat2")} value={prices[c].vat} onChange={(v) => setPrice(c, { vat: v })} inputMode="decimal" />
              </div>
            ))
          ) : (
            <p>{t("menu.loading")}</p>
          )}
          <h2 className="fc-h2">{t("menu.onThePlate")}</h2>
          {parts.map((p, i) => (
            <fieldset key={p.key} className="fc-lineedit">
              <legend>{t("menu.part", { value: i + 1 })}</legend>
              <SelectField
                label={t("menu.recipeOrIngredient")}
                value={p.target}
                onChange={(v) => setPart(p.key, { target: v })}
                options={options}
                error={errors[`components.${i}`]}
              />
              <div className="fc-row">
                <TextField
                  label={p.target.startsWith("r:") ? t("menu.servings2") : t("menu.amount")}
                  value={p.qty}
                  onChange={(v) => setPart(p.key, { qty: v })}
                  inputMode="decimal"
                />
                {p.target.startsWith("r:") ? null : (
                  <SelectField
                    label={t("menu.unit")}
                    value={p.unit}
                    onChange={(v) => setPart(p.key, { unit: v })}
                    options={UNITS.map((u) => ({ value: u, label: u }))}
                  />
                )}
              </div>
              <Button variant="secondary" onClick={() => setParts((ps) => ps.filter((x) => x.key !== p.key))}>
                {t("menu.removePart", { value: i + 1 })}
              </Button>
            </fieldset>
          ))}
          <Button variant="secondary" onClick={() => setParts((ps) => [...ps, blankPart()])}>
            {t("menu.addAPart")}
          </Button>
          <Actions>
            <Button type="submit" disabled={busy || !prices}>
              {busy ? t("menu.saving") : t("menu.saveDish")}
            </Button>
            <Button variant="secondary" onClick={() => go(id ? `menu/${id}` : "menu")}>
              {t("menu.cancel")}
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
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : t("menu.somethingWentWrong"),
      });
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("menu.menu")} title={t("menu.targetAndVat")} />
      <Body>
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <TextField
            label={t("menu.usualFoodCostTarget")}
            value={target}
            onChange={setTarget}
            inputMode="decimal"
            error={errors.targetPercent}
            hint={t("menu.dishesUseThisUnlessTheyHave")}
          />
          <h2 className="fc-h2">{t("menu.vatForNewDishes")}</h2>
          {vat ? (
            CHANNELS.map((c) => (
              <TextField
                key={c}
                label={`${CHANNEL_NAME()[c]}, %`}
                value={vat[c]}
                onChange={(v) => setVat({ ...vat, [c]: v })}
                inputMode="decimal"
                error={errors[`vat.${c}`]}
              />
            ))
          ) : (
            <p>{t("menu.loading")}</p>
          )}
          <p className="fc-line__sub">{t("menu.changingTheseDoesnTChangeDishes")}</p>
          <Actions>
            <Button type="submit" disabled={busy || !vat}>
              {busy ? t("menu.saving") : t("menu.save")}
            </Button>
            <Button variant="secondary" onClick={() => go("menu")}>
              {t("menu.cancel")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
