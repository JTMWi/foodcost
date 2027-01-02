import { Suspense, useCallback, useEffect, useState } from "react";
import {
  Actions,
  Body,
  ButtonLink,
  holdsOwner,
  appLinksForRole,
  barItemsIn,
  Sidebar,
  menusForRole,
  TabMenu,
  cachedStart,
  forgetStart,
  rememberStart,
  Notice,
  ownTabWords,
  productName,
  LanguageChoice,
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
  later,
} from "@foodcost/ui";
import { api, ApiError, entersBackOffice, TWO_STEP_SETUP, type Apps, type Me } from "./api.ts";
import { groupsFor, type Group } from "./hub.ts";
import type { Status } from "./overview-status.ts";
import { PasswordPrompt } from "./screens/PasswordPrompt.tsx";
import { isSamplePage } from "./screens/sample-pages.ts";
import en from "./locales/en/app.json";

const t = textsOf("admin", en);

/** Every screen but the overview is fetched when first opened, so the first script stays small. */
const AppsScreen = later(() => import("./screens/Apps.tsx").then((m) => m.AppsScreen));
const BackupLocationForm = later(() => import("./screens/Backups.tsx").then((m) => m.BackupLocationForm));
const BackupScreen = later(() => import("./screens/Backups.tsx").then((m) => m.BackupScreen));
const BusinessOptions = later(() => import("./screens/BusinessOptions.tsx").then((m) => m.BusinessOptions));
const RolesScreen = later(() => import("./screens/Roles.tsx").then((m) => m.RolesScreen));
const SecurityLog = later(() => import("./screens/SecurityLog.tsx").then((m) => m.SecurityLog));
const ClockRulesScreen = later(() => import("./screens/ClockRules.tsx").then((m) => m.ClockRulesScreen));
const MenusScreen = later(() => import("./screens/Menus.tsx").then((m) => m.MenusScreen));
const ServerSettingsScreen = later(() => import("./screens/ServerSettings.tsx").then((m) => m.ServerSettingsScreen));
const ScreensScreen = later(() => import("./screens/Screens.tsx").then((m) => m.ScreensScreen));
const BooksScreen = later(() => import("./screens/Books.tsx").then((m) => m.BooksScreen));
const QuotesScreen = later(() => import("./screens/Quotes.tsx").then((m) => m.QuotesScreen));
const LoyaltyScreen = later(() => import("./screens/Loyalty.tsx").then((m) => m.LoyaltyScreen));
const PartnersScreen = later(() => import("./screens/Partners.tsx").then((m) => m.PartnersScreen));
const OnlineScreen = later(() => import("./screens/Online.tsx").then((m) => m.OnlineScreen));
const FoodSafetyScreen = later(() => import("./screens/FoodSafety.tsx").then((m) => m.FoodSafetyScreen));
const RequestsScreen = later(() => import("./screens/Requests.tsx").then((m) => m.RequestsScreen));
const FloorPlanScreen = later(() => import("./screens/FloorPlan.tsx").then((m) => m.FloorPlanScreen));
const KitchenPlanScreen = later(() => import("./screens/KitchenPlan.tsx").then((m) => m.KitchenPlanScreen));
const StationsScreen = later(() => import("./screens/Stations.tsx").then((m) => m.StationsScreen));
const TillScreen = later(() => import("./screens/Till.tsx").then((m) => m.TillScreen));
const LookScreen = later(() => import("./screens/Look.tsx").then((m) => m.LookScreen));
const TemplatesScreen = later(() => import("./screens/Templates.tsx").then((m) => m.TemplatesScreen));
const TemplateEditor = later(() => import("./screens/TemplateEditor.tsx").then((m) => m.TemplateEditor));
const NotificationsScreen = later(() => import("./screens/Notifications.tsx").then((m) => m.NotificationsScreen));
const TextsScreen = later(() => import("./screens/Texts.tsx").then((m) => m.TextsScreen));
const TwoStepScreen = later(() => import("./screens/TwoStep.tsx").then((m) => m.TwoStepScreen));
const TeamScreen = later(() => import("./screens/Team.tsx").then((m) => m.TeamScreen));
const InviteScreen = later(() => import("./screens/Team.tsx").then((m) => m.InviteScreen));

