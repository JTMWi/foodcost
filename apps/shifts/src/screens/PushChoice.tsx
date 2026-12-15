import { useEffect, useState } from "react";
import { Actions, Button, textsOf } from "@foodcost/ui";
import { deviceNames, pushEndpoint, pushSupport, switchPushOff, switchPushOn, type PushSupport } from "@foodcost/ui/push";
import { api, ApiError } from "../api.ts";
import { TwoTap } from "../form.tsx";
import { NotifyKinds } from "./NotifyKinds.tsx";
import en from "../locales/en/push.json";

const t = textsOf("shifts", en);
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

/**
 * On My shifts: notifications on this phone (ADR 0033). Nothing shows while the server can't send them or the
 * business has them off. The browser's own question only comes after a tap on the button here.
 */
export function PushChoice() {
  const [mine, setMine] = useState<Mine | null>(null);
  const [support] = useState<PushSupport>(() => pushSupport());
  // The row of this browser, when it is switched on here and the server knows it.
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    api<Mine>("/kitchen/push").then(setMine, () => setMine(null));
    // Is this browser one of the phones on the list? It names its own address; the server never sends one back.
    void pushEndpoint().then(async (endpoint) => {
      if (!endpoint) return;
      const { id } = await api<{ id: string | null }>("/kitchen/push/here", { method: "POST", body: { endpoint } }).catch(() => ({
        id: null,
      }));
      setHere(id);
    });
  }, []);
  if (!mine?.available || !mine.businessOn || !mine.publicKey) return null;
  const publicKey = mine.publicKey;

  const names = deviceNames();
  const label =
    names.browser && names.system ? t("push.device", { browser: names.browser, system: names.system }) : t("push.deviceUnknown");
  const reload = async () => setMine(await api<Mine>("/kitchen/push"));

  async function on() {
    setBusy(true);
    setSaid(null);
    try {
      const sub = await switchPushOn(publicKey);
      if (sub === "blocked") return setSaid(t("push.blocked"));
      if (sub === "failed") return setSaid(t("push.failed"));
      const { device } = await api<{ device: Device }>("/kitchen/push/devices", { method: "POST", body: { ...sub, app: "shifts", label } });
      setHere(device.id);
      await reload();
    } catch (e) {
      // The server said no: the browser's subscription is ended again, so the two never disagree.
      await switchPushOff();
      setSaid(e instanceof ApiError ? e.message : t("push.failed"));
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
      setSaid(t("push.off"));
      await reload();
    } catch (e) {
      setSaid(e instanceof ApiError ? e.message : t("push.failed"));
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setBusy(true);
    setSaid(null);
    try {
      const done = await api<{ sent: number; problems: string[] }>("/kitchen/push/test", { method: "POST" });
      setSaid(done.sent > 0 ? t("push.testSent") : t("push.testNone", { reason: done.problems[0] ?? "" }));
      await reload();
    } catch (e) {
      setSaid(e instanceof ApiError ? e.message : t("push.failed"));
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    try {
      await api(`/kitchen/push/devices/${id}`, { method: "DELETE" });
      await reload();
    } catch (e) {
      setSaid(e instanceof ApiError ? e.message : t("push.failed"));
    }
  }

  const others = mine.devices.filter((d) => d.id !== here);
  return (
    <>
      <h2 className="fc-h2">{t("push.title")}</h2>
      {support === "install" ? (
        <p className="fc-muted">{t("push.install")}</p>
      ) : support === "none" ? (
        <p className="fc-muted">{t("push.none")}</p>
      ) : support === "blocked" ? (
        <p className="fc-muted">{t("push.blocked")}</p>
      ) : here ? (
        <>
          <p>{t("push.isOn")}</p>
          <Actions>
            <Button variant="secondary" disabled={busy} onClick={() => void test()}>
              {t("push.test")}
            </Button>
            <Button variant="secondary" disabled={busy} onClick={() => void off()}>
              {t("push.switchOff")}
            </Button>
          </Actions>
        </>
      ) : (
        <>
          <p className="fc-muted">{t("push.about")}</p>
          <Button variant="secondary" disabled={busy} onClick={() => void on()}>
            {t("push.switchOn")}
          </Button>
        </>
      )}
      {said ? (
        <p className="fc-muted" role="status">
          {said}
        </p>
      ) : null}
      {/* The kinds are the person's, for all their phones: shown once any phone is on. */}
      {mine.devices.length ? <NotifyKinds channel="push" /> : null}
      {others.length ? (
        <>
          <p className="fc-muted">{t("push.others")}</p>
          {others.map((d) => (
            <div key={d.id} className="fc-row">
              <span>{d.label}</span>
              <TwoTap again={t("push.removeAgain")} onConfirm={() => void remove(d.id)}>
                {t("push.remove")}
              </TwoTap>
            </div>
          ))}
        </>
      ) : null}
    </>
  );
}
