import { Suspense, useCallback, useEffect, useState } from "react";
import {
  Body,
  Sidebar,
  install,
  linkIn,
  TabMenu,
  cachedStart,
  forgetStart,
  rememberStart,
  WarmApps,
  menuWords,
  Notice,
  ownTabWords,
  rememberAccess,
  lookOfKind,
  rememberLook,
  rememberTemplates,
  Screen,
  setNumberFormat,
  textsOf,
  later,
} from "@foodcost/ui";
import { booksOrders, seesOrders, takesLoyalty, setParts, api, ApiError, type Apps, type Me } from "./api.ts";
import { Account } from "./screens/Account.tsx";
import { appLinks, barItems, menusFor, standing } from "./menus.tsx";
import { Home } from "./screens/Home.tsx";
import { MenuDetail, MenuEditor, MenuList, MenuSettingsForm } from "./screens/Menu.tsx";
import { IngredientForm, IngredientViews, PriceList } from "./screens/Prices.tsx";
import { RecipeDetail, RecipeEditor, RecipeList } from "./screens/Recipes.tsx";
import type { SetupNeeds } from "./screens/ServerSetup.tsx";
import { SignIn } from "./screens/SignIn.tsx";
import { PasswordPrompt } from "./screens/PasswordPrompt.tsx";
import { UndoBar } from "./undo.tsx";
import { LocationForm, LocationItems, StockCount, StockSetup, TrackForm } from "./screens/Stock.tsx";
import en from "./locales/en/app.json";

const t = textsOf("web", en);

/*
 * Screens most people open rarely are fetched when first opened, so the app starts with less to download.
 * The four tabs, sign-in and the recipe and price forms stay in the first file.
 */
const MoreScreen = later(() => import("./menu-screens.tsx").then((m) => m.MoreScreen));
const SettingsScreen = later(() => import("./menu-screens.tsx").then((m) => m.SettingsScreen));
const AddSeveral = later(() => import("./screens/AddSeveral.tsx").then((m) => m.AddSeveral));
const LookAlikes = later(() => import("./screens/LookAlikes.tsx").then((m) => m.LookAlikes));
const QuickFind = later(() => import("./screens/QuickFind.tsx").then((m) => m.QuickFind));
const StockUse = later(() => import("./screens/StockUse.tsx").then((m) => m.StockUse));
const Reset = later(() => import("./screens/Reset.tsx").then((m) => m.Reset));
const NewCompany = later(() => import("./screens/NewCompany.tsx").then((m) => m.NewCompany));
const NoBusiness = later(() => import("./screens/NoBusiness.tsx").then((m) => m.NoBusiness));
const Join = later(() => import("./screens/Join.tsx").then((m) => m.Join));
const ServerSetup = later(() => import("./screens/ServerSetup.tsx").then((m) => m.ServerSetup));
const ChangesScreen = later(() => import("./screens/Changes.tsx").then((m) => m.ChangesScreen));
const OrderHistoryScreen = later(() => import("./screens/OrderHistory.tsx").then((m) => m.OrderHistoryScreen));
const KitchenNotices = later(() => import("./screens/KitchenNotices.tsx").then((m) => m.KitchenNotices));
const BookOrder = later(() => import("./screens/BookOrder.tsx").then((m) => m.BookOrder));
const PasswordScreen = later(() => import("./screens/SignInSettings.tsx").then((m) => m.PasswordScreen));
const TwoStepScreen = later(() => import("./screens/SignInSettings.tsx").then((m) => m.TwoStepScreen));
const ApiTokens = later(() => import("./screens/ApiTokens.tsx").then((m) => m.ApiTokens));
const Welcome = later(() => import("./screens/Welcome.tsx").then((m) => m.Welcome));
const Notifications = later(() => import("./screens/Notifications.tsx").then((m) => m.Notifications));
const MealPlan = later(() => import("./screens/MealPlan.tsx").then((m) => m.MealPlan));
const ManageCookbooks = later(() => import("./screens/Cookbooks.tsx").then((m) => m.ManageCookbooks));
const AllergenList = later(() => import("./screens/AllergenList.tsx").then((m) => m.AllergenList));
const ImportScreen = later(() => import("./screens/Import.tsx").then((m) => m.ImportScreen));
const VendorForm = later(() => import("./screens/Vendors.tsx").then((m) => m.VendorForm));
const VendorList = later(() => import("./screens/Vendors.tsx").then((m) => m.VendorList));
const PriceChanges = later(() => import("./screens/PriceHistory.tsx").then((m) => m.PriceChanges));
const NutritionSettingsForm = later(() => import("./screens/Nutrition.tsx").then((m) => m.NutritionSettingsForm));
const BarcodeServicesForm = later(() => import("./screens/Barcodes.tsx").then((m) => m.BarcodeServicesForm));
const LoyaltyScan = later(() => import("./screens/LoyaltyScan.tsx").then((m) => m.LoyaltyScan));
const ScanScreen = later(() => import("./screens/Barcodes.tsx").then((m) => m.ScanScreen));
const InvoiceHistory = later(() => import("./screens/Invoices.tsx").then((m) => m.InvoiceHistory));
const InvoiceImport = later(() => import("./screens/Invoices.tsx").then((m) => m.InvoiceImport));
const InvoiceReaderSettings = later(() => import("./screens/Invoices.tsx").then((m) => m.InvoiceReaderSettings));
const SupplierStats = later(() => import("./screens/SupplierStats.tsx").then((m) => m.SupplierStats));
const SupplierComparison = later(() => import("./screens/Invoices.tsx").then((m) => m.SupplierComparison));

