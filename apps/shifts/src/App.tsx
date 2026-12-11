import { lazy, Suspense, useCallback, useEffect, useState, type ComponentType } from "react";
import { Actions, Body, BottomNav, ButtonLink, install, Notice, productName, Screen, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, ApiError, plansRoster, seesPeople, type Apps, type Me } from "./api.ts";
import { isDay, today } from "./days.ts";
import { VIEWS } from "./roster.ts";
import { Home } from "./screens/Home.tsx";
import { Roster } from "./screens/Roster.tsx";
import { ShiftForm } from "./screens/Shift.tsx";
import en from "./locales/en/app.json";

const t = textsOf("shifts", en);

// The roster is what this app is opened for; the screens that set it up are fetched when first used.
const later = <P extends object>(load: () => Promise<ComponentType<P>>) => lazy(async () => ({ default: await load() }));
const PeopleList = later(() => import("./screens/People.tsx").then((m) => m.PeopleList));
const PersonForm = later(() => import("./screens/People.tsx").then((m) => m.PersonForm));
const ContractForm = later(() => import("./screens/People.tsx").then((m) => m.ContractForm));
const PositionList = later(() => import("./screens/Positions.tsx").then((m) => m.PositionList));
const PositionForm = later(() => import("./screens/Positions.tsx").then((m) => m.PositionForm));
const NeedsForm = later(() => import("./screens/Needs.tsx").then((m) => m.NeedsForm));
const SiteList = later(() => import("./screens/Sites.tsx").then((m) => m.SiteList));
const SiteForm = later(() => import("./screens/Sites.tsx").then((m) => m.SiteForm));

export type Company = NonNullable<Me["activeCompany"]>;
type State =
  | { kind: "loading" }
  | { kind: "signin" }
  | { kind: "nocompany" }
  | { kind: "off"; company: Company }
  | { kind: "ready"; me: Me & { activeCompany: Company }; apps: Apps }
  | { kind: "error"; message: string };

/** Sign-in, the team, backups and the look are in the app at the front door, under You. */
const ACCOUNT = "/#account";
const readHash = () => window.location.hash.replace(/^#\/?/, "") || "home";
/** This app's name: the install's own where it only plans shifts, "Shifts" next to food costing. */
export const appName = () => (install().startApp === "shifts" ? productName() : t("app.shifts"));

export function App() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [path, setPath] = useState(readHash);

  const load = useCallback(async () => {
    try {
      const me = await api<Me>("/me");
      if (!me.activeCompany) return setState({ kind: "nocompany" });
      const apps = await api<Apps>("/kitchen/apps");
      setState(
        apps.shifts
          ? { kind: "ready", me: me as Extract<State, { kind: "ready" }>["me"], apps }
          : { kind: "off", company: me.activeCompany },
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return setState({ kind: "signin" });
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
    if (p === "account") window.location.assign(ACCOUNT);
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
    if (state.kind === "error")
      return (
        <Screen>
          <Body>
            <Notice tone="error">{state.message}</Notice>
          </Body>
        </Screen>
      );
    if (state.kind === "signin" || state.kind === "nocompany") {
      return (
        <Screen>
          <ScreenHeader kicker={productName()} title={appName()} />
          <Body>
            <p>
              {state.kind === "signin"
                ? t("app.signInFirstShiftPlanningUses", { product: productName() })
                : t("app.chooseOrSetUpYourBusiness", { product: productName() })}
            </p>
            <Actions>
              <ButtonLink href="/" variant="primary">
                {state.kind === "signin" ? t("app.signIn") : t("app.setUpYourBusiness")}
              </ButtonLink>
            </Actions>
          </Body>
        </Screen>
      );
    }
    if (state.kind === "off") {
      return (
        <Screen>
          <ScreenHeader kicker={state.company.name} title={appName()} />
          <Body>
            <p>{t("app.shiftPlanningIsSwitchedOffFor")}</p>
            <Actions>
              <ButtonLink href={ACCOUNT} variant="primary">
                {t("app.openYou")}
              </ButtonLink>
            </Actions>
          </Body>
        </Screen>
      );
    }
    const company = state.me.activeCompany;
    const { role } = company;
    const [asked = "home", id, sub, subId] = path.split("/");
    // Ordinary staff have nothing under People, Positions or Sites; every address shows them the first screen.
    const section = seesPeople(role) ? asked : "home";
    let screen;
    if (section === "people" && id && sub === "contract" && subId)
      screen = <ContractForm key={`${id}/${subId}`} personId={id} id={subId === "new" ? null : subId} go={go} />;
    else if (section === "roster" && id === "shift" && sub && plansRoster(role))
      screen = <ShiftForm key={`${sub}/${subId ?? ""}`} id={sub === "new" ? null : sub} day={isDay(subId) ? subId : today()} go={go} />;
    else if (section === "roster" && id === "needs" && plansRoster(role)) screen = <NeedsForm go={go} />;
    else if (section === "roster") {
      const view = VIEWS.find((v) => v === id) ?? "week";
      screen = <Roster company={company} view={view} day={isDay(sub) ? sub : today()} go={go} />;
    } else if (section === "people" && id) screen = <PersonForm key={id} id={id === "new" ? null : id} go={go} />;
    else if (section === "people") screen = <PeopleList company={company} go={go} />;
    else if (section === "positions" && id) screen = <PositionForm key={id} id={id} go={go} />;
    else if (section === "positions") screen = <PositionList company={company} go={go} />;
    else if (section === "sites" && id) screen = <SiteForm key={id} id={id === "new" ? null : id} go={go} />;
    else if (section === "sites") screen = <SiteList company={company} go={go} />;
    else screen = <Home company={company} apps={state.apps} go={go} />;

    const nav = [
      { id: "home", label: appName(), href: "#home" },
      ...(seesPeople(role)
        ? [
            { id: "roster", label: t("app.roster"), href: "#roster" },
            { id: "people", label: t("app.people"), href: "#people" },
          ]
        : []),
      { id: "account", label: t("app.you"), href: ACCOUNT },
    ];
    return (
      <Screen>
        <div className="app-main">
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
        <BottomNav items={nav} current={nav.some((n) => n.id === section) ? section : "home"} onNavigate={go} />
      </Screen>
    );
  }
}
