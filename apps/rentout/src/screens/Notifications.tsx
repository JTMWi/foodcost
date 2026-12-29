import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, textsOf } from "@foodcost/ui";
import { deviceNames, pushEndpoint, pushSupport, switchPushOff, switchPushOn, type PushSupport } from "@foodcost/ui/push";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/notifications.json";

const t = textsOf("rentout", en);
interface Mine {
  available: boolean;
  businessOn: boolean;
  publicKey: string | null;
  devices: { id: string; label: string }[];
}
interface Choices {
  choices: { push: Partial<Record<string, boolean>> };
  offered: { push: string[] };
}

/**
 * Notifications on this phone (ADR 0033, ADR 0044): switch them on or off, a test, and one tick box for the morning
 * message about returns. The browser's own question only comes after a tap.
 */
export function Notifications() {
  const [mine, setMine] = useState<Mine | null | undefined>(undefined);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [support] = useState<PushSupport>(() => pushSupport());
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    api<Mine>("/push").then(setMine, () => setMine(null));
    api<Choices>("/push/choices").then(setChoices, () => setChoices(null));
    void pushEndpoint().then(async (endpoint) => {
      if (!endpoint) return;
      const { id } = await api<{ id: string | null }>("/push/here", { method: "POST", body: { endpoint } }).catch(() => ({ id: null }));
      setHere(id);
    });
  }, []);

  const header = <ScreenHeader title={t("notifications.title")} action={<a href="#home">{t("notifications.back")}</a>} />;
  if (mine === undefined) return <Body>{header}</Body>;
  if (!mine?.available || !mine.businessOn || !mine.publicKey)
    return (
      <Body>
        {header}
        <p className="fc-muted">{t("notifications.unavailable")}</p>
      </Body>
    );
  const publicKey = mine.publicKey;
  const names = deviceNames();
  const label =
    names.browser && names.system
      ? t("notifications.device", { browser: names.browser, system: names.system })
      : t("notifications.deviceUnknown");
  const fail = (e: unknown) => setSaid(e instanceof ApiError ? e.message : t("notifications.failed"));

  async function on() {
    setBusy(true);
    setSaid(null);
    try {
      const sub = await switchPushOn(publicKey);
      if (sub === "blocked") return setSaid(t("notifications.blocked"));
      if (sub === "failed") return setSaid(t("notifications.failed"));
      const { device } = await api<{ device: { id: string } }>("/push/devices", {
        method: "POST",
        body: { ...sub, app: "rentout", label },
      });
      setHere(device.id);
      setMine(await api<Mine>("/push"));
      setChoices(await api<Choices>("/push/choices"));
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
      if (endpoint) await api("/push/forget", { method: "POST", body: { endpoint } });
      else if (here) await api(`/push/devices/${here}`, { method: "DELETE" });
      setHere(null);
      setSaid(t("notifications.off"));
      setMine(await api<Mine>("/push"));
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
      const done = await api<{ sent: number; problems: string[] }>("/push/test", { method: "POST" });
      setSaid(done.sent > 0 ? t("notifications.testSent") : t("notifications.testNone", { reason: done.problems[0] ?? "" }));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  }
  async function choose(wanted: boolean) {
    setSaid(null);
    try {
      setChoices(await api<Choices>("/push/choices", { method: "PUT", body: { push: { rentdue: wanted } } }));
      setSaid(t("notifications.saved"));
    } catch {
      setSaid(t("notifications.notSaved"));
    }
  }

  return (
    <Body>
      {header}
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
          <Button variant="primary" disabled={busy} onClick={() => void on()}>
            {t("notifications.switchOn")}
          </Button>
        </>
      )}
      {said ? <Notice tone="info">{said}</Notice> : null}
      {here && choices?.offered.push.includes("rentdue") ? (
        <label>
          <input type="checkbox" checked={choices.choices.push.rentdue !== false} onChange={(e) => void choose(e.target.checked)} />{" "}
          <span>{t("notifications.returnsDue")}</span>
        </label>
      ) : null}
    </Body>
  );
}