type State =
  | { kind: "loading" }
  | { kind: "offline"; message: string }
  | { kind: "serverSetup"; needs: SetupNeeds }
  | { kind: "signin"; firstRun: boolean }
  | { kind: "company"; me: Me }
  | { kind: "ready"; me: Me & { activeCompany: NonNullable<Me["activeCompany"]> }; apps: Apps };

/** The last start of this tab (an app opened from another one): drawn at once, checked again by `load`. */
function startedState(): State {
  const known = cachedStart<{ me: Extract<State, { kind: "ready" }>["me"]; apps: Apps }>("web");
  if (!known?.me?.activeCompany) return { kind: "loading" };
  rememberAccess(
    known.me.activeCompany.role,
    known.me.activeCompany.permissions,
    known.me.activeCompany.roles,
    known.me.activeCompany.plan,
  );
  rememberLook(lookOfKind(known.me.activeCompany, "staff"));
  rememberTemplates(known.me.activeCompany.templates, "staff");
  setNumberFormat(known.me.activeCompany.numberFormat);
  setParts(known.apps);
  return { kind: "ready", me: known.me, apps: known.apps };
}

const SHIFTS = "/shifts/";
/** Equipment rental, RentOut (ADR 0044): its own app, opened the way shift planning is. */
const RENT = "/rent/";
/** The tabs of the apps the business uses: without food costing, only shift planning (its own app) and You. */
/** Every screen and setting of the menus this person sees, for find and go: a screen of another app opens that app. */
const screensOf = (menus: ReturnType<typeof menusFor>) =>
  menus.flatMap((m) => m.tabs.flatMap((x) => (x.links ?? [x]).map((l) => ({ label: menuWords(l.label), href: linkIn("web", l.href) }))));

const NAV = (apps: Apps, role: string) => [
  ...(apps.kitchen
    ? [
        { id: "home", label: t("app.home"), href: "#home" },
        { id: "prices", label: t("app.prices"), href: "#prices" },
        { id: "recipes", label: t("app.recipes"), href: "#recipes" },
        { id: "menu", label: t("app.menu"), href: "#menu" },
        // Stock is a part of its own (ADR 0034). Without it the orders for the kitchen, which sit under Stock, get the tab.
        ...(apps.stock !== false
          ? [{ id: "stock", label: t("app.stock"), href: "#stock" }]
          : seesOrders(role) || booksOrders(role)
            ? [{ id: "stock", label: t("app.orders"), href: "#stock/orders" }]
            : []),
      ]
    : apps.shifts
      ? [{ id: "shifts", label: t("app.shifts"), href: SHIFTS }]
      : apps.rental
        ? [{ id: "rental", label: t("app.rental"), href: RENT }]
        : []),
  // The last tab is where a business is run (team, apps, backups) and where everyone has their own account:
  // "Admin" for owners and admins, "You" for everyone else. The screen is the same.
  { id: "account", label: ownTabWords(role), href: "#account" },
];

