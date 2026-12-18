import { useEffect, useState } from "react";
import { t } from "./texts";
import "./kitchen-map.css";

/*
 * The kitchen plan of a site, read only (ADR 0037, kitchen plan, phase 2). Its own entry, so it stays out of the first scripts of the
 * apps that show it: they fetch it when someone asks where a thing is kept. Places and sizes are fractions of the room in thousandths.
 */
export interface MapPlan {
  walls: { id: string; points: [number, number][]; thickness: number }[];
  items: { id: string; kind: string; x: number; y: number; w: number; h: number; rotation: number }[];
  marks: {
    id: string;
    kind: "station" | "storage";
    stationId: string | null;
    locationId: string | null;
    name: string;
    x: number;
    y: number;
    w: number;
    h: number;
    rotation: number;
  }[];
}

const box = (b: { x: number; y: number; w: number; h: number; rotation: number }) => ({
  left: `${b.x / 10}%`,
  top: `${b.y / 10}%`,
  width: `${b.w / 10}%`,
  height: `${b.h / 10}%`,
  transform: `rotate(${b.rotation}deg)`,
});

/** The plan drawn; the storage places in `lit` (stock location ids) stand out and the rest is shown dimmed for context. */
export function KitchenMap({ plan, lit = [] }: { plan: MapPlan; lit?: string[] }) {
  return (
    <div className="fc-kmap" role="group" aria-label={t("kitchenMap.plan")}>
      <svg className="fc-kmap__svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {plan.walls.map((w) => (
          <polyline
            key={w.id}
            className="fc-kmap__wall"
            points={w.points.map((p) => `${p[0]},${p[1]}`).join(" ")}
            strokeWidth={w.thickness}
          />
        ))}
      </svg>
      {plan.items.map((i) => (
        <div key={i.id} className="fc-kmap__item" aria-hidden="true" style={box(i)} />
      ))}
      {plan.marks.map((m) => {
        const on = m.locationId != null && lit.includes(m.locationId);
        return (
          <div
            key={m.id}
            role="img"
            className={`fc-kmap__mark fc-kmap__mark--${m.kind}${on ? " fc-kmap__mark--lit" : ""}`}
            aria-label={
              m.kind === "station"
                ? t("kitchenMap.stationLabel", { name: m.name })
                : t(on ? "kitchenMap.storageLit" : "kitchenMap.storageLabel", { name: m.name })
            }
            style={box(m)}
          >
            <span className="fc-kmap__name">{m.name}</span>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Asks for the kitchen plan of a site and draws it with some stock locations lit. `load` answers the plan (an app's own call to
 * `/kitchen/floor?siteId=...&room=kitchen`); a refusal or an empty plan says so in words. `places` names the lit locations, to say which
 * of them are not on the plan.
 */
export function WhereMap({ load, places }: { load: () => Promise<MapPlan>; places: { id: string; name: string }[] }) {
  const [state, setState] = useState<{ kind: "loading" } | { kind: "failed" } | { kind: "ready"; plan: MapPlan }>({ kind: "loading" });
  useEffect(() => {
    let live = true;
    load().then(
      (plan) => live && setState({ kind: "ready", plan }),
      () => live && setState({ kind: "failed" }),
    );
    return () => {
      live = false;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (state.kind === "loading") return <p className="fc-muted">{t("kitchenMap.loading")}</p>;
  if (state.kind === "failed") return <p className="fc-muted">{t("kitchenMap.couldNotLoad")}</p>;
  const plan = state.plan;
  if (plan.marks.length === 0 && plan.items.length === 0) return <p className="fc-muted">{t("kitchenMap.noPlan")}</p>;
  const placed = new Set(plan.marks.map((m) => m.locationId));
  const missing = places.filter((p) => !placed.has(p.id));
  return (
    <>
      <KitchenMap plan={plan} lit={places.map((p) => p.id)} />
      {places.length > 0 && missing.length === places.length ? <p className="fc-muted">{t("kitchenMap.nonePlaced")}</p> : null}
      {missing.length > 0 && missing.length < places.length ? (
        <p className="fc-muted">{t("kitchenMap.notOnPlan", { count: missing.length, places: missing.map((p) => p.name).join(", ") })}</p>
      ) : null}
    </>
  );
}
