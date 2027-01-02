import { Suspense, useCallback, useEffect, useState } from "react";
import {
  Actions,
  Body,
  appLinksForRole,
  barItemsIn,
  Sidebar,
  ButtonLink,
  install,
  TabMenu,
  cachedStart,
  forgetStart,
  rememberStart,
  WarmApps,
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
  standingIn,
  textsOf,
  type MenuApps,
  later,
} from "@foodcost/ui";
import { api, ApiError, changesPeople, correctsClock, plansRoster, seesPeople, type Apps, type Me } from "./api.ts";
import { isDay, mondayOf, today } from "./days.ts";
import { VIEWS } from "./roster.ts";
import { Home } from "./screens/Home.tsx";
import { Roster } from "./screens/Roster.tsx";
import en from "./locales/en/app.json";

const t = textsOf("shifts", en);

// The roster is what this app is opened for; the screens that set it up are fetched when first used.
// The shift form is opened from the roster by a tap: fetched then, so the first script stays small.
const ShiftForm = later(() => import("./screens/Shift.tsx").then((m) => m.ShiftForm));
const PeopleList = later(() => import("./screens/People.tsx").then((m) => m.PeopleList));
const PersonForm = later(() => import("./screens/People.tsx").then((m) => m.PersonForm));
const ManagerChart = later(() => import("./screens/Managers.tsx").then((m) => m.ManagerChart));
const ContractForm = later(() => import("./screens/People.tsx").then((m) => m.ContractForm));
const PositionList = later(() => import("./screens/Positions.tsx").then((m) => m.PositionList));
const PositionForm = later(() => import("./screens/Positions.tsx").then((m) => m.PositionForm));
const MyShifts = later(() => import("./screens/Mine.tsx").then((m) => m.MyShifts));
const TimesForm = later(() => import("./screens/Times.tsx").then((m) => m.TimesForm));
const Asks = later(() => import("./screens/Asks.tsx").then((m) => m.Asks));
const FreeScreen = later(() => import("./screens/Free.tsx").then((m) => m.FreeScreen));
const Announcements = later(() => import("./screens/Announcements.tsx").then((m) => m.Announcements));
const NeedsForm = later(() => import("./screens/Needs.tsx").then((m) => m.NeedsForm));
const Checks = later(() => import("./screens/Checks.tsx").then((m) => m.Checks));
const Rules = later(() => import("./screens/Checks.tsx").then((m) => m.Rules));
const DimonaList = later(() => import("./screens/Dimona.tsx").then((m) => m.DimonaList));
const TasksDay = later(() => import("./screens/Tasks.tsx").then((m) => m.TasksDay));
const TaskDetail = later(() => import("./screens/Tasks.tsx").then((m) => m.TaskDetail));
const TaskRepeats = later(() => import("./screens/TaskRepeats.tsx").then((m) => m.TaskRepeats));
const TaskLibrary = later(() => import("./screens/TaskLibrary.tsx").then((m) => m.TaskLibrary));
const TaskForm = later(() => import("./screens/TaskLibrary.tsx").then((m) => m.TaskForm));
const RecipePlan = later(() => import("./screens/RecipePlan.tsx").then((m) => m.RecipePlan));
const GiveForm = later(() => import("./screens/TaskLibrary.tsx").then((m) => m.GiveForm));
const Papers = later(() => import("./screens/Papers.tsx").then((m) => m.Papers));
const SiteList = later(() => import("./screens/Sites.tsx").then((m) => m.SiteList));
const ClockBoard = later(() => import("./screens/Clock.tsx").then((m) => m.ClockBoard));
const ClockPerson = later(() => import("./screens/Clock.tsx").then((m) => m.ClockPerson));
const TimesheetList = later(() => import("./screens/Timesheets.tsx").then((m) => m.TimesheetList));
const TimesheetDetail = later(() => import("./screens/Timesheets.tsx").then((m) => m.TimesheetDetail));
const MyHours = later(() => import("./screens/Timesheets.tsx").then((m) => m.MyHours));
const EmailScreen = later(() => import("./screens/Email.tsx").then((m) => m.EmailScreen));
const AttendanceScreen = later(() => import("./screens/Attendance.tsx").then((m) => m.AttendanceScreen));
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
/** The first tab and its screen: "Home" beside "My shifts" and "Roster"; an install that only plans shifts keeps the product's name. */
export const homeName = () => (install().startApp === "shifts" ? productName() : t("app.home"));

