import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { followDeviceLanguage, productName, rememberLook, rememberTemplates, textsOf } from "@foodcost/ui";
import { ask, Offline, SwitchedOff, Unpaired, type Config } from "./api.ts";
import { Display } from "./modes/Display.tsx";
import { Kitchen } from "./modes/Kitchen.tsx";
import { Menu } from "./modes/Menu.tsx";
import { Today } from "./modes/Today.tsx";
import en from "./locales/en/app.json";

const t = textsOf("screen", en);
// The clock kiosk is the biggest mode and the one least screens use: fetched when a screen is given that mode.
const Board = lazy(() => import("./modes/Board.tsx").then((m) => ({ default: m.Board })));
const Pictures = lazy(() => import("./modes/Pictures.tsx").then((m) => ({ default: m.Pictures })));
const Prep = lazy(() => import("./modes/Prep.tsx").then((m) => ({ default: m.Prep })));
const Clock = lazy(() => import("./modes/clock/Clock.tsx").then((m) => ({ default: m.Clock })));

interface Pairing {
  code: string;
  secret: string;
  expiresAt: number;
}
const KEPT = "foodcost.screen.pairing";
const CONFIG_EVERY_MS = 45_000;
/** After this long without an answer the screen says what it shows may be out of date. */
const STALE_AFTER_MS = 30 * 60_000;

function keptPairing(): Pairing | null {
  try {
    const p = JSON.parse(sessionStorage.getItem(KEPT) ?? "null") as Pairing | null;
    return p && p.expiresAt > Date.now() ? p : null;
  } catch {
    return null;
  }
}

/** A screen: unpaired it shows a code to type in the back office; paired it shows the mode it was given and follows changes. */
export function App() {
  const [config, setConfig] = useState<Config | null>(null);
  const [pairing, setPairing] = useState<Pairing | null>(null);
  const [lastGood, setLastGood] = useState(0);
  const [offline, setOffline] = useState(false);
  const [checked, setChecked] = useState(false);
  /** Store screens are switched off for the business: still paired, so no code is shown and nothing is forgotten. */
  const [switchedOff, setSwitchedOff] = useState(false);
  const heard = useRef(0);

  const load = useCallback(async () => {
    try {
      const c = await ask<Config>("/config");
      setConfig(c);
      // The sizes of a look are for the apps: a kitchen display has its own text size in the look's kitchen choices.
      rememberLook(c.look && typeof c.look === "object" ? { ...(c.look as object), sizes: null } : c.look);
      rememberTemplates({ customer: c.template ?? null }, "customer");
      followDeviceLanguage(typeof c.config?.language === "string" ? c.config.language : null);
      setPairing(null);
      setOffline(false);
      setSwitchedOff(false);
      heard.current = Date.now();
      setLastGood(heard.current);
    } catch (e) {
      if (e instanceof SwitchedOff) setSwitchedOff(true);
      else if (e instanceof Unpaired) {
        setSwitchedOff(false);
        setConfig(null);
      } else if (e instanceof Offline) setOffline(true);
    } finally {
      setChecked(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  // A paired screen asks again now and then: a change of mode or options in the back office reaches it by itself.
  useEffect(() => {
    if (!config && !switchedOff) return;
    const id = setInterval(() => void load(), CONFIG_EVERY_MS);
    return () => clearInterval(id);
  }, [config, switchedOff, load]);

  // An unpaired screen shows a code and asks every few seconds whether someone typed it.
  useEffect(() => {
    if (!checked || config || switchedOff) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fresh = async () => {
      try {
        const p = await ask<Pairing>("/pair", { method: "POST" });
        sessionStorage.setItem(KEPT, JSON.stringify(p));
        if (!stop) setPairing(p);
        return p;
      } catch {
        return null;
      }
    };
    const loop = async (p: Pairing | null) => {
      if (stop) return;
      const current = p ?? (await fresh());
      if (!current) {
        timer = setTimeout(() => void loop(null), 5000);
        return;
      }
      setPairing(current);
      try {
        const r = await ask<{ state: "waiting" | "expired" | "paired" }>("/pair/poll", {
          method: "POST",
          body: { secret: current.secret },
        });
        if (r.state === "paired") {
          sessionStorage.removeItem(KEPT);
          await load();
          return;
        }
        if (r.state === "expired") {
          sessionStorage.removeItem(KEPT);
          timer = setTimeout(() => void loop(null), 500);
          return;
        }
      } catch {
        /* no signal: try again */
      }
      timer = setTimeout(() => void loop(current), 3000);
    };
    void loop(keptPairing());
    return () => {
      stop = true;
      if (timer) clearTimeout(timer);
    };
  }, [checked, config, switchedOff, load]);

  if (!checked) return <main className="sc sc--center">{t("app.loading")}</main>;
  if (switchedOff)
    return (
      <main className="sc sc--center">
        <p className="sc-small">{t("app.switchedOff")}</p>
        <p className="sc-small">{t("app.switchedOffHow")}</p>
      </main>
    );
  if (!config) {
    return (
      <main className="sc sc--center">
        <p className="sc-small">{t("app.pairIntro", { product: productName() })}</p>
        <p className="sc-code" aria-label={t("app.codeLabel")}>
          {pairing ? pairing.code.replace(/(...)(...)/, "$1 $2") : "…"}
        </p>
        <p className="sc-small">{t("app.pairHow")}</p>
        {offline ? <p className="sc-small">{t("app.offline")}</p> : null}
      </main>
    );
  }
  const stale = lastGood > 0 && Date.now() - lastGood > STALE_AFTER_MS;
  return (
    <>
      {config.mode === "kitchen" ? (
        <Kitchen config={config} />
      ) : config.mode === "prep" ? (
        <Suspense fallback={<main className="sc sc--center">{t("app.loading")}</main>}>
          <Prep config={config} reload={() => void load()} />
        </Suspense>
      ) : config.mode === "menu" ? (
        config.config.quarterTurn === "right" || config.config.quarterTurn === "left" ? (
          // A TV that stands up but can't turn its own picture: the whole page is turned a quarter, and the menu is laid out in that shape.
          <div className={`sc-turn sc-turn--${config.config.quarterTurn} mb-turned`}>
            <Menu config={config} />
          </div>
        ) : (
          <Menu config={config} />
        )
      ) : config.mode === "display" ? (
        <Display config={config} />
      ) : config.mode === "clock" ? (
        <Suspense fallback={<main className="sc sc--center">{t("app.loading")}</main>}>
          <Clock config={config} />
        </Suspense>
      ) : config.mode === "pictures" ? (
        <Suspense fallback={<main className="sc sc--center">{t("app.loading")}</main>}>
          <Pictures config={config} />
        </Suspense>
      ) : config.mode === "board" ? (
        <Suspense fallback={<main className="sc sc--center">{t("app.loading")}</main>}>
          <Board config={config} />
        </Suspense>
      ) : config.mode === "other" ? (
        <Today config={config} />
      ) : (
        <main className="sc sc--center">
          <p className="sc-small">{t("app.nothingToShow", { name: config.name })}</p>
        </main>
      )}
      {stale ? <p className="sc-stale">{t("app.mayBeOutOfDate")}</p> : null}
    </>
  );
}
