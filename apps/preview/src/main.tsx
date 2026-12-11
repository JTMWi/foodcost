import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import "@foodcost/ui/tokens.css";
import "@foodcost/ui/styles.css";
import "./preview.css";
import {
  Actions,
  AppearanceProvider,
  Body,
  BottomNav,
  Button,
  DENSITIES,
  FilterChips,
  Figure,
  Line,
  Meter,
  MultiFilterChips,
  Missing,
  MODES,
  Screen,
  ScreenHeader,
  Stepper,
  TextField,
  THEME_INFO,
  THEMES,
  parseAppearance,
  useAppearance,
  type Appearance,
} from "@foodcost/ui";

/* Sample data for the preview only. Real data comes from the API in the app. */
const eur = new Intl.NumberFormat("en-IE", { style: "currency", currency: "EUR" });
const money = (cents: number) => eur.format(cents / 100);

const NAV = [
  { id: "recipe", label: "Recipes", href: "#recipe" },
  { id: "prices", label: "Prices", href: "#prices" },
  { id: "menu", label: "Menu", href: "#menu" },
  { id: "stock", label: "Stock", href: "#stock" },
];
type ScreenId = "recipe" | "prices" | "menu" | "stock" | "look";

function RecipeScreen() {
  return (
    <>
      <ScreenHeader kicker="Recipe, 4 servings" title="Shakshuka" />
      <Body>
        <Figure
          value={money(187)}
          caption={
            <>
              per serving
              <br />
              {money(748)} for the batch
            </>
          }
        />
        <Line status="good" label="12 eggs" value={money(324)} />
        <Line status="good" label="800 ml passata" value={money(136)} />
        <Line status="good" label="2 red peppers" value={money(118)} />
        <Line status="good" label="1 onion" value={money(21)} />
        <Line status="attention" label="150 g feta" value={<Missing>No price yet</Missing>} />
        <Line status="good" label="30 ml olive oil" value={money(42)} />
        <Line status="good" label="Cumin, paprika, salt" value={money(7)} />
        <Actions>
          <Button>Make 4 servings</Button>
        </Actions>
      </Body>
    </>
  );
}

const PRICES = [
  { n: "Tomatoes, cherry", sub: "Vanden Bossche, 3 kg box", price: 1140, unit: "up 12%", up: true },
  { n: "Tomato passata", sub: "Metro, 6 × 700 ml", price: 714, unit: "€1.70 / l" },
  { n: "Tomatoes, plum", sub: "Vanden Bossche, 5 kg", price: 980, unit: "€1.96 / kg" },
  { n: "Tonka beans", sub: "No vendor yet", price: null, unit: "" },
  { n: "Tortilla wraps", sub: "Metro, 18 pieces", price: 429, unit: "€0.24 each" },
];

function PricesScreen() {
  const [q, setQ] = useState("to");
  const [filter, setFilter] = useState<"all" | "missing" | "up">("all");
  const rows = PRICES.filter((p) => p.n.toLowerCase().includes(q.toLowerCase().trim())).filter((p) =>
    filter === "missing" ? p.price === null : filter === "up" ? p.up : true,
  );
  return (
    <>
      <ScreenHeader kicker="142 ingredients, 3 without a price" title="Prices" />
      <Body>
        <TextField label="Find an ingredient" type="search" value={q} onChange={setQ} />
        <FilterChips
          label="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: "All" },
            { value: "missing", label: "No price (3)" },
            { value: "up", label: "Went up" },
          ]}
        />
        {rows.map((p) => (
          <Line
            key={p.n}
            status={p.price === null ? "attention" : p.up ? "bad" : "good"}
            label={<strong>{p.n}</strong>}
            sub={p.sub}
            value={
              p.price === null ? (
                <Missing>No price yet</Missing>
              ) : (
                <>
                  {money(p.price)}
                  <span className={p.up ? "fc-delta--bad" : "fc-line__sub"} style={{ display: "block" }}>
                    {p.unit}
                  </span>
                </>
              )
            }
          />
        ))}
        {rows.length === 0 ? <p>No ingredients match “{q}”. Try fewer letters, or add it as a new ingredient.</p> : null}
        <Actions>
          <Button>Scan an invoice</Button>
        </Actions>
      </Body>
    </>
  );
}

function MenuScreen() {
  const [price, setPrice] = useState(1450);
  const vat = 12;
  const net = Math.round(price / (1 + vat / 100));
  const cost = 231;
  const fc = (cost / net) * 100;
  return (
    <>
      <ScreenHeader kicker="Menu, brunch" title="Shakshuka with sourdough" />
      <Body>
        <Meter label="Food cost" value={fc} target={28} />
        <Line
          label="Price on the menu"
          value={
            <Stepper
              label="menu price"
              value={price / 100}
              step={0.5}
              onChange={(v) => setPrice(Math.round(v * 100))}
              format={(n) => money(n * 100)}
            />
          }
        />
        <Line label={`VAT ${vat}%`} value={money(price - net)} />
        <Line label="Net price" value={money(net)} />
        <Line label="Cost of one plate" value={money(cost)} />
        <Line total label="You keep" value={money(net - cost)} />
        <Actions>
          <Button variant="secondary">Edit VAT or target</Button>
        </Actions>
      </Body>
    </>
  );
}

const LOCATIONS = [
  { value: "cooler", label: "Walk-in cooler" },
  { value: "freezer", label: "Freezer" },
  { value: "dry", label: "Dry store" },
  { value: "bar", label: "Bar" },
] as const;
type LocationId = (typeof LOCATIONS)[number]["value"];

