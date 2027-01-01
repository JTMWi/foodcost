import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  useLeaveWarning,
  Actions,
  Arranged,
  Body,
  Button,
  ButtonLink,
  Check,
  FilterChips,
  Line,
  LinkLine,
  Meter,
  Missing,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  numberFormatter,
  useRecord,
  textsOf,
  unitShort,
  type PagePart,
} from "@foodcost/ui";
import { api, ApiError, costReportHref, editsMenu, makesScreenMenus, seesCosts } from "../api.ts";
import { PhotoEditor, PhotoGallery } from "./Photos.tsx";
import { GapIcons, IngredientFold, Labels, type LabelView, type LineGaps } from "./Labels.tsx";
import { CostTrend } from "./PriceHistory.tsx";
import { DeleteButton, offerUndo } from "../undo.tsx";
import { Tick, useTicks } from "../cooking.tsx";
import { isUnit, UNITS as UNIT_SIZES } from "@foodcost/costing";
import { money, parseNumber, qty, unitOptions, UNITS } from "../format.ts";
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
  customerDescription: string | null;
  servingInstructions?: string | null;
  servingPhotos?: string[];
  hidden: boolean;
  soldOut: boolean;
  dailyLimit?: number | null;
  soldToday?: number | null;
  limitReached?: boolean;
  targetPercent: number;
  components: {
    id: string;
    recipeId: string | null;
    ingredientId: string | null;
    name: string;
    /** A recipe: servings when `unit` is "serving", else an amount of what the recipe makes. */
    qty: number;
    unit: string;
    /** A recipe taken by amount: how many servings that is. */
    servings?: number | null;
    costCents?: number | null;
    problem?: string;
    incomplete?: boolean;
    /** What the part lacks: unchecked allergens, nutrition left out of the numbers. */
    gaps?: LineGaps;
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

/**
 * A small bar for a dish in the list: its food cost against the target, the target marked by a line two thirds along,
 * so a dish a half over target still fits. Green within the target, red past it, and plain while a part has no cost
 * yet, because the percentage is then too low to call good.
 */
export function DishCostBar({ percent, target, partial }: { percent: number; target: number; partial: boolean }) {
  const over = percent > target;
  const width = Math.max(0, Math.min(100, (percent / (target * 1.5)) * 100));
  const verdict = partial ? t("menu.barPartial") : over ? t("menu.barOver") : t("menu.barWithin");
  return (
    <span
      className="fc-dishbar"
      role="meter"
      aria-label={t("menu.foodCost2")}
      aria-valuemin={0}
      aria-valuemax={Math.round(target * 1.5)}
      aria-valuenow={Math.round(percent * 10) / 10}
      aria-valuetext={t("menu.barText", { percent: pct(percent), target: pct(target), verdict })}
    >
      <span
        className={
          partial ? "fc-dishbar__fill" : over ? "fc-dishbar__fill fc-dishbar__fill--over" : "fc-dishbar__fill fc-dishbar__fill--good"
        }
        style={{ width: `${width}%` }}
      />
      <span className="fc-dishbar__target" />
    </span>
  );
}

export function MenuList({ currency, role, go }: { currency: string; role: string; go: (path: string) => void }) {
  const [items, setItems] = useState<MenuListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<"all" | "over">("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [making, setMaking] = useState(false);
  useEffect(() => {
    api<MenuListItem[]>("/kitchen/menu").then(setItems, (e: Error) => setError(e.message));
  }, []);
  const over = (m: MenuListItem) => m.main?.meetsTarget === false;
  const overCount = items?.filter(over).length ?? 0;
  const shown = (items ?? [])
    .filter((m) => m.name.toLowerCase().includes(q.trim().toLowerCase()))
    .filter((m) => filter === "all" || over(m));
  const costs = seesCosts(role);
  const mayPick = makesScreenMenus(role);
  const allShownPicked = shown.length > 0 && shown.every((m) => picked.includes(m.id));
  const flip = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const pickAllShown = () =>
    setPicked((p) =>
      allShownPicked
        ? p.filter((id) => !shown.some((m) => m.id === id))
        : [...p, ...shown.map((m) => m.id).filter((id) => !p.includes(id))],
    );
  // Picked dishes go into a new screen menu in the order of the list, which the back office then lets the person change.
  async function makeMenu() {
    setMaking(true);
    setError(null);
    try {
      const dishIds = (items ?? []).map((m) => m.id).filter((id) => picked.includes(id));
      const name = t("menu.newScreenMenuName", { date: new Date().toISOString().slice(0, 10) });
      const { menu } = await api<{ menu: { id: string } }>("/kitchen/menus", { method: "POST", body: { name, dishIds } });
      window.location.assign(`/admin/#menus/${menu.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setMaking(false);
    }
  }
  // The search box and the filter row go to the page part by name: the business's template says where they stand.
  const pieces: PagePart[] = [
    { block: "search", node: <TextField label={t("menu.findADish")} type="search" value={q} onChange={setQ} /> },
    ...(costs && overCount
      ? [
          {
            block: "filterRow" as const,
            node: (
              <FilterChips
                label={t("menu.show")}
                value={filter}
                onChange={setFilter}
                options={[
                  { value: "all", label: t("menu.all") },
                  { value: "over", label: t("menu.overTarget2", { overCount }) },
                ]}
              />
            ),
          },
        ]
      : []),
  ];
  return (
    <>
      <ScreenHeader
        kicker={
          items
            ? costs && overCount
              ? t("menu.overTarget", { count: items.length, overCount })
              : t("menu.dishes", { count: items.length })
            : t("menu.loading")
        }
        title={t("menu.menu")}
        actionMenu={
          editsMenu(role) ? (
            <>
              <Button onClick={() => go("menu/new")}>{t("menu.addADish")}</Button>
              <Button variant="secondary" onClick={() => go("menu/settings")}>
                {t("menu.targetAndVat")}
              </Button>
              {mayPick && picked.length ? (
                <Button variant="secondary" disabled={making} onClick={() => void makeMenu()}>
                  {t("menu.makeScreenMenu", { count: picked.length })}
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      />
      <Arranged kind="staff" page="list" parts={pieces}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {mayPick && shown.length ? <Check label={t("menu.selectAllShown")} checked={allShownPicked} onChange={pickAllShown} /> : null}
        {shown.map((m) => (
          <div key={m.id} className={mayPick ? "fc-pickrow" : undefined}>
            {mayPick ? (
              <Check bare label={t("menu.pick", { name: m.name })} checked={picked.includes(m.id)} onChange={() => flip(m.id)} />
            ) : null}
            <LinkLine
              href={`#menu/${m.id}`}
              onOpen={() => go(`menu/${m.id}`)}
              label={<strong>{m.name}</strong>}
              sub={m.category ?? ""}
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
                    {m.main.foodCostPercent == null ? null : (
                      <DishCostBar percent={m.main.foodCostPercent} target={m.targetPercent} partial={!!m.incompleteComponents} />
                    )}
                  </>
                )
              }
            />
          </div>
        ))}
        {items && shown.length === 0 ? <p>{items.length === 0 ? t("menu.noDishesYet") : t("menu.nothingMatches", { q })}</p> : null}
        {costs && items?.length ? (
          <Actions>
            <ButtonLink href={costReportHref("menu")} download>
              {t("menu.downloadMenuCostsCsv")}
            </ButtonLink>
          </Actions>
        ) : null}
      </Arranged>
    </>
  );
}

