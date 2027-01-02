import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import {
  Actions,
  appLinksForRole,
  barItemsIn,
  Body,
  Sidebar,
  ButtonLink,
  heldBack,
  TabMenu,
  WarmApps,
  later,
  menusForRole,
  ownTabWords,
  Notice,
  openBarItem,
  productName,
  rememberAccess,
  lookOfKind,
  rememberLook,
  rememberTemplates,
  Screen,
  ScreenHeader,
  setNumberFormat,
  standingIn,
  textsOf,
  type MenuApps,
} from "@foodcost/ui";
import { api, ApiError, type Me } from "./api.ts";
import { cached, keep, setCompany } from "./offline.ts";
import { Home } from "./screens/Home.tsx";
import { Stocktake } from "./screens/Stocktake.tsx";
import { Review } from "./screens/Review.tsx";
import { Movement, type MoveKind } from "./screens/Movement.tsx";
import { ItemDetail, Items } from "./screens/Items.tsx";
import { OrderDetail, Orders } from "./screens/Orders.tsx";
import en from "./locales/en/app.json";

// The reports are opened rarely and need the server anyway: fetched on first use, so the first script stays small.
import { recipesOn, setRecipes } from "./recipes.ts";

const Setup = later(() => import("./screens/Setup.tsx").then((m) => m.Setup));
const Plans = later(() => import("./screens/Plans.tsx").then((m) => m.Plans));
const Temperatures = later(() => import("./screens/Temperatures.tsx").then((m) => m.Temperatures));
const Numbers = later(() => import("./screens/Numbers.tsx").then((m) => m.Numbers));

const t = textsOf("inventory", en);

export type Company = NonNullable<Me["activeCompany"]>;
type State =
  | { kind: "loading" }
  | { kind: "signin" }
  | { kind: "nocompany" }
  | { kind: "off"; company: Company }
  | { kind: "ready"; me: Me & { activeCompany: Company }; apps: Record<string, boolean> }
  | { kind: "error"; message: string };

