import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from "react";
import {
  Actions,
  appLinksForRole,
  Body,
  BottomNav,
  ButtonLink,
  menuWords,
  Notice,
  ownTabWords,
  productName,
  rememberAccess,
  rememberLook,
  Screen,
  ScreenHeader,
  textsOf,
  type MenuApps,
} from "@foodcost/ui";
import {
  api,
  ApiError,
  mayHandoverRental,
  mayPriceRental,
  mayWriteRental,
  runsBusiness,
  seesRental,
  type Apps,
  type Me,
  type Overview,
} from "./api.ts";

// The screens people open less often are fetched on first use, to keep the first script small.
const later = <P extends object>(load: () => Promise<ComponentType<P>>) => lazy(async () => ({ default: await load() }));
const FreeCheck = later(() => import("./screens/Free.tsx").then((m) => m.FreeCheck));
const Item = later(() => import("./screens/Items.tsx").then((m) => m.Item));
const Items = later(() => import("./screens/Items.tsx").then((m) => m.Items));
const Notifications = later(() => import("./screens/Notifications.tsx").then((m) => m.Notifications));
const Reports = later(() => import("./screens/Reports.tsx").then((m) => m.Reports));
const Bookings = later(() => import("./screens/Bookings.tsx").then((m) => m.Bookings));
const Booking = later(() => import("./screens/Bookings.tsx").then((m) => m.Booking));
const DamageList = later(() => import("./screens/Handover.tsx").then((m) => m.DamageList));
const Checklists = later(() => import("./screens/Handover.tsx").then((m) => m.Checklists));
const Customers = later(() => import("./screens/Customers.tsx").then((m) => m.Customers));
const Customer = later(() => import("./screens/Customers.tsx").then((m) => m.Customer));
import en from "./locales/en/app.json";

const t = textsOf("rentout", en);

type Company = NonNullable<Me["activeCompany"]>;
type State =
  | { kind: "loading" }
  | { kind: "signin" }
  | { kind: "nocompany" }
  | { kind: "off"; company: Company }
  | { kind: "ready"; company: Company; apps: Apps }
  | { kind: "error"; message: string };

/** Sign-in, the team, backups and the look are in the app at the front door, under Admin or You. */
const ACCOUNT = "/#account";

