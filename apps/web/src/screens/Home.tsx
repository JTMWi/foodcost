import { lazy, Suspense, useEffect, useState } from "react";
import { Body, greeting, Notice, ScreenHeader, textsOf, type HomeData } from "@foodcost/ui";
import { api, type Apps, type Me } from "../api.ts";
import en from "../locales/en/home.json";

const t = textsOf("web", en);
// The numbers are drawn by code fetched only once there is something to draw (the first script has a size budget).
const PersonalHome = lazy(() => import("@foodcost/ui/home").then((m) => ({ default: m.PersonalHome })));

/** The day on this phone, as the server wants it (YYYY-MM-DD). */
const localDay = () => new Date().toLocaleDateString("en-CA");

/**
 * The first screen: a greeting and the person's own shifts and hours, from `GET /my/home` (shift planning is
 * its own app, so this is asked for only when that app is on). A person with no staff record gets the greeting only.
 */
export function Home({ me, apps }: { me: Me & { activeCompany: NonNullable<Me["activeCompany"]> }; apps: Apps }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!apps.shifts) return;
    api<HomeData>(`/kitchen/my/home?today=${localDay()}`).then(setData, (e: Error) => setError(e.message));
  }, [apps.shifts]);
  return (
    <>
      <ScreenHeader kicker={me.activeCompany.name} title={greeting(me.user.name, new Date().getHours())} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {!apps.shifts ? <p className="fc-lead">{t("home.nothingYet")}</p> : null}
        {data?.me ? (
          <Suspense fallback={null}>
            <PersonalHome data={data} links={{ shifts: "/shifts/#my", tasks: "/shifts/#tasks" }} />
          </Suspense>
        ) : null}
      </Body>
    </>
  );
}
