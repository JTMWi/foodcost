import { useEffect, useState } from "react";
import { Actions, Body, Button, ButtonLink, ScreenHeader, textsOf } from "@foodcost/ui";
import { deviceNames, pushEndpoint, pushSupport, switchPushOff, switchPushOn, type PushSupport } from "@foodcost/ui/push";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/notifications.json";

const t = textsOf("web", en);
type Kind = "backup" | "orderdue" | "allergen" | "quote";
const KINDS: Kind[] = ["backup", "orderdue", "allergen", "quote"];
interface Device {
  id: string;
  label: string;
}
interface Mine {
  available: boolean;
  businessOn: boolean;
  publicKey: string | null;
  devices: Device[];
}
interface Choices {
  choices: { push: Partial<Record<string, boolean>> };
  offered: { push: string[] };
}

/**
 * Notifications on this phone for the food costing side (ADR 0033, phase 4): switch them on or off here, a test,
 * and a tick box for each kind this person may get. The browser's own question only comes after a tap.
 */
export function Notifications() {
  const [mine, setMine] = useState<Mine | null | undefined>(undefined);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [support] = useState<PushSupport>(() => pushSupport());
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    api<Mine>("/kitchen/push").then(setMine, () => setMine(null));
    api<Choices>("/kitchen/push/choices").then(setChoices, () => setChoices(null));
    void pushEndpoint().then(async (endpoint) => {
      if (!endpoint) return;
      const { id } = await api<{ id: string | null }>("/kitchen/push/here", { method: "POST", body: { endpoint } }).catch(() => ({
        id: null,
      }));
      setHere(id);
    });
  }, []);

  const back = (
    <ButtonLink href="#account" variant="secondary">
      {t("notifications.backToYou")}
    </ButtonLink>
  );
  const header = <ScreenHeader kicker={t("notifications.account")} title={t("notifications.title")} />;
  if (mine === undefined)
    return (
      <Body>
        {back}
        {header}
      </Body>
    );
  if (!mine?.available || !mine.businessOn || !mine.publicKey) {
    return (
      <Body>
        {back}
        {header}
        <p className="fc-muted">{t("notifications.unavailable")}</p>
      </Body>
    );
  }
  const publicKey = mine.publicKey;
  const names = deviceNames();
  const label =
    names.browser && names.system
      ? t("notifications.device", { browser: names.browser, system: names.system })
      : t("notifications.deviceUnknown");
  const reload = async () => setMine(await api<Mine>("/kitchen/push"));
  const fail = (e: unknown) => setSaid(e instanceof ApiError ? e.message : t("notifications.failed"));

  async function on() {
    setBusy(true);
    setSaid(null);
    try {
      const sub = await switchPushOn(publicKey);
      if (sub === "blocked") return setSaid(t("notifications.blocked"));
      if (sub === "failed") return setSaid(t("notifications.failed"));
      const { device } = await api<{ device: Device }>("/kitchen/push/devices", { method: "POST", body: { ...sub, app: "web", label } });
      setHere(device.id);
      await reload();
      setChoices(await api<Choices>("/kitchen/push/choices"));
    } catch (e) {
      // The server said no: the browser's subscription is ended again, so the two never disagree.
      await switchPushOff();
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function off() {
    setBusy(true);
    setSaid(null);
    try {
      const endpoint = await switchPushOff();
      if (endpoint) await api("/kitchen/push/forget", { method: "POST", body: { endpoint } });
      else if (here) await api(`/kitchen/push/devices/${here}`, { method: "DELETE" });
      setHere(null);
      setSaid(t("notifications.off"));
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setBusy(true);
    setSaid(null);
    try {
      const done = await api<{ sent: number; problems: string[] }>("/kitchen/push/test", { method: "POST" });
      setSaid(done.sent > 0 ? t("notifications.testSent") : t("notifications.testNone", { reason: done.problems[0] ?? "" }));
      await reload();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    try {
      await api(`/kitchen/push/devices/${id}`, { method: "DELETE" });
      await reload();
    } catch (e) {
      fail(e);
    }
  }
  async function choose(kind: Kind, wanted: boolean) {
    setSaid(null);
    try {
      setChoices(await api<Choices>("/kitchen/push/choices", { method: "PUT", body: { push: { [kind]: wanted } } }));
      setSaid(t("notifications.saved"));
    } catch {
      setSaid(t("notifications.notSaved"));
    }
  }

  const others = mine.devices.filter((d) => d.id !== here);
  const labels: Record<Kind, string> = {
    backup: t("notifications.backup"),
    orderdue: t("notifications.orderdue"),
    allergen: t("notifications.allergen"),
    quote: t("notifications.quote"),
  };
  const offered = KINDS.filter((k) => choices?.offered.push.includes(k));
  return (
    <Body>
      {back}
      {header}
      <h2 className="fc-h2">{t("notifications.phone")}</h2>
      {support === "install" ? (
        <p className="fc-muted">{t("notifications.install")}</p>
      ) : support === "plain" ? (
        <p className="fc-muted">{t("notifications.plain")}</p>
      ) : support === "none" ? (
        <p className="fc-muted">{t("notifications.none")}</p>
      ) : support === "blocked" ? (
        <p className="fc-muted">{t("notifications.blocked")}</p>
      ) : here ? (
        <>
          <p>{t("notifications.isOn")}</p>
          <Actions>
            <Button variant="secondary" disabled={busy} onClick={() => void test()}>
              {t("notifications.test")}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void off()}>
              {t("notifications.switchOff")}
            </Button>
          </Actions>
        </>
      ) : (
        <>
          <p className="fc-muted">{t("notifications.about")}</p>
          <Button variant="secondary" disabled={busy} onClick={() => void on()}>
            {t("notifications.switchOn")}
          </Button>
        </>
      )}
      {said ? (
        <p className="fc-muted" role="status">
          {said}
        </p>
      ) : null}
      {mine.devices.length && offered.length ? (
        <fieldset>
          <legend>{t("notifications.about2")}</legend>
          <ul className="fc-checklist">
            {offered.map((kind) => (
              <li key={kind}>
                <label>
                  <input
                    type="checkbox"
                    checked={choices?.choices.push[kind] !== false}
                    onChange={(e) => void choose(kind, e.target.checked)}
                  />
                  <span>{labels[kind]}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ) : null}
      {others.length ? (
        <>
          <p className="fc-muted">{t("notifications.others")}</p>
          {others.map((d) => (
            <div key={d.id} className="fc-row">
              <span>{d.label}</span>
              <Button variant="secondary" onClick={() => void remove(d.id)}>
                {t("notifications.remove")}
              </Button>
            </div>
          ))}
        </>
      ) : null}
    </Body>
  );
}