/**
 * The quick way to change a dish's daily limit and today's count at one site. A typed count is written as a correction of the day
 * (what is on open orders counts too), so the figure typed is the figure shown afterwards.
 */
function DailyLimitPanel({ dish, onChanged }: { dish: MenuItemView; onChanged: (m: MenuItemView) => void }) {
  const [sites, setSites] = useState<{ id: string; name: string }[]>([]);
  const [siteId, setSiteId] = useState("");
  const [limit, setLimit] = useState(dish.dailyLimit == null ? "" : String(dish.dailyLimit));
  const [sold, setSold] = useState(String(dish.soldToday ?? 0));
  const [error, setError] = useState("");
  useEffect(() => {
    void api<{ id: string; name: string }[]>("/kitchen/sites").then(
      (list) => {
        setSites(list);
        setSiteId((now) => now || list[0]?.id || "");
      },
      () => setSites([]),
    );
  }, []);
  const load = async (site: string) => {
    const fresh = await api<MenuItemView>(`/kitchen/menu/${dish.id}?siteId=${encodeURIComponent(site)}`);
    onChanged(fresh);
    setLimit(fresh.dailyLimit == null ? "" : String(fresh.dailyLimit));
    setSold(String(fresh.soldToday ?? 0));
  };
  const save = async () => {
    setError("");
    const wholeLimit = limit.trim() === "" ? null : Number(limit);
    if (wholeLimit !== null && (!Number.isInteger(wholeLimit) || wholeLimit < 1 || wholeLimit > 100000))
      return setError(t("menu.enterAWholeNumberFrom1"));
    const wholeSold = sold.trim() === "" ? null : Number(sold);
    if (wholeSold !== null && (!Number.isInteger(wholeSold) || wholeSold < 0)) return setError(t("menu.soldIsAWholeNumber"));
    try {
      const out = await api<{ batchId: string }>(`/kitchen/menu/${dish.id}/daily-limit`, {
        method: "PUT",
        body: { dailyLimit: wholeLimit, sold: wholeSold, siteId },
      });
      await load(siteId);
      offerUndo(t("menu.dailyLimitSaved", { name: dish.name }), out.batchId, `menu/${dish.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      <h2 className="fc-h2">{t("menu.dailyLimitTitle")}</h2>
      {sites.length > 1 ? (
        <SelectField
          label={t("menu.site")}
          value={siteId}
          onChange={(v) => {
            setSiteId(v);
            void load(v);
          }}
          options={sites.map((x) => ({ value: x.id, label: x.name }))}
        />
      ) : null}
      <TextField label={t("menu.dailyLimitOptional")} inputMode="numeric" value={limit} onChange={setLimit} />
      <TextField label={t("menu.soldTodayLabel")} inputMode="numeric" value={sold} onChange={setSold} hint={t("menu.soldTodayHint")} />
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Actions>
        <Button variant="secondary" onClick={() => void save()}>
          {t("menu.saveLimitAndCount")}
        </Button>
      </Actions>
    </>
  );
}

export function MenuDetail({ id, currency, role, go }: { id: string; currency: string; role: string; go: (path: string) => void }) {
  const [m, setM] = useState<MenuItemView | null>(null);
  const ticks = useTicks(id);
  const [error, setError] = useState<string | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  useEffect(() => {
    api<MenuItemView>(`/kitchen/menu/${id}`).then(setM, (e: Error) => setError(e.message));
  }, [id]);
  if (error)
    return (
      <Body>
        <Notice tone="error" toast>
          {error}
        </Notice>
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
              label={
                m.channels!.length === 1
                  ? t("menu.priceOnTheMenuFor", { channel: CHANNEL_NAME()[f.channel].toLowerCase() })
                  : t("menu.priceOnTheMenu")
              }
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
        {m.servingInstructions || m.servingPhotos?.length ? (
          <>
            <h2 className="fc-h2">{t("menu.howServed")}</h2>
            <PhotoGallery ids={m.servingPhotos ?? []} />
            {m.servingInstructions ? <p className="fc-served">{m.servingInstructions}</p> : null}
          </>
        ) : null}
        {m.components.length && ticks.count ? (
          <div className="fc-chips">
            <button type="button" className="fc-chip" onClick={ticks.clear}>
              {t("menu.clearTicks")}
            </button>
          </div>
        ) : null}
        {m.components.length ? (
          <IngredientFold title={t("menu.parts", { count: m.components.length })} gaps={m.components.map((c) => c.gaps)}>
            {(showNutrition) =>
              m.components.map((c) => (
                <Line
                  key={c.id}
                  {...(cost ? { status: c.costCents == null || c.incomplete ? ("attention" as const) : ("good" as const) } : {})}
                  label={
                    <Tick
                      ticks={ticks}
                      id={c.id}
                    >{`${qty(c.qty)} ${c.unit === SERVING ? t("menu.servings", { count: c.qty }) : unitShort(c.unit)} ${c.name}`}</Tick>
                  }
                  {...partSub(c, !!cost, showNutrition)}
                  value={cost ? c.costCents == null ? <Missing>{t("menu.noPrice")}</Missing> : money(c.costCents, currency) : ""}
                />
              ))
            }
          </IngredientFold>
        ) : (
          <h2 className="fc-h2">{t("menu.onThePlate")}</h2>
        )}
        {m.components.length === 0 ? (
          <p>{t("menu.nothingOnThePlateYet")}</p>
        ) : (
          <>
            {cost ? <CostTrend path={`/kitchen/menu/${id}/cost-trend`} currency={currency} per="portion" /> : null}
            <Labels
              labels={m.labels}
              per="portion"
              go={go}
              role={role}
              count={new Set(m.components.map((c) => c.recipeId ?? c.ingredientId)).size}
            />
          </>
        )}
        {m.hidden ? <p className="fc-line__sub">{t("menu.hiddenFromScreens")}</p> : null}
        {editsMenu(role) ? (
          <Actions>
            <Button
              variant="secondary"
              onClick={async () => {
                const out = await api<{ batchId: string }>(`/kitchen/menu/${id}/sold-out`, {
                  method: "PUT",
                  body: { soldOut: !m.soldOut },
                });
                setM({ ...m, soldOut: !m.soldOut });
                offerUndo(
                  m.soldOut ? t("menu.backOnTheMenu", { name: m.name }) : t("menu.markedSoldOut", { name: m.name }),
                  out.batchId,
                  `menu/${id}`,
                );
              }}
            >
              {m.soldOut ? t("menu.backOnTheMenuButton") : t("menu.markSoldOut")}
            </Button>
          </Actions>
        ) : null}
        {m.soldOut ? <Notice>{t("menu.soldOutNotice")}</Notice> : null}
        {editsMenu(role) ? (
          <DailyLimitPanel dish={m} onChanged={setM} />
        ) : m.dailyLimit != null ? (
          <p className="fc-line__sub">{t("menu.soldTodayOf", { sold: m.soldToday ?? 0, limit: m.dailyLimit })}</p>
        ) : null}
        {m.limitReached && !m.soldOut ? <Notice>{t("menu.limitReachedNotice")}</Notice> : null}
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

/** `unit` of a recipe part: "serving", or a unit of what the recipe makes. */
type Part = { key: string; target: string; qty: string; unit: string };
const SERVING = "serving";
const sameKind = (unit: string) => (isUnit(unit) ? UNITS.filter((u) => UNIT_SIZES[u].kind === UNIT_SIZES[unit].kind) : []);
/** Under a part on the dish's page: an amount of a recipe says how many servings it is, or why that can't be said. */
function partSub(c: MenuItemView["components"][number], cost: boolean, showNutrition: boolean): { sub?: ReactNode } {
  const words = [
    c.recipeId && c.unit !== SERVING
      ? c.servings == null
        ? t("menu.amountNeedsMakes")
        : t("menu.thatIsServings", { servings: qty(Math.round(c.servings * 100) / 100), count: c.servings })
      : null,
    cost && c.incomplete ? t("menu.someOfThisRecipeSLines") : null,
  ].filter((x): x is string => !!x);
  const marked = c.gaps?.allergens || (showNutrition && c.gaps?.nutrition);
  if (!words.length && !marked) return {};
  return {
    sub: (
      <>
        {words.join(". ")}
        <GapIcons gaps={c.gaps} nutrition={showNutrition} />
      </>
    ),
  };
}
type RecipeChoice = { id: string; name: string; yield: { qty: number; unit: string } | null };
type PriceDraft = Record<Channel, { price: string; vat: string }>;
let partKey = 0;
const blankPart = (): Part => ({ key: String(++partKey), target: "", qty: "1", unit: "g" });

export function MenuEditor({ id, go }: { id: string | null; go: (path: string) => void }) {
  // The dish and the settings are loaded before the form is drawn (hardening plan 2.2).
  const record = useRecord(async () => {
    const settings = await api<MenuSettings>("/kitchen/menu-settings");
    const item = id ? await api<MenuItemView>(`/kitchen/menu/${id}`) : null;
    return { settings, item };
  }, id ?? "new");
  return <RecordGate record={record}>{(initial) => <MenuEditorForm id={id} go={go} initial={initial!} />}</RecordGate>;
}

function MenuEditorForm({
  id,
  go,
  initial: { settings, item: m },
}: {
  id: string | null;
  go: (path: string) => void;
  initial: { settings: MenuSettings; item: MenuItemView | null };
}) {
  const [name, setName] = useState(m?.name ?? "");
  const [category, setCategory] = useState(m?.category ?? "");
  const [target, setTarget] = useState(m?.ownTargetPercent == null ? "" : String(m.ownTargetPercent));
  const [description, setDescription] = useState(m?.customerDescription ?? "");
  const [served, setServed] = useState(m?.servingInstructions ?? "");
  const [servedPhotos, setServedPhotos] = useState<string[]>(m?.servingPhotos ?? []);
  const [hidden, setHidden] = useState(m?.hidden ?? false);
  const [dailyLimit, setDailyLimit] = useState(m?.dailyLimit == null ? "" : String(m.dailyLimit));
  const [prices, setPrices] = useState<PriceDraft>(() => {
    const draft = Object.fromEntries(CHANNELS.map((c) => [c, { price: "", vat: String(settings.vat[c]) }])) as PriceDraft;
    for (const p of m?.prices ?? []) draft[p.channel] = { price: decimal(p.priceCents), vat: String(p.vatPercent) };
    return draft;
  });
  const [parts, setParts] = useState<Part[]>(() =>
    m?.components.length
      ? m.components.map((c) => ({
          key: String(++partKey),
          target: c.recipeId ? `r:${c.recipeId}` : `i:${c.ingredientId}`,
          qty: String(c.qty),
          unit: c.unit,
        }))
      : [blankPart()],
  );
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [recipes, setRecipes] = useState<RecipeChoice[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setIngredients, () => {});
    api<RecipeChoice[]>("/kitchen/recipes").then(setRecipes, () => {});
  }, []);

  const options = [
    { value: "", label: t("menu.choose") },
    ...recipes.map((r) => ({ value: `r:${r.id}`, label: t("menu.recipe", { name: r.name }) })),
    ...ingredients.map((i) => ({ value: `i:${i.id}`, label: i.name })),
  ];
  const setPart = (key: string, patch: Partial<Part>) => setParts((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  /** Choosing a recipe starts the part in servings; choosing an ingredient after a recipe goes back to grams. */
  const pick = (p: Part, target: string) =>
    setPart(p.key, { target, unit: target.startsWith("r:") ? SERVING : p.unit === SERVING || p.target.startsWith("r:") ? "g" : p.unit });
  /** A recipe is taken in servings, or in a unit like the one it says it makes ("Makes 2 kg": g, kg, oz, lb). */
  const unitsFor = (p: Part) => {
    if (!p.target.startsWith("r:")) return unitOptions();
    const made = recipes.find((r) => `r:${r.id}` === p.target)?.yield;
    const list = [SERVING, ...(made ? sameKind(made.unit) : [])];
    // A unit that was saved stays in the list, so opening the form never changes the dish.
    if (!list.includes(p.unit)) list.push(p.unit);
    return list.map((u) => ({ value: u as string, label: u === SERVING ? t("menu.servings3") : unitShort(u) }));
  };
  const setPrice = (c: Channel, patch: Partial<PriceDraft[Channel]>) => setPrices((ps) => ({ ...ps, [c]: { ...ps[c], ...patch } }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!name.trim()) errs.name = t("menu.giveTheDishAName");
    const wanted = target.trim() ? parseNumber(target) : null;
    const limit = dailyLimit.trim() ? parseNumber(dailyLimit) : null;
    if (dailyLimit.trim() && (limit == null || !Number.isInteger(limit) || limit < 1 || limit > 100000))
      errs.dailyLimit = t("menu.enterAWholeNumberFrom1");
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
      return kind === "r"
        ? { recipeId: ref, qty: n ?? 0, ...(p.unit !== SERVING ? { unit: p.unit } : {}) }
        : { ingredientId: ref, qty: n ?? 0, unit: p.unit };
    });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    const body = {
      name,
      category: category || null,
      targetPercent: wanted,
      customerDescription: description.trim() || null,
      servingInstructions: served.trim() || null,
      servingPhotos: servedPhotos,
      hidden,
      dailyLimit: limit,
      prices: priceList,
      components,
    };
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

  const tax = settings.pricesIncludeTax;
  const leave = useLeaveWarning();
  return (
    <>
      <ScreenHeader kicker={t("menu.menu")} title={id ? t("menu.editDish") : t("menu.newDish")} />
      <Body>
        <form onSubmit={submit} noValidate {...leave}>
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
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
            hint={t("menu.leaveEmptyToUseYourUsual", { targetPercent: settings.targetPercent })}
          />
          <TextField
            label={t("menu.descriptionForGuests")}
            value={description}
            onChange={setDescription}
            hint={t("menu.descriptionForGuestsHint")}
          />
          <TextField
            label={t("menu.dailyLimitOptional")}
            value={dailyLimit}
            onChange={setDailyLimit}
            inputMode="numeric"
            error={errors.dailyLimit}
            hint={t("menu.dailyLimitHint")}
          />
          <FilterChips
            label={t("menu.showOnMenuScreens")}
            value={hidden ? "no" : "yes"}
            onChange={(v) => setHidden(v === "no")}
            options={[
              { value: "yes", label: t("menu.yes") },
              { value: "no", label: t("menu.no") },
            ]}
          />
          <div className="fc-field">
            <label htmlFor="dish-served">{t("menu.howServedField")}</label>
            <textarea id="dish-served" rows={4} maxLength={2000} value={served} onChange={(e) => setServed(e.target.value)} />
            <span className="fc-field__hint">{t("menu.howServedHint")}</span>
          </div>
          <p className="fc-line__sub">{t("menu.howServedPhotos")}</p>
          <PhotoEditor photos={servedPhotos} onChange={setServedPhotos} of="dish" />
          <h2 className="fc-h2">{t("menu.prices")}</h2>
          <p className="fc-line__sub">
            {tax ? t("menu.pricesAsOnTheMenuVat") : t("menu.pricesBeforeTax")} {t("menu.leaveAChannelEmptyIfYou")}
          </p>
          {CHANNELS.map((c) => (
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
          ))}
          <h2 className="fc-h2">{t("menu.onThePlate")}</h2>
          {parts.map((p, i) => (
            <fieldset key={p.key} className="fc-lineedit">
              <legend>{t("menu.part", { value: i + 1 })}</legend>
              <SelectField
                label={t("menu.recipeOrIngredient")}
                value={p.target}
                onChange={(v) => pick(p, v)}
                options={options}
                error={errors[`components.${i}`]}
              />
              <div className="fc-row">
                <TextField
                  label={p.unit === SERVING ? t("menu.servings2") : t("menu.amount")}
                  value={p.qty}
                  onChange={(v) => setPart(p.key, { qty: v })}
                  inputMode="decimal"
                  required
                />
                <SelectField label={t("menu.unit")} value={p.unit} onChange={(v) => setPart(p.key, { unit: v })} options={unitsFor(p)} />
              </div>
              {p.target.startsWith("r:") && !recipes.find((r) => `r:${r.id}` === p.target)?.yield ? (
                <p className="fc-line__sub">{t("menu.amountHint")}</p>
              ) : null}
              <Button variant="secondary" onClick={() => setParts((ps) => ps.filter((x) => x.key !== p.key))}>
                {t("menu.removePart", { value: i + 1 })}
              </Button>
            </fieldset>
          ))}
          <Button variant="secondary" onClick={() => setParts((ps) => [...ps, blankPart()])}>
            {t("menu.addAPart")}
          </Button>
          <Actions>
            <Button type="submit" disabled={busy}>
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
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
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
