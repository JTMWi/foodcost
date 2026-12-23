import { useState } from "react";
import { Actions, Button, Line, Notice, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/mailOauth.json";

const t = textsOf("admin", en);

/** The connection to a Microsoft or Google account for sending mail, as the server tells it: never a token or a secret. */
export interface MailOauthShown {
  /** Whose account is connected (or typed last). */
  provider?: "microsoft" | "google" | null;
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

export type Account = "microsoft" | "google";

/** "Connect Microsoft" or "Connect Google": the owner types the app's ID, this tab goes to the sign-in page, and the server keeps the sign-in. */
export function MailAccount({ shown, provider, onChange }: { shown: MailOauthShown; provider: Account; onChange: () => void }) {
  const google = provider === "google";
  // What is typed and kept belongs to the account that was connected; the other kind starts empty.
  const mine = (shown.provider ?? "microsoft") === provider;
  const [clientId, setClientId] = useState(mine ? (shown.clientId ?? "") : "");
  const [account, setAccount] = useState(mine ? (shown.account ?? "") : "");
  const [authority, setAuthority] = useState<string>(shown.authority ?? "consumers");
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [gone, setGone] = useState(false);

  async function connect() {
    if (!clientId.trim() || !account.trim()) return setProblem(t("mailOauth.needFields"));
    setBusy(true);
    setProblem(null);
    setGone(false);
    try {
      const got = await api<{ url: string }>("/kitchen/server-settings/mail-oauth/start", {
        method: "POST",
        body: { provider, clientId: clientId.trim(), account: account.trim(), authority, ...(secret ? { clientSecret: secret } : {}) },
      });
      // This tab goes to the sign-in page (after any password question, so no empty window is left behind) and comes back
      // through the server's own page.
      setSecret("");
      window.location.assign(got.url);
    } catch (e) {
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
      onChange();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const connected = shown.account != null && mine;
  const w = google
    ? {
        title: t("mailOauth.titleGoogle"),
        lead: t("mailOauth.leadGoogle"),
        steps: t("mailOauth.stepsGoogle"),
        redirect: t("mailOauth.redirectLineGoogle"),
        clientHint: t("mailOauth.clientIdHintGoogle"),
        account: t("mailOauth.accountGoogle"),
        accountHint: t("mailOauth.accountHintGoogle"),
        secret: t("mailOauth.secretGoogle"),
        secretHint: t("mailOauth.secretHintGoogle"),
        connect: t("mailOauth.connectGoogle"),
        reconnect: t("mailOauth.reconnectGoogle"),
      }
    : {
        title: t("mailOauth.title"),
        lead: t("mailOauth.lead"),
        steps: t("mailOauth.steps"),
        redirect: t("mailOauth.redirectLine"),
        clientHint: t("mailOauth.clientIdHint"),
        account: t("mailOauth.account"),
        accountHint: t("mailOauth.accountHint"),
        secret: t("mailOauth.secret"),
        secretHint: t("mailOauth.secretHint"),
        connect: t("mailOauth.connect"),
        reconnect: t("mailOauth.reconnect"),
      };
  return (
    <>
      <h2 className="fc-h2">{w.title}</h2>
      <p className="fc-line__sub">{w.lead}</p>
      <p className="fc-line__sub">{w.steps}</p>
      {shown.inEnv ? <p className="fc-line__sub">{t("mailOauth.inEnv")}</p> : null}
      <Line label={w.redirect} sub={shown.redirectUri} value="" />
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
      {shown.inEnv ? null : (
        <>
          <TextField
            label={google ? t("mailOauth.clientIdGoogle") : t("mailOauth.clientId")}
            hint={w.clientHint}
            value={clientId}
            onChange={setClientId}
          />
          <TextField label={w.account} hint={w.accountHint} value={account} onChange={setAccount} />
          {google ? null : (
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
          )}
          <TextField
            label={w.secret}
            hint={shown.secretSet && mine ? t("mailOauth.secretSetHint") : w.secretHint}
            type="password"
            value={secret}
            onChange={setSecret}
          />
          <Actions>
            <Button variant="secondary" disabled={busy || Boolean(shown.redirectProblem)} onClick={() => void connect()}>
              {connected ? w.reconnect : w.connect}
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
