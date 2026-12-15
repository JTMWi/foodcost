import { lazy, Suspense, useEffect, useState } from "react";
import { Body, greeting, Notice, ScreenHeader, textsOf, type HomeData, type KitchenData, type PlannerData } from "@foodcost/ui";
import { api, type Apps, type Me } from "../api.ts";
import en from "../locales/en/home.json";

const t = textsOf("web", en);
// The numbers are drawn by code fetched only once there is something to draw (the first script has a size budget).
const PersonalHome = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.PersonalHome })));
const KitchenTiles = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.KitchenTiles })));
const PlannerTiles = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.PlannerTiles })));

/** The day on this phone, as the server wants it (YYYY-MM-DD). */
const localDay = () => new Date().toLocaleDateString("en-CA");

/**
 * The first screen: a greeting and the person's own shifts and hours, from `GET /my/home` (shift planning is
 * its own app, so this is asked for only when that app is on). A person with no staff record gets the greeting only.
 */
export function Home({ me, apps }: { me: Me & { activeCompany: NonNullable<Me["activeCompany"]> }; apps: Apps }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [planner, setPlanner] = useState<PlannerData | null>(null);
  const [kitchen, setKitchen] = useState<KitchenData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!apps.kitchen) return;
    // How many hours today has had on this phone, so "today" is the person's own day.
    const hours = Math.max(1, Math.ceil((Date.now() - new Date().setHours(0, 0, 0, 0)) / 3_600_000));
    api<{ kitchen: KitchenData | null }>(`/kitchen/home?hours=${hours}`).then(
      (r) => setKitchen(r.kitchen),
      () => setKitchen(null),
    );
  }, [apps.kitchen]);
  useEffect(() => {
    if (!apps.shifts) return;
    api<HomeData>(`/kitchen/my/home?today=${localDay()}`).then(setData, (e: Error) => setError(e.message));
    // Counts for planners; an answer of null means this person plans nothing, and a failure only leaves the tiles out.
    api<{ planner: PlannerData | null }>(`/kitchen/my/home/planner?today=${localDay()}`).then(
      (r) => setPlanner(r.planner),
      () => setPlanner(null),
    );
  }, [apps.shifts]);
  return (
    <>
      <ScreenHeader kicker={me.activeCompany.name} title={greeting(me.user.name, new Date().getHours())} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {!apps.shifts && !kitchen ? <p className="fc-lead">{t("home.nothingYet")}</p> : null}
        {data?.me ? (
          <Suspense fallback={null}>
            <PersonalHome data={data} links={{ shifts: "/shifts/#my", tasks: "/shifts/#tasks" }} />
          </Suspense>
        ) : null}
        {planner ? (
          <Suspense fallback={null}>
            <PlannerTiles
              data={planner}
              links={{ clock: "/shifts/#clock", asks: "/shifts/#roster/asks", checks: "/shifts/#roster/checks" }}
            />
          </Suspense>
        ) : null}
        {kitchen ? (
          <Suspense fallback={null}>
            <KitchenTiles
              data={kitchen}
              links={{ stock: "#stock", orders: "/inventory/#orders", sold: "#stock/orders", suppliers: "#prices/supplier-prices" }}
            />
          </Suspense>
        ) : null}
      </Body>
    </>
  );
}