type Company = NonNullable<Me["activeCompany"]>;
type State =
  | { kind: "loading" }
  | { kind: "signin" }
  | { kind: "nocompany" }
  | { kind: "denied" }
  | { kind: "twostep" }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: Me; company: Company; apps: Apps; keeper: boolean };

const readHash = () => window.location.hash.replace(/^#\/?/, "") || "home";

/** The words for each group and entry. A function, so it is read when the screen is drawn. */
const words = () => ({
  group: {
    access: t("app.group_access"),
    books: t("app.group_books"),
    floor: t("app.group_floor"),
    quotes: t("app.group_quotes"),
    requests: t("app.group_requests"),
    foodSafety: t("app.group_foodSafety"),
    online: t("app.group_online"),
    loyalty: t("app.group_loyalty"),
    staff: t("app.group_staff"),
    screens: t("app.group_screens"),
    business: t("app.group_business"),
    integrations: t("app.group_integrations"),
    security: t("app.group_security"),
    data: t("app.group_data"),
  } as Record<string, string>,
  entry: {
    team: [t("app.team"), t("app.teamHint")],
    invite: [t("app.invite"), t("app.inviteHint")],
    roles: [t("app.roles"), t("app.rolesHint")],
    people: [t("app.people"), t("app.peopleHint")],
    positions: [t("app.positions"), t("app.positionsHint")],
    sites: [t("app.sites"), t("app.sitesHint")],
    labour: [t("app.labour"), t("app.labourHint")],
    screens: [t("app.screens"), t("app.screensHint")],
    clockRules: [t("app.clockRules"), t("app.clockRulesHint")],
    menus: [t("app.menus"), t("app.menusHint")],
    books: [t("app.books"), t("app.booksHint")],
    quotes: [t("app.quotes"), t("app.quotesHint")],
    requests: [t("app.requests"), t("app.requestsHint")],
    foodSafety: [t("app.foodSafety"), t("app.foodSafetyHint")],
    online: [t("app.online"), t("app.onlineHint")],
    partners: [t("app.partners"), t("app.partnersHint")],
    loyalty: [t("app.loyalty"), t("app.loyaltyHint")],
    floorPlan: [t("app.floorPlan"), t("app.floorPlanHint")],
    kitchenPlan: [t("app.kitchenPlan"), t("app.kitchenPlanHint")],
    stations: [t("app.stations"), t("app.stationsHint")],
    till: [t("app.till"), t("app.tillHint")],
    business: [t("app.business"), t("app.businessHint")],
    apps: [t("app.apps"), t("app.appsHint")],
    look: [t("app.look"), t("app.lookHint")],
    templates: [t("app.templates"), t("app.templatesHint")],
    notifications: [t("app.notifications"), t("app.notificationsHint")],
    texts: [t("app.texts"), t("app.textsHint")],
    apiTokens: [t("app.apiTokens"), t("app.apiTokensHint")],
    nutrition: [t("app.nutrition"), t("app.nutritionHint")],
    invoiceReaders: [t("app.invoiceReaders"), t("app.invoiceReadersHint")],
    barcodeServices: [t("app.barcodeServices"), t("app.barcodeServicesHint")],
    password: [t("app.password"), t("app.passwordHint")],
    twoStep: [t("app.twoStep"), t("app.twoStepHint")],
    security: [t("app.security"), t("app.securityHint")],
    backups: [t("app.backups"), t("app.backupsHint")],
    changes: [t("app.changes"), t("app.changesHint")],
    supplierPrices: [t("app.supplierPrices"), t("app.supplierPricesHint")],
    server: [t("app.server"), t("app.serverHint")],
  } as Record<string, [string, string]>,
});

/** The last start of this tab (an app opened from another one): drawn at once, checked again by `load`. */
function startedState(): State {
  const known = cachedStart<Extract<State, { kind: "ready" }>>("admin");
  const company = known?.company;
  if (!known || !company || !entersBackOffice(company.role)) return { kind: "loading" };
  setNumberFormat(company.numberFormat);
  rememberAccess(company.role, company.permissions, company.roles, company.plan);
  rememberLook(lookOfKind(company, "backOffice"));
  rememberTemplates(company.templates, "backOffice");
  return known;
}

export function App() {
  const [state, setState] = useState<State>(startedState);
  const [path, setPath] = useState(readHash);

  const load = useCallback(async () => {
    try {
      const me = await api<Me>("/me");
      const company = me.activeCompany;
      if (!company) return setState({ kind: "nocompany" });
      setNumberFormat(company.numberFormat);
      rememberAccess(company.role, company.permissions, company.roles, company.plan);
      rememberLook(lookOfKind(company, "backOffice"));
      rememberTemplates(company.templates, "backOffice");
      if (!entersBackOffice(company.role)) return setState({ kind: "denied" });
      // The server decides who enters; the screens only follow.
      await api("/kitchen/backoffice");
      const apps = await api<Apps>("/kitchen/apps");
      const keeper = holdsOwner(company.role)
        ? await api<{ keeper: boolean }>("/kitchen/server-settings/mine").then(
            (r) => r.keeper,
            () => false,
          )
        : false;
      rememberStart("admin", { kind: "ready", me, company, apps, keeper });
      setState({ kind: "ready", me, company, apps, keeper });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        forgetStart();
        return setState({ kind: "signin" });
      }
      if (e instanceof ApiError && e.twoStepNeeded) return setState({ kind: "twostep" });
      if (e instanceof ApiError && e.status === 403) return setState({ kind: "denied" });
      setState({ kind: "error", message: e instanceof Error ? e.message : t("app.somethingWentWrong") });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    const onHash = () => {
      setPath(readHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const go = useCallback((p: string) => {
    window.location.hash = p;
  }, []);

  return (
    <div className="fc-app">
      <Screen desk={state.kind === "ready"}>{content()}</Screen>
    </div>
  );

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
    if (state.kind !== "ready") {
      return (
        <>
          <ScreenHeader kicker={productName()} title={t("app.backOffice")} />
          <Body>
            <p>
              {state.kind === "signin"
                ? t("app.signInFirst", { product: productName() })
                : state.kind === "nocompany"
                  ? t("app.chooseBusiness", { product: productName() })
                  : state.kind === "twostep"
                    ? t("app.twoStepNeeded")
                    : t("app.noAccess")}
            </p>
            <Actions>
              {state.kind === "twostep" ? (
                <ButtonLink href={TWO_STEP_SETUP} variant="primary">
                  {t("app.twoStepTurnOn")}
                </ButtonLink>
              ) : (
                <ButtonLink href="/" variant="primary">
                  {t("app.openProduct", { product: productName() })}
                </ButtonLink>
              )}
            </Actions>
          </Body>
        </>
      );
    }
    const { company, apps, keeper } = state;
    const groups = groupsFor({ role: company.role, apps, keeper });
    const [section = "home", id, more] = path.split("/");
    const menus = menusForRole(company.role, apps as MenuApps, { keeper });
    const allowed = (entry: string) => section === "home" || groups.some((g) => g.entries.some((e) => !e.away && e.id === entry));
    // The template editor is a page of the Templates entry: whoever sees that entry opens it.
    const opens = (s: string) => allowed(s === "template" ? "templates" : s);
    let screen;
    if (section === "home" || !opens(section)) {
      screen = <Home company={company.name} groups={groups} apps={apps} />;
    } else if (section === "team") screen = <TeamScreen company={company.name} person={id} />;
    else if (section === "invite") screen = <InviteScreen company={company.name} person={id} />;
    else if (section === "roles") {
      screen = <RolesScreen company={company.name} canWrite={holdsOwner(company.role)} />;
    } else if (section === "business") {
      screen = (
        <>
          <ScreenHeader kicker={t("app.backOffice")} title={t("app.business")} />
          <Body>
            <BusinessOptions />
          </Body>
        </>
      );
    } else if (section === "screens") screen = <ScreensScreen role={company.role} />;
    else if (section === "clockRules") screen = <ClockRulesScreen />;
    else if (section === "menus") screen = <MenusScreen role={company.role} open={id} />;
    else if (section === "quotes") screen = <QuotesScreen role={company.role} go={go} />;
    else if (section === "requests") screen = <RequestsScreen />;
    else if (section === "foodSafety") screen = <FoodSafetyScreen />;
    else if (section === "online") screen = <OnlineScreen />;
    else if (section === "partners") screen = <PartnersScreen />;
    else if (section === "loyalty") screen = <LoyaltyScreen role={company.role} go={go} />;
    else if (section === "floorPlan") screen = <FloorPlanScreen role={company.role} />;
    else if (section === "kitchenPlan") screen = <KitchenPlanScreen role={company.role} />;
    else if (section === "stations") screen = <StationsScreen role={company.role} />;
    else if (section === "books") screen = <BooksScreen role={company.role} tillOn={apps.kitchen && apps.till !== false} />;
    else if (section === "till") screen = <TillScreen role={company.role} />;
    else if (section === "apps") screen = <AppsScreen onChanged={() => void load()} />;
    else if (section === "notifications") screen = <NotificationsScreen />;
    else if (section === "look") {
      // The Templates gallery opens a saved look here by its id ("live" = whichever the page opens by itself) on a sample page.
      screen = <LookScreen open={id && id !== "live" ? id : undefined} page={isSamplePage(more) ? more : undefined} />;
    } else if (section === "templates") screen = <TemplatesScreen kind={id} go={go} editorOn={apps.templates === true} />;
    else if (section === "template" && id) screen = <TemplateEditor id={id} page={more} go={go} />;
    else if (section === "texts") screen = <TextsScreen role={company.role} />;
    else if (section === "twoStep") screen = <TwoStepScreen />;
    else if (section === "security") screen = <SecurityLog />;
    else if (section === "server") screen = <ServerSettingsScreen />;
    else if (section === "backups") {
      screen = id ? <BackupLocationForm key={id} id={id === "new" ? null : id} go={go} /> : <BackupScreen go={go} />;
    } else screen = <Home company={company.name} groups={groups} apps={apps} />;

    // The same sidebar as every app. The overview is this app's own front page, so the Home menu points here.
    const own = menus.map((m) => (m.id === "home" ? { ...m, href: "/admin/#home", app: "admin" as const } : m));
    const where = standingIn(own, "admin", path);
    const bar = barItemsIn(own, "admin", {
      own: ownTabWords(company.role),
      ownHref: "/#account",
      links: appLinksForRole(company.role, apps as MenuApps, "admin"),
    });
    return (
      <>
        <div className="bo-main app-main">
          {where ? <TabMenu app="admin" menu={where.menu} tab={where.tab} /> : null}
          <Suspense
            fallback={
              <Body>
                <p>{t("app.loading")}</p>
              </Body>
            }
          >
            {screen}
          </Suspense>
        </div>
        <Sidebar items={bar.items} current={where && bar.items.some((n) => n.id === where.menu.id) ? where.menu.id : "home"} />
        <PasswordPrompt />
      </>
    );
  }
}

/** The overview is a status page: each card says how its part stands, and what needs a look is listed first. */
function Home({ company, groups, apps }: { company: string; groups: Group[]; apps: Apps }) {
  const w = words();
  const [status, setStatus] = useState<Record<string, Status>>({});
  const ids = groups.flatMap((g) => g.entries.map((e) => e.id)).join(",");
  useEffect(() => {
    let live = true;
    // Fetched after the page is drawn: the cards work without it.
    void import("./overview-status.ts")
      .then((m) => m.loadStatus(ids.split(","), apps))
      .then(
        (s) => live && setStatus(s),
        () => {},
      );
    return () => {
      live = false;
    };
  }, [ids, apps]);
  const look = groups.flatMap((g) => g.entries.filter((e) => status[e.id]?.attention));
  return (
    <>
      <ScreenHeader kicker={company} title={t("app.backOffice")} />
      <Body>
        <p className="fc-lead">{t("app.homeIntro", { company })}</p>
        {look.length ? (
          <section aria-labelledby="bo-look" className="bo-look">
            <h2 className="fc-h2" id="bo-look">
              {t("app.needsALook")}
            </h2>
            <ul className="bo-cards">
              {look.map((e) => (
                <li key={e.id}>
                  <a href={e.href} className="bo-card bo-card--look">
                    <strong>{w.entry[e.id]?.[0]}</strong>
                    <span>{status[e.id]?.text}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {groups.map((g) => (
          <section key={g.id} aria-labelledby={`bo-${g.id}`}>
            <h2 className="fc-h2" id={`bo-${g.id}`}>
              {w.group[g.id]}
            </h2>
            <ul className="bo-cards">
              {g.entries.map((e) => (
                <li key={e.id}>
                  <a href={e.href} className="bo-card">
                    <strong>{w.entry[e.id]?.[0]}</strong>
                    {status[e.id] ? <span className="bo-card__status">{status[e.id]!.text}</span> : null}
                    <span className="fc-line__sub">{w.entry[e.id]?.[1]}</span>
                  </a>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <LanguageChoice />
      </Body>
    </>
  );
}