const readHash = () => window.location.hash.replace(/^#\/?/, "") || "home";
const LAST = "last";
/** True once the person has moved between screens here, so the browser's Back leads to a screen of this app. */
let moved = false;

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [path, setPath] = useState(readHash);
  /** The screen on show, for the listeners below. */
  const shown = useRef(path);

  const load = useCallback(async () => {
    try {
      const me = await api<Me>("/me");
      if (!me.activeCompany) return setState({ kind: "nocompany" });
      setCompany(me.activeCompany.id, me.user.id);
      setNumberFormat(me.activeCompany.numberFormat);
      rememberAccess(me.activeCompany.role, me.activeCompany.permissions, me.activeCompany.roles, me.activeCompany.plan);
      rememberLook(lookOfKind(me.activeCompany, "staff"));
      rememberTemplates(me.activeCompany.templates, "staff");
      keep("all", LAST, me);
      const apps = await api<Record<string, boolean> & { inventory: boolean }>("/kitchen/apps");
      keep(me.activeCompany.id, "apps", apps);
      setRecipes(apps);
      setState(
        apps.inventory
          ? { kind: "ready", me: me as Extract<State, { kind: "ready" }>["me"], apps }
          : { kind: "off", company: me.activeCompany },
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return setState({ kind: "signin" });
      // No signal: carry on with what this phone knew last time.
      const me = cached<Me>("all", LAST);
      if (e instanceof ApiError && e.status === 0 && me?.activeCompany) {
        setCompany(me.activeCompany.id, me.user.id);
        setNumberFormat(me.activeCompany.numberFormat);
        rememberAccess(me.activeCompany.role, me.activeCompany.permissions, me.activeCompany.roles, me.activeCompany.plan);
        rememberLook(lookOfKind(me.activeCompany, "staff"));
        rememberTemplates(me.activeCompany.templates, "staff");
        const apps = cached<Record<string, boolean> & { inventory: boolean }>(me.activeCompany.id, "apps");
        setRecipes(apps ?? undefined);
        return setState(
          apps?.inventory === false
            ? { kind: "off", company: me.activeCompany }
            : { kind: "ready", me: me as Extract<State, { kind: "ready" }>["me"], apps: apps ?? { kitchen: true, inventory: true } },
        );
      }
      setState({ kind: "error", message: e instanceof Error ? e.message : t("app.somethingWentWrong") });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const onHash = () => {
      const to = readHash();
      if (to === shown.current) return;
      // The browser's Back with a delivery typed in and not saved: stay, and the form asks.
      if (heldBack(to)) {
        window.location.hash = shown.current;
        return;
      }
      moved = true;
      shown.current = to;
      setPath(to);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = useCallback((p: string) => {
    if (p !== shown.current && heldBack(p)) return;
    window.location.hash = p;
  }, []);

  /** Back to the screen the person came from; a page opened from a link goes to the list instead. */
  const back = useCallback(() => {
    if (moved) window.history.back();
    else window.location.hash = "items";
  }, []);

  const bar = chrome("bar");
  return (
    <div className="fc-app">
      <Screen desk={bar !== null}>
        {chrome("top")}
        {content()}
        {bar}
      </Screen>
    </div>
  );

  /**
   * The shared main menus (navigation plan): on the screens that are lists (Home, orders, plans, numbers, items) the bar at the bottom
   * and the row of the Stock menu's screens at the top; never in the middle of a count or a delivery.
   */
  function chrome(part: "top" | "bar") {
    if (state.kind !== "ready") return null;
    const [section = "home"] = path.split("/");
    if (!["home", "orders", "plans", "numbers", "temperatures", "items", "setup"].includes(section)) return null;
    const menus = menusForRole(state.me.activeCompany.role, { kitchen: true, shifts: false, ...state.apps } as MenuApps);
    const here = standingIn(menus, "inventory", path);
    const role = state.me.activeCompany.role;
    const bar = barItemsIn(menus, "inventory", {
      own: ownTabWords(role),
      links: appLinksForRole(role, { kitchen: true, shifts: false, ...state.apps } as MenuApps, "inventory"),
    });
    if (part === "top")
      return (
        <>
          {here ? <TabMenu app="inventory" menu={here.menu} tab={here.tab} /> : null}
          <WarmApps app="inventory" menus={menus} />
        </>
      );
    return (
      <Sidebar
        items={bar.items}
        current={here && bar.items.some((n) => n.id === here.menu.id) ? here.menu.id : "stock"}
        onNavigate={(id) => openBarItem(bar.items, id, go)}
      />
    );
  }

  function content() {
    if (state.kind === "loading")
      return (
        <Body>
          <p>{t("app.loading")}</p>
        </Body>
      );
    if (state.kind === "error")
      return (
        <Body>
          <Notice tone="error">{state.message}</Notice>
        </Body>
      );
    if (state.kind === "signin" || state.kind === "nocompany") {
      return (
        <>
          <ScreenHeader kicker={productName()} title={t("app.inventory")} />
          <Body>
            <p>
              {state.kind === "signin"
                ? t("app.signInToFoodcostFirstInventory", { product: productName() })
                : t("app.chooseOrSetUpYourBusiness", { product: productName() })}
            </p>
            <Actions>
              <ButtonLink href="/" variant="primary">
                {t("app.openFoodcost", { product: productName() })}
              </ButtonLink>
            </Actions>
          </Body>
        </>
      );
    }
    if (state.kind === "off") {
      return (
        <>
          <ScreenHeader kicker={state.company.name} title={t("app.inventory")} />
          <Body>
            <p>{t("app.inventoryIsTurnedOffForThis", { product: productName() })}</p>
            <Actions>
              <ButtonLink href="/" variant="primary">
                {t("app.openFoodcost", { product: productName() })}
              </ButtonLink>
            </Actions>
          </Body>
        </>
      );
    }
    const company = state.me.activeCompany;
    const [section = "home", id, action] = path.split("/");
    if (section === "take" && id && action === "review") return <Review key={id} id={id} company={company} go={go} />;
    if (section === "take" && id) return <Stocktake key={id} id={id} company={company} go={go} />;
    if (section === "move" && (id === "received" || id === "moved" || id === "wasted"))
      return <Movement key={path} kind={id as MoveKind} itemId={action} company={company} go={go} />;
    if (section === "setup")
      return (
        <Suspense fallback={null}>
          <Setup company={company} go={go} section={id === "suppliers" || id === "places" ? id : "items"} />
        </Suspense>
      );
    if (section === "plans" && recipesOn())
      return (
        <Suspense fallback={null}>
          <Plans company={company} />
        </Suspense>
      );
    if (section === "temperatures" && state.apps.foodsafety !== false)
      return (
        <Suspense fallback={null}>
          <Temperatures company={company} />
        </Suspense>
      );
    if (section === "orders") return <Orders company={company} go={go} />;
    if (section === "order" && id) return <OrderDetail key={id} id={id} company={company} go={go} />;
    if (section === "numbers")
      return (
        <Suspense fallback={null}>
          <Numbers company={company} />
        </Suspense>
      );
    if (section === "items") return <Items company={company} go={go} />;
    if (section === "item" && id) return <ItemDetail key={id} id={id} company={company} go={go} back={back} />;
    return <Home company={company} go={go} person={state.me.user.name} />;
  }
}
