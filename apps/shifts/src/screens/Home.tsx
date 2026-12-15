import { lazy, Suspense, useEffect, useState } from "react";
import { Body, greeting, LinkLine, Notice, ScreenHeader, textsOf, type HomeData, type PlannerData } from "@foodcost/ui";
import {
  api,
  changesPeople,
  correctsClock,
  plansRoster,
  seesPeople,
  type Apps,
  type PeopleList,
  type Position,
  type Site,
} from "../api.ts";
import { appName, type Company } from "../App.tsx";
import { today } from "../days.ts";
import en from "../locales/en/home.json";

const t = textsOf("shifts", en);
// What a planner should not forget is fetched after the first screen is up.
const PersonalHome = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.PersonalHome })));
const PlannerTiles = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.PlannerTiles })));
const RemindersList = lazy(() => import("./Checks.tsx").then((m) => ({ default: m.RemindersList })));

/** The first screen: what is set up so far, and the way to the other apps. */
export function Home({ company, apps, go }: { company: Company; apps: Apps; go: (path: string) => void }) {
  const [counts, setCounts] = useState<{ people: number; positions: number; sites: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mine, setMine] = useState<HomeData | null>(null);
  const [planner, setPlanner] = useState<PlannerData | null>(null);
  const sees = seesPeople(company.role);

  useEffect(() => {
    api<HomeData>(`/kitchen/my/home?today=${today()}`).then(setMine, (e: Error) => setError(e.message));
    api<{ planner: PlannerData | null }>(`/kitchen/my/home/planner?today=${today()}`).then(
      (r) => setPlanner(r.planner),
      () => setPlanner(null),
    );
  }, []);

  useEffect(() => {
    if (!sees) return;
    Promise.all([api<PeopleList>("/kitchen/people"), api<Position[]>("/kitchen/positions"), api<Site[]>("/kitchen/sites")]).then(
      ([people, positions, sites]) => setCounts({ people: people.people.length, positions: positions.length, sites: sites.length }),
      (e: Error) => setError(e.message),
    );
  }, [sees]);

  return (
    <>
      <ScreenHeader kicker={company.name} title={appName()} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {mine?.me ? (
          <>
            <h2 className="fc-h2">{greeting(mine.me.name, new Date().getHours())}</h2>
            <Suspense fallback={null}>
              <PersonalHome data={mine} links={{ shifts: "#my", tasks: "#tasks" }} />
            </Suspense>
          </>
        ) : null}
        {planner ? (
          <Suspense fallback={null}>
            {/* What is due is listed below by RemindersList, so only who is in and the answers are counted here. */}
            <PlannerTiles
              data={{ ...planner, reminders: null }}
              links={{ clock: "#clock", asks: "#roster/asks", checks: "#roster/checks" }}
            />
          </Suspense>
        ) : null}
        <LinkLine href="#my" label={t("home.myShifts")} sub={t("home.myShiftsSub")} value="" onOpen={() => go("my")} />
        {correctsClock(company.role) ? (
          <>
            <LinkLine href="#clock" label={t("home.today")} sub={t("home.todaySub")} value="" onOpen={() => go("clock")} />
            <LinkLine
              href="#timesheets"
              label={t("home.timesheets")}
              sub={t("home.timesheetsSub")}
              value=""
              onOpen={() => go("timesheets")}
            />
          </>
        ) : null}
        {changesPeople(company.role) ? (
          <LinkLine href="#email" label={t("home.email")} sub={t("home.emailSub")} value="" onOpen={() => go("email")} />
        ) : null}
        {!sees ? null : (
          <>
            {plansRoster(company.role) ? (
              <Suspense fallback={null}>
                <RemindersList role={company.role} go={go} />
              </Suspense>
            ) : null}
            <p className="fc-lead">
              {changesPeople(company.role) ? t("home.startWithYourSitesPositionsAnd") : t("home.thePeoplePositionsAndSitesOf")}
            </p>
            <LinkLine href="#roster" label={t("home.roster")} sub={t("home.whoWorksWhenPerSite")} value="" onOpen={() => go("roster")} />
            {plansRoster(company.role) && apps.dimona !== false ? (
              <LinkLine
                href="#dimona"
                label={t("home.dimona")}
                sub={t("home.whatToDeclareToTheRsz")}
                value=""
                onOpen={() => go("dimona")}
              />
            ) : null}
            <LinkLine
              href="#people"
              label={t("home.people")}
              sub={t("home.whoWorksHereAndOnWhich")}
              value={counts ? String(counts.people) : ""}
              onOpen={() => go("people")}
            />
            <LinkLine
              href="#positions"
              label={t("home.positions")}
              sub={t("home.theJobsAShiftCanBe")}
              value={counts ? String(counts.positions) : ""}
              onOpen={() => go("positions")}
            />
            <LinkLine
              href="#sites"
              label={t("home.sites")}
              sub={t("home.wherePeopleWorkAndWhenIt")}
              value={counts ? String(counts.sites) : ""}
              onOpen={() => go("sites")}
            />
          </>
        )}
        {apps.kitchen ? (
          <>
            <h2 className="fc-h2">{t("home.otherApps")}</h2>
            <LinkLine href="/" label={t("home.foodCosting")} sub={t("home.recipesPricesMenuAndStock")} value="" />
          </>
        ) : null}
      </Body>
    </>
  );
}