const LAST_COMPANY = "foodcost.company";
const readHash = () => window.location.hash.replace(/^#\/?/, "") || "home";

/** Shown for the moment it takes to fetch a screen that isn't in the first file. */
const Loading = () => (
  <Body>
    <p>{t("app.loading")}</p>
  </Body>
);

export function App() {
  const [state, setState] = useState<State>(startedState);
  const [path, setPath] = useState(readHash);

  const load = useCallback(async () => {
    try {
      let me = await api<Me>("/me");
      // A new sign-in has no business open yet: open the one used last on this phone, or the first.
      if (!me.activeCompany && me.companies.length) {
        const last = localStorage.getItem(LAST_COMPANY);
        const pick = me.companies.find((c) => c.id === last) ?? me.companies[0]!;
        await api("/auth/organization/set-active", { method: "POST", body: { organizationId: pick.id } });
        me = await api<Me>("/me");
      }
      if (me.activeCompany) {
        rememberAccess(me.activeCompany.role, me.activeCompany.permissions, me.activeCompany.roles, me.activeCompany.plan);
        rememberLook(lookOfKind(me.activeCompany, "staff"));
        rememberTemplates(me.activeCompany.templates, "staff");
        try {
          localStorage.setItem(LAST_COMPANY, me.activeCompany.id);
        } catch {
          /* private mode */
        }
      }
      if (!me.activeCompany) return setState({ kind: "company", me });
      setNumberFormat(me.activeCompany.numberFormat);
      const apps = await api<Apps>("/kitchen/apps");
      // An install for shift planning opens its own app; a link to a screen here (#account, #join/...) stays here.
      if (install().startApp === "shifts" && apps.shifts && !window.location.hash) return window.location.replace(SHIFTS);
      if (install().startApp === "rental" && apps.rental && !window.location.hash) return window.location.replace(RENT);
      // Stock alone (ADR 0046): the Stock app is the front page; the phone app keeps the account.
      if (install().startApp === "stock" && apps.stock && !apps.kitchen && !window.location.hash)
        return window.location.replace("/inventory/");
      // A phone opened with no address in it goes to the tab this person chose to open on (their choice, on every phone).
      if (apps.kitchen && !window.location.hash) {
        const chosen = await api<{ openOn: string | null }>("/kitchen/open-on").then(
          (r) => r.openOn,
          () => null,
        );
        if (chosen && chosen !== "home" && !window.location.hash) {
          window.location.hash = chosen;
          setPath(readHash());
        }
      }
      setParts(apps);
      rememberStart("web", { me, apps });
      setState({ kind: "ready", me: me as Extract<State, { kind: "ready" }>["me"], apps });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) forgetStart();
      // A server that is not set up yet answers 503 to everything but its wizard.
      const setup =
        e instanceof ApiError && (e.status === 401 || e.status === 503)
          ? await api<{ needsFirstUser: boolean; serverSetup?: SetupNeeds }>("/setup").catch(() => ({
              needsFirstUser: false,
              serverSetup: undefined,
            }))
          : null;
      if (setup?.serverSetup) {
        setState({ kind: "serverSetup", needs: setup.serverSetup });
      } else if (setup && e instanceof ApiError && e.status === 401) {
        setState({ kind: "signin", firstRun: setup.needsFirstUser });
      } else {
        setState({ kind: "offline", message: e instanceof Error ? e.message : t("app.somethingWentWrong") });
      }
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  // Team, roles, backups, the security log and the server's settings moved to the back office (ADR 0029): old links go there.
  const [, , id0, action0] = path.match(/^(account)\/(team|roles|security|server|backups)(?:\/([^/]+))?/) ?? [];
  const movedTo = id0 ? `/admin/#${id0}${action0 ? `/${action0}` : ""}` : null;
  useEffect(() => {
    if (movedTo) window.location.replace(movedTo);
  }, [movedTo]);
  useEffect(() => {
    const onHash = () => {
      setPath(readHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  /** Find and go (Ctrl K or ⌘ K), drawn only once opened and only where the kitchen screens exist. */
  const [finding, setFinding] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setFinding(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const go = useCallback((p: string) => {
    if (p === "shifts") window.location.assign(SHIFTS);
    else window.location.hash = p;
  }, []);

  return <div className="fc-app">{content()}</div>;

  function content() {
    if (state.kind === "loading")
      return (
        <Screen>
          <Body>
            <p>{t("app.loading")}</p>
          </Body>
        </Screen>
      );
    if (state.kind === "offline")
      return (
        <Screen>
          <Body>
            <Notice tone="error">{state.message}</Notice>
          </Body>
        </Screen>
      );
    // An invitation link works signed in or not: it makes the account or joins with the one signed in.
    // A reset link is for someone who can't sign in, so it opens whoever is (not) signed in.
    if (path.startsWith("reset/") && (state.kind === "signin" || state.kind === "company" || state.kind === "ready")) {
      return (
        <Screen>
          <Suspense fallback={<Loading />}>
            <Reset token={path.slice(6)} />
          </Suspense>
        </Screen>
      );
    }
    if (path.startsWith("join/") && (state.kind === "signin" || state.kind === "company" || state.kind === "ready")) {
      return (
        <Screen>
          <Suspense fallback={<Loading />}>
            <Join
              id={path.slice(5)}
              me={state.kind === "signin" ? null : state.me}
              onDone={() => {
                // The invitation's address has done its work: the person starts on Home.
                go("home");
                void load();
              }}
            />
          </Suspense>
        </Screen>
      );
    }
    if (state.kind === "serverSetup")
      return (
        <Screen>
          <Suspense fallback={<Loading />}>
            <ServerSetup needs={state.needs} onDone={() => void load()} />
          </Suspense>
        </Screen>
      );
    if (state.kind === "signin")
      return (
        <Screen>
          <SignIn firstRun={state.firstRun} onDone={() => void load()} />
        </Screen>
      );
    if (state.kind === "company")
      return (
        <Screen>
          {/* Only the person who starts a new install makes a business here; anyone else in no business is told whom to ask. */}
          <Suspense fallback={<Loading />}>
            {state.me.mayCreateCompany ? (
              <NewCompany onDone={() => void load()} />
            ) : (
              <NoBusiness me={state.me} onDone={() => void load()} />
            )}
          </Suspense>
        </Screen>
      );

    if (movedTo)
      return (
        <Body>
          <p>{t("app.loading")}</p>
        </Body>
      );
    const { me, apps } = state;
    const { role, currency } = me.activeCompany;
    const [asked = "home", id, action, from] = path.split("/");
    // Without food costing its screens don't exist here: every other address shows You.
    const section = ["welcome", "more", "settings"].includes(asked) ? asked : apps.kitchen ? asked : "account";
    const menus = menusFor(me, apps);
    const here = standing(menus, path);
    // Without food costing this app is only the way to the other app and the account: its own two tabs, as before.
    const bar = apps.kitchen ? barItems(menus, role, appLinks(me, apps)) : { items: NAV(apps, role), more: [] };
    const isNew = id === "new";
    // Ingredients keeps one row of its own screens on all of them; the other screens under "prices" belong to other tabs.
    const ownsIngredientTabs = section === "prices" && !["vendors", "nutrition", "invoice-readers", "suppliers"].includes(id ?? "");
    let screen;
    if (section === "home") {
      screen = <Home key={me.activeCompany.id} me={me} apps={apps} findTabs={apps.kitchen ? screensOf(menus) : undefined} />;
    } else if (section === "prices" && id === "vendors") {
      screen = action ? (
        <VendorForm key={action} id={action === "new" ? null : action} role={role} go={go} />
      ) : (
        <VendorList role={role} currency={currency} go={go} />
      );
    } else if (section === "prices" && id === "nutrition") {
      screen = <NutritionSettingsForm />;
    } else if (section === "prices" && id === "invoices") {
      screen = action === "history" ? <InvoiceHistory go={go} /> : <InvoiceImport currency={currency} role={role} go={go} />;
    } else if (section === "prices" && id === "supplier-prices") {
      screen = <SupplierStats currency={currency} role={role} go={go} />;
    } else if (section === "prices" && id === "suppliers") {
      screen = <SupplierComparison currency={currency} role={role} go={go} />;
    } else if (section === "prices" && id === "invoice-readers") {
      screen = <InvoiceReaderSettings go={go} />;
    } else if (section === "prices" && id === "several") {
      screen = <AddSeveral currency={currency} go={go} />;
    } else if (section === "prices" && id === "similar") {
      screen = <LookAlikes role={role} />;
    } else if (section === "prices" && id === "changes") {
      screen = <PriceChanges currency={currency} go={go} />;
    } else if (section === "prices") {
      screen = id ? (
        <IngredientForm key={id} id={isNew ? null : id} currency={currency} role={role} go={go} />
      ) : (
        <PriceList currency={currency} role={role} go={go} />
      );
    } else if (section === "mealplan" && apps.kitchen && apps.mealplan === true) {
      screen = <MealPlan role={role} currency={currency} />;
    } else if (section === "menu") {
      screen =
        id === "settings" ? (
          <MenuSettingsForm go={go} />
        ) : id && (isNew || action === "edit") ? (
          <MenuEditor key={id} id={isNew ? null : id} go={go} />
        ) : id ? (
          <MenuDetail key={id} id={id} currency={currency} role={role} go={go} />
        ) : (
          <MenuList currency={currency} role={role} go={go} />
        );
    } else if (section === "stock" && apps.stock === false && id !== "orders" && id !== "barcode-services") {
      // Stock is switched off: of what sits under this tab only the kitchen's orders and the barcode services are left.
      screen = seesOrders(role) ? <OrderHistoryScreen role={role} go={go} /> : <Home key={me.activeCompany.id} me={me} apps={apps} />;
    } else if (section === "stock") {
      screen =
        id === "scan" ? (
          <ScanScreen role={role} currency={currency} go={go} />
        ) : id === "barcode-services" ? (
          <BarcodeServicesForm go={go} />
        ) : id === "setup" ? (
          <StockSetup go={go} />
        ) : id === "locations" ? (
          !action || action === "new" || from === "edit" ? (
            <LocationForm key={action ?? "new"} id={!action || action === "new" ? null : action} go={go} />
          ) : (
            <LocationItems key={action} id={action} go={go} />
          )
        ) : id === "items" ? (
          <TrackForm
            key={action ?? "new"}
            id={!action || action === "new" ? null : action}
            back={from === "count" ? "stock" : from?.startsWith("in-") ? `stock/locations/${from.slice(3)}` : "stock/setup"}
            go={go}
          />
        ) : id === "used" ? (
          <StockUse role={role} />
        ) : id === "orders" ? (
          action === "new" ? (
            <BookOrder role={role} go={go} />
          ) : (
            <OrderHistoryScreen role={role} go={go} />
          )
        ) : (
          <StockCount role={role} go={go} />
        );
    } else if (section === "account" && id === "api-tokens") {
      screen = <ApiTokens />;
    } else if (section === "welcome") {
      screen = <Welcome go={go} />;
    } else if (section === "more") {
      screen = <MoreScreen menus={menus} me={me} links={appLinks(me, apps)} />;
    } else if (section === "settings") {
      screen = <SettingsScreen menus={menus} id={id ?? ""} />;
    } else if (section === "account" && id === "notifications") {
      screen = <Notifications />;
    } else if (section === "account" && id === "password") {
      screen = <PasswordScreen go={go} />;
    } else if (section === "loyalty" && takesLoyalty(role)) {
      screen = <LoyaltyScan />;
    } else if (section === "account" && id === "two-step") {
      screen = <TwoStepScreen me={me} onChanged={() => void load()} go={go} />;
    } else if (section === "account" && id === "changes") {
      screen = <ChangesScreen role={role} />;
    } else if (section === "account") {
      screen = (
        <Account
          me={me}
          apps={apps}
          onSignedOut={() => {
            go("home");
            void load();
          }}
          onSwitched={() => {
            go("home");
            void load();
          }}
        />
      );
    } else if (id === "cookbooks") {
      screen = <ManageCookbooks role={role} />;
    } else if (id === "allergens") {
      screen = <AllergenList role={role} go={go} />;
    } else if (id === "import") {
      screen = <ImportScreen go={go} role={role} />;
    } else if (id && (isNew || action === "edit")) {
      screen = <RecipeEditor key={id} id={isNew ? null : id} go={go} />;
    } else if (id) {
      screen = <RecipeDetail key={id} id={id} currency={currency} role={role} go={go} />;
    } else {
      screen = <RecipeList currency={currency} role={role} go={go} />;
    }

    return (
      <Screen desk>
        {/* What the kitchen says about an order reaches whoever books orders, on every screen. */}
        {apps.kitchen && booksOrders(role) ? (
          <Suspense fallback={null}>
            <KitchenNotices />
          </Suspense>
        ) : null}
        <div className="app-main">
          {here ? <TabMenu app="web" menu={here.menu} tab={here.tab} /> : null}
          {ownsIngredientTabs ? <IngredientViews role={role} id={id} go={go} /> : null}
          <WarmApps app="web" menus={menus} />
          <Suspense fallback={<Loading />}>{screen}</Suspense>
        </div>
        <PasswordPrompt />
        {apps.kitchen && finding ? (
          <Suspense fallback={null}>
            <QuickFind tabs={screensOf(menusFor(me, apps))} onClose={() => setFinding(false)} />
          </Suspense>
        ) : null}
        <UndoBar />
        <Sidebar
          items={bar.items}
          current={
            here && bar.items.some((n) => n.id === here.menu.id)
              ? here.menu.id
              : section === "account"
                ? "account"
                : bar.items.some((n) => n.id === "more")
                  ? "more"
                  : ""
          }
          onNavigate={(id) => {
            const item = bar.items.find((n) => n.id === id);
            if (item && !item.href.startsWith("#")) window.location.assign(item.href);
            else go(item ? item.href.slice(1) : id);
          }}
        />
      </Screen>
    );
  }
}