/** The screen asked for in the address: `#items`, `#items/new`, `#items/<id>`, `#bookings`, `#bookings/<id>`, `#customers`, `#free`; anything else is Home. */
function useRoute(): string {
  const [hash, setHash] = useState(window.location.hash.replace(/^#/, ""));
  useEffect(() => {
    const on = () => setHash(window.location.hash.replace(/^#/, ""));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export function App() {
  const route = useRoute();
  const [state, setState] = useState<State>({ kind: "loading" });
  const load = useCallback(async () => {
    try {
      const me = await api<Me>("/me");
      if (!me.activeCompany) return setState({ kind: "nocompany" });
      rememberAccess(me.activeCompany.role, me.activeCompany.permissions, me.activeCompany.roles);
      rememberLook(me.activeCompany.look);
      const apps = await api<Apps>("/kitchen/apps");
      setState(apps.rental ? { kind: "ready", company: me.activeCompany, apps } : { kind: "off", company: me.activeCompany });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return setState({ kind: "signin" });
      setState({ kind: "error", message: e instanceof Error ? e.message : t("app.somethingWentWrong") });
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const go = useCallback((id: string) => {
    if (id === "account") window.location.assign(ACCOUNT);
    else window.location.hash = id;
  }, []);

  return <div className="fc-app">{content()}</div>;

  function screenFor(company: Company) {
    const write = mayWriteRental(company.role);
    const price = mayPriceRental(company.role);
    if (route === "items") return <Items mayWrite={write} />;
    if (route === "items/new") return <Item id={null} mayWrite={write} mayPrice={price} />;
    if (route.startsWith("items/")) return <Item id={route.slice(6)} mayWrite={write} mayPrice={price} />;
    if (route === "free") return <FreeCheck />;
    if (route === "damage") return <DamageList mayHandover={mayHandoverRental(company.role)} currency={company.currency} />;
    if (route === "notifications") return <Notifications />;
    if (route === "reports") return <Reports currency={company.currency} />;
    if (route === "checklists") return <Checklists mayWrite={write} />;
    if (route === "bookings") return <Bookings mayWrite={write} currency={company.currency} />;
    if (route === "bookings/new")
      return (
        <Booking id={null} mayWrite={write} mayPrice={price} mayHandover={mayHandoverRental(company.role)} currency={company.currency} />
      );
    if (route.startsWith("bookings/"))
      return (
        <Booking
          id={route.slice(9)}
          mayWrite={write}
          mayPrice={price}
          mayHandover={mayHandoverRental(company.role)}
          currency={company.currency}
        />
      );
    if (route === "customers") return <Customers mayWrite={write} />;
    if (route === "customers/new") return <Customer id={null} />;
    if (route.startsWith("customers/")) return <Customer id={route.slice(10)} />;
    return <Home company={company} />;
  }

  function content() {
    if (state.kind === "loading")
      return (
        <Screen>
          <Body>
            <p>{t("app.loading")}</p>
          </Body>
        </Screen>
      );
    if (state.kind === "error")
      return (
        <Screen>
          <Body>
            <Notice tone="error">{state.message}</Notice>
          </Body>
        </Screen>
      );
    if (state.kind === "signin" || state.kind === "nocompany")
      return (
        <Screen>
          <ScreenHeader kicker={productName()} title={productName()} />
          <Body>
            <p>{state.kind === "signin" ? t("app.signInFirst", { product: productName() }) : t("app.chooseOrSetUp")}</p>
            <Actions>
              <ButtonLink href="/" variant="primary">
                {state.kind === "signin" ? t("app.signIn") : t("app.setUpYourBusiness")}
              </ButtonLink>
            </Actions>
          </Body>
        </Screen>
      );
    if (state.kind === "off")
      return (
        <Screen>
          <ScreenHeader kicker={state.company.name} title={productName()} />
          <Body>
            <p>{t("app.rentalIsSwitchedOff")}</p>
            <Actions>
              <ButtonLink href={ACCOUNT} variant="primary">
                {runsBusiness(state.company.role) ? t("app.openAdmin") : t("app.openYou")}
              </ButtonLink>
            </Actions>
          </Body>
        </Screen>
      );
    const { company } = state;
    // The same sidebar as the other apps: this app's own screens, the person's own tab, then the block "Other apps".
    const links = appLinksForRole(company.role, state.apps as MenuApps, "rentout");
    const nav = [
      { id: "home", label: t("app.home"), href: "#home" },
      { id: "bookings", label: t("app.bookings"), href: "#bookings" },
      { id: "items", label: t("app.items"), href: "#items" },
      { id: "free", label: t("app.isItFree"), href: "#free" },
      { id: "account", label: ownTabWords(company.role), href: ACCOUNT },
      ...links.map((l) => ({
        id: l.id,
        label: l.label ? menuWords(l.label) : productName(),
        href: l.href,
        desk: "only" as const,
        group: "apps" as const,
      })),
    ];
    return (
      <Screen desk>
        <div className="app-main">
          <Suspense fallback={<p role="status">{t("app.loading")}</p>}>{screenFor(company)}</Suspense>
        </div>
        <BottomNav
          items={nav}
          current={
            route.startsWith("bookings") ||
            route.startsWith("customers") ||
            route === "damage" ||
            route === "checklists" ||
            route === "reports"
              ? "bookings"
              : route.startsWith("items")
                ? "items"
                : route === "free"
                  ? "free"
                  : "home"
          }
          onNavigate={go}
        />
      </Screen>
    );
  }
}

/** The first screen: how many items, bookings still to come, and what is handed out or due back today. */
function Home({ company }: { company: Company }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const may = seesRental(company.role);
  useEffect(() => {
    if (!may) return;
    api<Overview>("/rental/overview").then(setOverview, (e: unknown) =>
      setError(e instanceof Error ? e.message : t("app.somethingWentWrong")),
    );
  }, [may]);
  return (
    <>
      <ScreenHeader kicker={company.name} title={productName()} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {overview ? (
          <ul className="fc-lines">
            <li>{`${t("app.items")}: ${overview.assets}`}</li>
            <li>{`${t("app.bookings")}: ${overview.bookings}`}</li>
            <li>{`${t("app.handoversToday")}: ${overview.handoversToday}`}</li>
            <li>{`${t("app.returnsToday")}: ${overview.returnsToday}`}</li>
            {overview.overdue > 0 ? <li>{t("app.overdue", { count: overview.overdue })}</li> : null}
            {overview.requests > 0 ? <li>{t("app.requestsOpen", { count: overview.requests })}</li> : null}
            {overview.toClose > 0 ? <li>{t("app.toClose", { count: overview.toClose })}</li> : null}
            {overview.damageOpen > 0 ? <li>{t("app.damageOpen", { count: overview.damageOpen })}</li> : null}
          </ul>
        ) : null}
        {mayWriteRental(company.role) ? (
          <Actions>
            <ButtonLink href="#notifications" variant="secondary">
              {t("app.notifications")}
            </ButtonLink>
          </Actions>
        ) : null}
      </Body>
    </>
  );
}
