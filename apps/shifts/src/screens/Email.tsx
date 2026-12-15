import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import { Check } from "../form.tsx";
import en from "../locales/en/email.json";

const t = textsOf("shifts", en);
interface Answer {
  hostSet: boolean;
  enabled: boolean;
  published: boolean;
  timeoff: boolean;
  optedOut: number;
  queued: number;
  sentLastWeek: number;
  failed: { id: string; to: string; subject: string; error: string | null }[];
}

/** Owners and admins: switch mail about the roster on, see what waits or failed, and send a test mail to themselves. */
export function EmailScreen({ go }: { go: (path: string) => void }) {
  const [data, setData] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api<Answer>("/kitchen/mail/settings").then(setData, (e) => setError(problemOf(e).message));
  useEffect(() => {
    void load();
  }, []);
  async function flip(field: "enabled" | "published" | "timeoff", on: boolean) {
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      await api("/kitchen/mail/settings", { method: "PUT", body: { [field]: on } });
      setSaid(t("email.saved"));
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    setError(null);
    setSaid(null);
    setBusy(true);
    try {
      await api("/kitchen/confirm-password", { method: "POST", body: { password } });
      const r = await api<{ sentTo: string }>("/kitchen/mail/test", { method: "POST", body: {} });
      setSaid(t("email.testSent", { to: r.sentTo }));
      setPassword("");
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("email.kicker")} title={t("email.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        {!data ? (
          error ? null : (
            <p>{t("email.loading")}</p>
          )
        ) : (
          <>
            {!data.hostSet ? <Notice>{t("email.noHost")}</Notice> : <p className="fc-muted">{t("email.lead")}</p>}
            <Check
              label={t("email.enabled")}
              hint={t("email.enabledHint")}
              checked={data.enabled}
              disabled={busy || (!data.hostSet && !data.enabled)}
              onChange={(on) => void flip("enabled", on)}
            />
            <Check
              label={t("email.published")}
              hint={t("email.publishedHint")}
              checked={data.published}
              disabled={busy}
              onChange={(on) => void flip("published", on)}
            />
            <Check
              label={t("email.timeoff")}
              hint={t("email.timeoffHint")}
              checked={data.timeoff}
              disabled={busy}
              onChange={(on) => void flip("timeoff", on)}
            />
            <p className="fc-muted">{t("email.optedOut", { count: data.optedOut })}</p>
            <p className="fc-muted">{t("email.waiting", { count: data.queued })}</p>
            <p className="fc-muted">{t("email.sent", { count: data.sentLastWeek })}</p>
            {data.failed.length > 0 ? (
              <>
                <h2 className="fc-h2">{t("email.failedTitle")}</h2>
                {data.failed.map((f) => (
                  <div key={f.id} className="sh-template">
                    <p>{t("email.failedLine", { to: f.to, subject: f.subject })}</p>
                    {f.error ? <p className="fc-muted">{t("email.failedWhy", { error: f.error })}</p> : null}
                  </div>
                ))}
              </>
            ) : null}
            {data.hostSet ? (
              <>
                <h2 className="fc-h2">{t("email.testTitle")}</h2>
                <p className="fc-muted">{t("email.testLead")}</p>
                <TextField label={t("email.password")} type="password" value={password} onChange={setPassword} />
                <Button variant="secondary" disabled={busy || !password} onClick={() => void test()}>
                  {t("email.sendTest")}
                </Button>
              </>
            ) : null}
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("email.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