const STOCK: { n: string; unit: string; min: number; start: number; step: number; at: LocationId }[] = [
  { n: "Eggs, free range", unit: "pieces", min: 60, start: 46, step: 1, at: "cooler" },
  { n: "Feta", unit: "kg", min: 1, start: 1.2, step: 0.1, at: "cooler" },
  { n: "Butter, unsalted", unit: "blocks", min: 6, start: 9, step: 1, at: "cooler" },
  { n: "Puff pastry", unit: "sheets", min: 10, start: 14, step: 1, at: "freezer" },
  { n: "Passata", unit: "litres", min: 4, start: 6, step: 1, at: "dry" },
  { n: "Flour, T55", unit: "kg", min: 10, start: 8.5, step: 0.5, at: "dry" },
  { n: "Oat milk", unit: "litres", min: 12, start: 7, step: 1, at: "bar" },
];

function StockScreen() {
  const [qty, setQty] = useState(() => Object.fromEntries(STOCK.map((s) => [s.n, s.start])));
  const [where, setWhere] = useState<LocationId[]>(["cooler"]);
  const shown = STOCK.filter((s) => where.length === 0 || where.includes(s.at));
  const names =
    where.length === 0
      ? "All locations"
      : LOCATIONS.filter((l) => where.includes(l.value))
          .map((l) => l.label)
          .join(", ");
  const one = where.length === 1;
  return (
    <>
      <ScreenHeader kicker="Counting now" title={one ? names : "Stock"} />
      <Body>
        <MultiFilterChips label="Locations" allLabel="All locations" value={where} onChange={setWhere} options={[...LOCATIONS]} />
        {one ? null : (
          <p className="fc-line__sub">
            {names}, {shown.length} items
          </p>
        )}
        {shown.map((s) => {
          const q = qty[s.n] ?? 0;
          const low = q < s.min;
          return (
            <Line
              key={s.n}
              status={low ? "bad" : "good"}
              label={<strong>{s.n}</strong>}
              sub={
                low ? (
                  <span className="fc-delta--bad">Below {s.min}, order now</span>
                ) : (
                  `${s.unit}, keep ${s.min}${one ? "" : ` · ${LOCATIONS.find((l) => l.value === s.at)!.label}`}`
                )
              }
              value={<Stepper label={s.n} value={q} step={s.step} onChange={(v) => setQty({ ...qty, [s.n]: v })} />}
            />
          );
        })}
        <Actions>
          <Button>Scan a barcode</Button>
        </Actions>
      </Body>
    </>
  );
}

function LookScreen() {
  const { appearance, setAppearance } = useAppearance();
  const set = (patch: Partial<Appearance>) => setAppearance({ ...appearance, ...patch });
  return (
    <>
      <ScreenHeader kicker="Account" title="Appearance" />
      <Body>
        <p style={{ marginTop: 0 }}>Choose how Foodcost looks on this device. Everything works the same in every theme.</p>
        <h2 className="pv-h2">Theme</h2>
        <FilterChips
          label="Theme"
          value={appearance.theme}
          onChange={(theme) => set({ theme })}
          options={THEMES.map((t) => ({ value: t, label: THEME_INFO[t].name }))}
        />
        <p className="fc-line__sub">{THEME_INFO[appearance.theme].description}</p>
        <h2 className="pv-h2">Light or dark</h2>
        <FilterChips
          label="Mode"
          value={appearance.mode}
          onChange={(mode) => set({ mode })}
          options={MODES.map((m) => ({ value: m, label: m === "contrast" ? "High contrast" : m[0]!.toUpperCase() + m.slice(1) }))}
        />
        <h2 className="pv-h2">Spacing</h2>
        <FilterChips
          label="Spacing"
          value={appearance.density}
          onChange={(density) => set({ density })}
          options={DENSITIES.map((d) => ({ value: d, label: d === "compact" ? "Compact" : "Comfortable" }))}
        />
      </Body>
    </>
  );
}

function App() {
  const fromHash = (): ScreenId => {
    const h = location.hash.slice(1);
    return (["recipe", "prices", "menu", "stock", "look"] as const).find((s) => s === h) ?? "recipe";
  };
  const [screen, setScreen] = useState<ScreenId>(fromHash);
  const go = (id: string) => {
    const s = id as ScreenId;
    history.replaceState(null, "", `#${s}`);
    setScreen(s);
    window.scrollTo(0, 0);
  };
  return (
    <div className="fc-app">
      <a
        className="pv-look"
        href="#look"
        onClick={(e) => {
          e.preventDefault();
          go(screen === "look" ? "recipe" : "look");
        }}
      >
        {screen === "look" ? "Back to the screens" : "Change the look"}
      </a>
      <Screen>
        {screen === "recipe" && <RecipeScreen />}
        {screen === "prices" && <PricesScreen />}
        {screen === "menu" && <MenuScreen />}
        {screen === "stock" && <StockScreen />}
        {screen === "look" && <LookScreen />}
        <BottomNav items={NAV} current={screen} onNavigate={go} />
      </Screen>
    </div>
  );
}

const STORE = "foodcost.preview.appearance";
const saved = (() => {
  try {
    return parseAppearance(JSON.parse(localStorage.getItem(STORE) ?? "null"));
  } catch {
    return undefined;
  }
})();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppearanceProvider
      initial={saved}
      onChange={(a) => {
        try {
          localStorage.setItem(STORE, JSON.stringify(a));
        } catch {
          /* private mode */
        }
      }}
    >
      <App />
    </AppearanceProvider>
  </StrictMode>,
);
