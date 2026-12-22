import { useEffect, useRef, useState } from "react";
import { Actions, Button, Line, Notice, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/mailOauth.json";

const t = textsOf("admin", en);

/** The connection to a Microsoft account for sending mail, as the server tells it: never a token or a secret. */
export interface MailOauthShown {
  redirectUri: string;
  redirectProblem: string | null;
  account: string | null;
  clientId: string | null;
  authority: "consumers" | "common" | "organizations" | null;
  secretSet: boolean;
  runningAs: string | null;
  inEnv: boolean;
  waiting: boolean;
  result: { at: number; ok: boolean; reason: string | null; account: string | null } | null;
}

/** "Connect Microsoft": the owner types the app's ID, a window opens at Microsoft, and the server keeps the sign-in. */
export function MailMicrosoft({ shown, onChange }: { shown: MailOauthShown; onChange: () => void }) {
  const [clientId, setClientId] = useState(shown.clientId ?? "");
  const [account, setAccount] = useState(shown.account ?? "");
  const [authority, setAuthority] = useState<string>(shown.authority ?? "consumers");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const [gone, setGone] = useState(false);
  const refresh = useRef(onChange);
  refresh.current = onChange;

  // While the window is open, ask the server now and then whether the sign-in came back.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => refresh.current(), 2000);
    return () => clearInterval(timer);
  }, [waiting]);
  useEffect(() => {
    if (waiting && !shown.waiting) setWaiting(false);
  }, [shown.waiting, waiting]);

  async function connect() {
    if (!clientId.trim() || !account.trim()) return setProblem(t("mailOauth.needFields"));
    setBusy(true);
    setProblem(null);
    setLink(null);
    setGone(false);
    // The window is opened by the tap itself, so the browser does not take it for a pop-up; the address follows.
    const win = window.open("", "_blank");
    try {
      const got = await api<{ url: string }>("/kitchen/server-settings/mail-oauth/start", {
        method: "POST",
        body: { clientId: clientId.trim(), account: account.trim(), authority, ...(secret ? { clientSecret: secret } : {}) },
      });
      if (win) win.location.href = got.url;
      else setLink(got.url);
      setSecret("");
      setWaiting(true);
      onChange();
    } catch (e) {
      win?.close();
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  async function disconnect() {
    setBusy(true);
    setProblem(null);
    try {
      await api("/kitchen/server-settings/mail-oauth", { method: "DELETE" });
      setGone(true);
      setWaiting(false);
      onChange();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const connected = shown.account != null;
  return (
    <>
      <h2 className="fc-h2">{t("mailOauth.title")}</h2>
      <p className="fc-line__sub">{t("mailOauth.lead")}</p>
      {shown.inEnv ? <p className="fc-line__sub">{t("mailOauth.inEnv")}</p> : null}
      <Line label={t("mailOauth.redirectLine")} sub={shown.redirectUri} value="" />
      {shown.redirectProblem ? <Notice tone="error">{t("mailOauth.redirectProblem", { problem: shown.redirectProblem })}</Notice> : null}
      {connected ? (
        <Line
          label={t("mailOauth.connectedAs", { account: shown.account })}
          sub={shown.runningAs ? t("mailOauth.runningAs", { account: shown.runningAs }) : t("mailOauth.connectedSub")}
          value={t("mailOauth.on")}
          status="good"
        />
      ) : null}
      {shown.result && !shown.result.ok ? <Notice tone="error">{t("mailOauth.failed", { reason: shown.result.reason })}</Notice> : null}
      {gone ? <Notice tone="info">{t("mailOauth.disconnected")}</Notice> : null}
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      {waiting ? <Notice tone="info">{t("mailOauth.waiting")}</Notice> : null}
      {link ? (
        <p className="fc-line__sub">
          {t("mailOauth.popupBlocked")} <a href={link}>{t("mailOauth.openSignIn")}</a>
        </p>
      ) : null}
      {shown.inEnv ? null : (
        <>
          <TextField label={t("mailOauth.clientId")} hint={t("mailOauth.clientIdHint")} value={clientId} onChange={setClientId} />
          <TextField label={t("mailOauth.account")} hint={t("mailOauth.accountHint")} value={account} onChange={setAccount} />
          <SelectField
            label={t("mailOauth.authority")}
            value={authority}
            onChange={setAuthority}
            options={[
              { value: "consumers", label: t("mailOauth.authorityConsumers") },
              { value: "organizations", label: t("mailOauth.authorityOrganizations") },
              { value: "common", label: t("mailOauth.authorityCommon") },
            ]}
          />
          <TextField
            label={t("mailOauth.secret")}
            hint={shown.secretSet ? t("mailOauth.secretSetHint") : t("mailOauth.secretHint")}
            type="password"
            value={secret}
            onChange={setSecret}
          />
          <Actions>
            <Button variant="secondary" disabled={busy || Boolean(shown.redirectProblem)} onClick={() => void connect()}>
              {connected ? t("mailOauth.reconnect") : t("mailOauth.connect")}
            </Button>
            {connected ? (
              <Button variant="secondary" disabled={busy} onClick={() => void disconnect()}>
                {t("mailOauth.disconnect")}
              </Button>
            ) : null}
          </Actions>
        </>
      )}
    </>
  );
}
