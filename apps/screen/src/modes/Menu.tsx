import { lazy, Suspense, useEffect, useState } from "react";
import { numberFormatter, secureConnection, textsOf } from "@foodcost/ui";
import type { BuiltMenuData } from "@foodcost/ui/menu-display";
import type { PictureMenuData } from "@foodcost/ui/picture-menu";
import type { Config } from "../api.ts";
import { useAnswer } from "./poll.ts";
import en from "../locales/en/menu.json";

const t = textsOf("screen", en);
const BuiltScreen = lazy(() => import("./BuiltScreen.tsx").then((m) => ({ default: m.BuiltScreen })));

interface Item {
  id: string;
  name: string;
  description: string | null;
  priceCents: number | null;
  soldOut: boolean;
  allergens: { known: boolean; contains: string[]; mayContain: string[] };
}
interface Answer {
  currency: string;
  categories: { name: string | null; items: Item[] }[];
  version: string;
}
/** A screen set to a built menu or a schedule gets this instead (phase 6); `BuiltScreen` draws it. */
export type BuiltAnswer = (
  | ({ kind: "built"; version: string } & BuiltMenuData)
  | ({ kind: "picture"; version: string } & PictureMenuData)
  | { kind: "outside"; notice: string | null; picture?: { id: string; width: number; height: number } | null; version: string }
) & {
  /** Set when the screen shows several menus in turn: how many there are and how many seconds each stays. */
  turn?: { count: number; seconds: number };
};
const KEPT = "foodcost.screen.menu";

const ALLERGEN = (): Record<string, string> => ({
  gluten: t("menu.allergen.gluten"),
  crustaceans: t("menu.allergen.crustaceans"),
  eggs: t("menu.allergen.eggs"),
  fish: t("menu.allergen.fish"),
  peanuts: t("menu.allergen.peanuts"),
  soy: t("menu.allergen.soy"),
  milk: t("menu.allergen.milk"),
  nuts: t("menu.allergen.nuts"),
  celery: t("menu.allergen.celery"),
  mustard: t("menu.allergen.mustard"),
  sesame: t("menu.allergen.sesame"),
  sulphites: t("menu.allergen.sulphites"),
  lupin: t("menu.allergen.lupin"),
  molluscs: t("menu.allergen.molluscs"),
});
/** Allergens by the names a guest or a cook reads, with commas between. */
export const allergenList = (names: string[]) => names.map((n) => ALLERGEN()[n] ?? n).join(", ");
const list = allergenList;

/** Last good menu: a short gap in the connection shows the old menu, not an error. */
function kept(): Answer | BuiltAnswer | null {
  try {
    return JSON.parse(localStorage.getItem(KEPT) ?? "null") as Answer | BuiltAnswer | null;
  } catch {
    return null;
  }
}

/** Keeps the screen on while the menu is up, where the browser allows it (https only). */
function useAwake() {
  useEffect(() => {
    if (!secureConnection() || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const get = () =>
      navigator.wakeLock.request("screen").then(
        (l) => (lock = l),
        () => {},
      );
    void get();
    const again = () => {
      if (document.visibilityState === "visible") void get();
    };
    document.addEventListener("visibilitychange", again);
    return () => {
      document.removeEventListener("visibilitychange", again);
      void lock?.release();
    };
  }, []);
}

/** The menu display, style "List": columns by category, text only. Customer fields only; asks every 30 seconds (the browser answers "unchanged" from its own copy). */
export function Menu({ config }: { config: Config }) {
  const o = config.config as { textSize?: number; showPrices?: boolean; showAllergens?: boolean };
  // Several menus in turn: the screen asks for the menu at its place, and moves on when that menu's time is over.
  const [place, setPlace] = useState(0);
  const { data, offline } = useAnswer<Answer | BuiltAnswer>(place ? `/menu?n=${place}` : "/menu", 30_000);
  const [old] = useState(kept);
  useAwake();
  const turn = data && "kind" in data ? data.turn : undefined;
  const count = turn?.count ?? 0;
  const seconds = turn?.seconds ?? 0;
  useEffect(() => {
    if (count < 2 || !(seconds > 0)) return setPlace(0);
    const id = setInterval(() => setPlace((n) => (n + 1) % count), seconds * 1000);
    return () => clearInterval(id);
  }, [count, seconds]);
  useEffect(() => {
    if (data) {
      try {
        localStorage.setItem(KEPT, JSON.stringify(data));
      } catch {
        /* storage full or off: the menu still shows */
      }
    }
  }, [data]);
  const shown = data ?? old;
  if (shown && "kind" in shown)
    return (
      <Suspense fallback={null}>
        <BuiltScreen answer={shown} config={config} offlineNote={offline ? t("menu.offline") : null} />
      </Suspense>
    );
  const menu = shown;
  const size = Math.min(3, Math.max(1, o.textSize ?? 2));
  const money = (cents: number) => numberFormatter({ style: "currency", currency: menu?.currency ?? "EUR" }).format(cents / 100);
  return (
    <main className={`sc sc-menu sc-menu--${size}`}>
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
      </header>
      {offline && menu ? <p className="sc-small">{t("menu.offline")}</p> : null}
      {menu && menu.categories.length === 0 ? <p className="sc-small">{t("menu.nothingYet")}</p> : null}
      <div className="sc-menu-columns">
        {menu?.categories.map((cat) => (
          <section key={cat.name ?? ""} className="sc-menu-cat">
            <h2>{cat.name ?? t("menu.otherCategory")}</h2>
            {cat.items.map((item) => (
              <article key={item.id} className={item.soldOut ? "sc-menu-item sc-menu-item--out" : "sc-menu-item"}>
                <div className="sc-menu-line">
                  <span className="sc-menu-name">{item.name}</span>
                  {item.soldOut ? <span className="sc-menu-out">{t("menu.soldOut")}</span> : null}
                  {!item.soldOut && o.showPrices !== false && item.priceCents != null ? (
                    <span className="sc-menu-price">{money(item.priceCents)}</span>
                  ) : null}
                </div>
                {item.description ? <p className="sc-menu-desc">{item.description}</p> : null}
                {o.showAllergens !== false ? (
                  item.allergens.known ? (
                    <>
                      {item.allergens.contains.length ? (
                        <p className="sc-menu-allergens">{t("menu.contains", { list: list(item.allergens.contains) })}</p>
                      ) : null}
                      {item.allergens.mayContain.length ? (
                        <p className="sc-menu-allergens">{t("menu.mayContain", { list: list(item.allergens.mayContain) })}</p>
                      ) : null}
                    </>
                  ) : (
                    <p className="sc-menu-allergens">{t("menu.askStaff")}</p>
                  )
                ) : null}
              </article>
            ))}
          </section>
        ))}
      </div>
    </main>
  );
}