/** The last start of this tab (an app opened from another one): drawn at once, checked again by `load`. */
function startedState(): State {
  const known = cachedStart<{ me: Extract<State, { kind: "ready" }>["me"]; apps: Apps }>("shifts");
  const company = known?.me?.activeCompany;
  if (!known || !company || !known.apps.shifts) return { kind: "loading" };
  rememberAccess(company.role, company.permissions, company.roles, company.plan);
  rememberLook(lookOfKind(company, "staff"));
  rememberTemplates(company.templates, "staff");
  return { kind: "ready", me: known.me, apps: known.apps };
}

export function App() {
  const [state, setState] = useState<State>(startedState);
  const [path, setPath] = useState(readHash);

  const load = useCallback(async () => {
    try {
      const me = await api<Me>("/me");
      if (!me.activeCompany) return setState({ kind: "nocompany" });
      rememberAccess(me.activeCompany.role, me.activeCompany.permissions, me.activeCompany.roles, me.activeCompany.plan);
      rememberLook(lookOfKind(me.activeCompany, "staff"));
      rememberTemplates(me.activeCompany.templates, "staff");
      const apps = await api<Apps>("/kitchen/apps");
      if (apps.shifts) rememberStart("shifts", { me, apps });
      setState(
        apps.shifts
          ? { kind: "ready", me: me as Extract<State, { kind: "ready" }>["me"], apps }
          : { kind: "off", company: me.activeCompany },
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        forgetStart();
        return setState({ kind: "signin" });
      }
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
                {state.kind === "signin" ? t("app.signIn") : t("app.setUpYourBusiness", { product: productName() })}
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
                {changesPeople(state.company.role) ? t("app.openAdmin") : t("app.openYou")}
              </ButtonLink>
            </Actions>
          </Body>
        </Screen>
      );
    }
    const company = state.me.activeCompany;
    const { role } = company;
    const [asked = "home", id, sub, subId] = path.split("/");
    // Ordinary staff have their own shifts and nothing under Roster, People, Positions or Sites.
    const tasksOn = state.apps.tasks;
    // A business that does not use the Dimona list hides it (back office, Apps); an answer without it shows it.
    const dimonaOn = state.apps.dimona !== false;
    const clocks =
      (correctsClock(role) && ["clock", "timesheets", "attendance"].includes(asked)) || (changesPeople(role) && asked === "email");
    const section = seesPeople(role) || asked === "my" || (asked === "tasks" && tasksOn) || clocks ? asked : "home";
    let screen;
    if (section === "my" && id === "hours")
      screen = <MyHours key={id + (sub ?? "")} week={isDay(sub) ? mondayOf(sub) : mondayOf(today())} go={go} />;
    else if (section === "clock" && correctsClock(role))
      screen = sub ? (
        <ClockPerson key={`${id}/${sub}`} day={isDay(id) ? id : today()} staffId={sub} go={go} />
      ) : (
        <ClockBoard key={id ?? "today"} day={isDay(id) ? id : today()} go={go} />
      );
    else if (section === "timesheets" && correctsClock(role))
      screen = sub ? (
        <TimesheetDetail key={`${id}/${sub}`} week={isDay(id) ? mondayOf(id) : mondayOf(today())} staffId={sub} role={role} go={go} />
      ) : (
        <TimesheetList key={id ?? "week"} week={isDay(id) ? mondayOf(id) : mondayOf(today())} go={go} />
      );
    else if (section === "email" && changesPeople(role)) screen = <EmailScreen go={go} />;
    else if (section === "attendance" && correctsClock(role)) screen = <AttendanceScreen from={id ?? ""} role={role} go={go} />;
    else if (section === "my")
      screen = id === "times" ? <TimesForm key="mine" staffId={null} go={go} /> : <MyShifts company={company} go={go} tasksOn={tasksOn} />;
    else if (section === "tasks" && id === "task" && sub) screen = <TaskDetail key={sub} id={sub} company={company} go={go} />;
    else if (section === "tasks" && id === "library" && sub && plansRoster(role))
      screen = <TaskForm key={sub} id={sub === "new" ? null : sub} company={company} go={go} />;
    else if (section === "tasks" && id === "repeats" && plansRoster(role)) screen = <TaskRepeats company={company} go={go} />;
    else if (section === "tasks" && id === "library" && plansRoster(role))
      screen = <TaskLibrary company={company} go={go} kitchenOn={state.apps.kitchen} />;
    else if (section === "tasks" && id === "plan" && sub && plansRoster(role) && state.apps.kitchen)
      screen = <RecipePlan key={sub} recipeId={sub} day={today()} company={company} go={go} />;
    else if (section === "tasks" && id === "give" && plansRoster(role))
      screen = <GiveForm day={isDay(sub) ? sub : today()} company={company} go={go} />;
    else if (section === "tasks")
      screen = <TasksDay key={isDay(id) ? id : "today"} company={company} day={isDay(id) ? id : today()} go={go} />;
    else if (section === "roster" && id === "asks" && plansRoster(role)) screen = <Asks go={go} />;
    else if (section === "roster" && id === "free" && plansRoster(role))
      screen = <FreeScreen key={sub ?? "now"} from={sub ?? ""} go={go} />;
    else if (section === "roster" && id === "announcements" && plansRoster(role)) screen = <Announcements go={go} />;
    else if (section === "roster" && id === "times" && sub && plansRoster(role)) screen = <TimesForm key={sub} staffId={sub} go={go} />;
    else if (section === "people" && id && sub === "papers" && changesPeople(role)) screen = <Papers key={id} personId={id} go={go} />;
    else if (section === "people" && id && sub === "contract" && subId)
      screen = <ContractForm key={`${id}/${subId}`} personId={id} id={subId === "new" ? null : subId} go={go} />;
    else if (section === "roster" && id === "shift" && sub && plansRoster(role))
      screen = (
        <ShiftForm
          key={`${sub}/${subId ?? ""}`}
          id={sub === "new" ? null : sub}
          day={isDay(subId) ? subId : today()}
          go={go}
          role={role}
          tasksOn={tasksOn}
        />
      );
    else if (section === "roster" && id === "needs" && plansRoster(role)) screen = <NeedsForm go={go} />;
    else if (section === "roster" && id === "checks")
      screen = <Checks role={role} day={isDay(sub) ? sub : today()} go={go} dimona={dimonaOn} />;
    else if (section === "roster" && id === "rules") screen = <Rules role={role} go={go} />;
    // The Dimona list is a page of its own; the old address under the roster opens the same page.
    else if (section === "dimona" && plansRoster(role) && dimonaOn) screen = <DimonaList day={isDay(id) ? id : today()} go={go} />;
    else if (section === "roster" && id === "dimona" && plansRoster(role) && dimonaOn)
      screen = <DimonaList day={isDay(sub) ? sub : today()} go={go} />;
    else if (section === "roster") {
      const view = VIEWS.find((v) => v === id) ?? "week";
      screen = <Roster company={company} view={view} day={isDay(sub) ? sub : today()} go={go} dimona={dimonaOn} />;
    } else if (section === "people" && id === "chart" && seesPeople(role)) screen = <ManagerChart go={go} />;
    else if (section === "people" && id)
      screen = <PersonForm key={id} id={id === "new" ? null : id} go={go} role={role} dimona={dimonaOn} />;
    else if (section === "people") screen = <PeopleList company={company} go={go} />;
    else if (section === "positions" && id) screen = <PositionForm key={id} id={id} go={go} />;
    else if (section === "positions") screen = <PositionList company={company} go={go} />;
    else if (section === "sites" && id) screen = <SiteForm key={id} id={id === "new" ? null : id} go={go} />;
    else if (section === "sites") screen = <SiteList company={company} go={go} />;
    else screen = <Home company={company} apps={state.apps} go={go} />;

    // The shared main menus (navigation plan): the bottom bar holds the menus, the row under the header the screens of the one the person is in.
    const menus = menusForRole(role, state.apps as MenuApps);
    const here = standingIn(menus, "shifts", path);
    const bar = barItemsIn(menus, "shifts", {
      own: ownTabWords(role),
      homeLabel: homeName(),
      ownHref: ACCOUNT,
      links: appLinksForRole(role, state.apps as MenuApps, "shifts"),
    });
    return (
      <Screen desk>
        <div className="app-main">
          {here ? <TabMenu app="shifts" menu={here.menu} tab={here.tab} /> : null}
          <WarmApps app="shifts" menus={menus} />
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
        <Sidebar
          items={bar.items}
          current={here && bar.items.some((n) => n.id === here.menu.id) ? here.menu.id : "home"}
          onNavigate={(id) => openBarItem(bar.items, id, go)}
        />
      </Screen>
    );
  }
}
