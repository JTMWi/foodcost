import { useEffect, useState } from "react";
import { Body, FilterChips, Notice, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/notifications.json";

const t = textsOf("admin", en);

interface Answer {
  /** Whether this server can send at all (an https address). */
  available: boolean;
  enabled: boolean;
  people: number;
  devices: number;
  queued: number;
  sentLastWeek: number;
  failedLastWeek: number;
}

/** Business > Notifications (ADR 0033): the business's switch for web push and a few figures. Owners and admins. */
export function NotificationsScreen() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    api<Answer>("/kitchen/push/settings").then(setAnswer, (e) => setError(errorText(e)));
  }, []);
  async function choose(on: boolean) {
    if (!answer || on === answer.enabled) return;
    setError(null);
    setSaved(null);
    try {
      const r = await api<{ enabled: boolean }>("/kitchen/push/settings", { method: "PUT", body: { enabled: on } });
      setAnswer({ ...answer, enabled: r.enabled });
      setSaved(r.enabled ? t("notifications.savedOn") : t("notifications.savedOff"));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("notifications.backOffice")} title={t("notifications.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {saved ? <Notice toast>{saved}</Notice> : null}
        <p className="fc-line__sub">{t("notifications.intro")}</p>
        {answer && !answer.available ? <Notice>{t("notifications.notHere")}</Notice> : null}
        {answer && (answer.available || answer.enabled) ? (
          <>
            <p className="fc-line__label">{t("notifications.ask")}</p>
            <FilterChips
              label={t("notifications.ask")}
              value={answer.enabled ? "on" : "off"}
              onChange={(v) => void choose(v === "on")}
              options={[
                { value: "on", label: t("notifications.on") },
                { value: "off", label: t("notifications.off") },
              ]}
            />
            <p className="fc-line__sub">{t("notifications.privacy")}</p>
            <p className="fc-line__sub">{t("notifications.iphone")}</p>
            <h2 className="fc-h2">{t("notifications.figures")}</h2>
            <p>
              {answer.people === 0
                ? t("notifications.nobody")
                : t("notifications.people", { count: answer.people, devices: answer.devices })}
            </p>
            <p>{t("notifications.sent", { count: answer.sentLastWeek })}</p>
            {answer.failedLastWeek > 0 ? <p>{t("notifications.failed", { count: answer.failedLastWeek })}</p> : null}
            {answer.queued > 0 ? <p>{t("notifications.queued", { count: answer.queued })}</p> : null}
          </>
        ) : null}
      </Body>
    </>
  );
}
