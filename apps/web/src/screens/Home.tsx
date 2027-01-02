import { lazy, Suspense, useEffect, useState } from "react";
import {
  Body,
  greeting,
  Notice,
  ScreenHeader,
  textsOf,
  type HomeData,
  type HomeLayout,
  type KitchenData,
  type PlannerData,
} from "@foodcost/ui";
import { api, type Apps, type Me } from "../api.ts";
import en from "../locales/en/home.json";

const t = textsOf("web", en);
// The numbers are drawn by code fetched only once there is something to draw (the first script has a size budget).
// The reminder about personal details is its own small piece, fetched after Home is drawn (the first script has a size budget).
const DetailsNudge = lazy(() => import("./DetailsNudge.tsx").then((m) => ({ default: m.DetailsNudge })));
const FindBar = lazy(() => import("./QuickFind.tsx").then((m) => ({ default: m.FindBar })));
const HomeBlocks = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.HomeBlocks })));

/** The day on this phone, as the server wants it (YYYY-MM-DD). */
const localDay = () => new Date().toLocaleDateString("en-CA");

/**
 * The first screen: a greeting and the person's own shifts and hours, from `GET /my/home` (shift planning is
 * its own app, so this is asked for only when that app is on). A person with no staff record gets the greeting only.
 */
export function Home({
  me,
  apps,
  findTabs,
}: {
  me: Me & { activeCompany: NonNullable<Me["activeCompany"]> };
  apps: Apps;
  /** The screens and settings the person can open; given, Home has a search bar (the phone has no Ctrl K). */
  findTabs?: { label: string; href: string }[];
}) {
  const [data, setData] = useState<HomeData | null>(null);
  const [planner, setPlanner] = useState<PlannerData | null>(null);
  const [kitchen, setKitchen] = useState<KitchenData | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The person's own order of the blocks; undefined until asked, so Home is not drawn in one order and then another.
  const [layout, setLayout] = useState<HomeLayout | null | undefined>(undefined);
  useEffect(() => {
    api<{ layout: HomeLayout | null }>("/kitchen/home-layout").then(
      (r) => setLayout(r.layout),
      () => setLayout(null),
    );
  }, []);
  useEffect(() => {
    if (!apps.kitchen) return;
    // How many hours today has had on this phone, so "today" is the person's own day.
    const hours = Math.max(1, Math.ceil((Date.now() - new Date().setHours(0, 0, 0, 0)) / 3_600_000));
    api<{ kitchen: KitchenData | null }>(`/kitchen/home?hours=${hours}&today=${localDay()}`).then(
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
  /** Saves the person's order of the blocks; null goes back to the standard order. */
  const saveLayout = async (next: HomeLayout | null) => {
    const r = await api<{ layout: HomeLayout | null }>("/kitchen/home-layout", next ? { method: "PUT", body: next } : { method: "DELETE" });
    setLayout(r.layout);
  };
  return (
    <>
      <ScreenHeader kicker={me.activeCompany.name} title={greeting(me.user.name, new Date().getHours())} />
      <Body>
        {findTabs ? (
          <Suspense fallback={null}>
            <FindBar tabs={findTabs} />
          </Suspense>
        ) : null}
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {apps.shifts ? (
          <Suspense fallback={null}>
            <DetailsNudge />
          </Suspense>
        ) : null}
        {!apps.shifts && !kitchen ? <p className="fc-lead">{t("home.nothingYet")}</p> : null}
        {layout !== undefined && (data?.me || planner || kitchen) ? (
          <Suspense fallback={null}>
            <HomeBlocks
              layout={layout}
              save={saveLayout}
              sources={{ personal: data, planner, kitchen }}
              links={{
                shifts: "/shifts/#my",
                tasks: "/shifts/#tasks",
                clock: "/shifts/#clock",
                asks: "/shifts/#roster/asks",
                checks: "/shifts/#roster/checks",
                stock: "#stock",
                orders: "/inventory/#orders",
                sold: "#stock/orders",
                suppliers: "#prices/supplier-prices",
                quotes: "/admin/#quotes",
                temperatures: "/inventory/#temperatures",
              }}
            />
          </Suspense>
        ) : null}
      </Body>
    </>
  );
}
