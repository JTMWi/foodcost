import { Fragment, useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, productName, ScreenHeader, SelectField, TextField, textsOf, dateLocale } from "@foodcost/ui";
import { api, ApiError, confirmPassword } from "../api.ts";
import en from "../locales/en/serverSettings.json";
import { MailAccount, type MailOauthShown } from "./MailAccount.tsx";

const t = textsOf("admin", en);

export interface ServerSetting {
  name: string;
  value: string | null;
  set: boolean;
  source: "env" | "file" | "default";
  secret: boolean;
  changeable: boolean;
  /** What the server's own .env says for a setting that can be changed here; with source "file" that value is not used. */
  envValue?: string | null;
  /** A secret this screen may set: typed, never shown again. Only the mail password. */
  writable?: boolean;
}
/** A mail host as the server tells it: never the password, only whether there is one. */
export interface MailShown {
  host: string;
  port: number;
  security: "auto" | "starttls" | "tls" | "none";
  user: string | null;
  from: string;
  passwordSet: boolean;
}
export interface MailStatus {
  /** What the running server sends through; null when it sends nothing. */
  now: MailShown | null;
  /** What the saved settings give at the next start. */
  saved: MailShown | null;
  /** Why the next start would stop on the saved mail settings. */
  problem: string | null;
  lastCheck:
    | (Pick<MailShown, "host" | "port" | "security"> & {
        at: number;
        ok: boolean;
        reason: string | null;
        detail: string | null;
        sentTo: string | null;
      })
    | null;
  lastMail: { at: number; ok: boolean; reason: string | null } | null;
}
/** The stored Open Food Facts extract, as the server tells it. */
export interface OffExtractStatus {
  on: boolean;
  running: boolean;
  builtAt: number | null;
  count: number | null;
  failedAt: number | null;
  error: string | null;
}
export interface ServerSettingsAnswer {
  file: string;
  settings: ServerSetting[];
  restartNeeded: boolean;
  mail?: MailStatus;
  mailOauth?: MailOauthShown;
  offExtract?: OffExtractStatus;
}

/** What a setting does, where its name alone leaves that open. */
const hints = (): Record<string, string> => ({
  SESSION_IDLE_HOURS: t("serverSettings.idleHoursHint"),
  SESSION_MAX_DAYS: t("serverSettings.maxDaysHint"),
  TRUSTED_PROXIES: t("serverSettings.proxiesHint"),
  TEMPLATES_LICENCE_PUBLIC_KEY: t("serverSettings.licenceKeyHint"),
  SMTP_HOST: t("serverSettings.mailHostHint"),
  SMTP_PORT: t("serverSettings.mailPortHint"),
  SMTP_USER: t("serverSettings.mailUserHint"),
  SMTP_FROM: t("serverSettings.mailFromHint"),
});
const MAIL_PASSWORD = "SMTP_PASSWORD";
/**
 * One port line: the one on the machine (FOODCOST_PORT, which the compose file passes in) when the server knows it,
 * else the one inside the container.
 */
const portHidden = (s: ServerSetting, all: ServerSetting[]) => {
  const known = all.some((o) => o.name === "FOODCOST_PORT" && o.set);
  return s.name === (known ? "PORT" : "FOODCOST_PORT");
};
const isMail = (s: ServerSetting) => s.name.startsWith("SMTP_");
/** The older true/false setting has no field: the security choice says the same and wins. */
const OLDER = "SMTP_SECURE";
/** What a field starts with: its value, and for the security choice what the older setting says while nothing is chosen. */
const startOf = (s: ServerSetting, all: ServerSetting[]) =>
  s.name === "SMTP_SECURITY" && !s.value && all.find((o) => o.name === OLDER)?.value === "true" ? "tls" : (s.value ?? "");
const when = (ms: number) =>
  new Date(ms).toLocaleString(dateLocale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const securityWords = (security: MailShown["security"]) =>
  security === "starttls"
    ? t("serverSettings.securityStarttls")
    : security === "tls"
      ? t("serverSettings.securityTls")
      : security === "none"
        ? t("serverSettings.securityNone")
        : t("serverSettings.securityAuto");
const hostWords = (m: Pick<MailShown, "host" | "port" | "security">) =>
  t("serverSettings.mailHostLine", { host: m.host, port: m.port, security: securityWords(m.security) });
/** What each setting is, in people's words. A list made when the screen is drawn. */
const labels = (): Record<string, string> => ({
  BASE_URL: t("serverSettings.addressPeopleOpen"),
  PRODUCT_NAME: t("serverSettings.nameOnTheScreens"),
  START_APP: t("serverSettings.appTheFrontPageOpens"),
  BACKUP_TIME: t("serverSettings.timeOfTheNightlyBackup"),
  SESSION_IDLE_HOURS: t("serverSettings.hoursUntilSomeoneIdleIsSigned"),
  SESSION_MAX_DAYS: t("serverSettings.daysUntilEveryoneSignsInAgain"),
  BREACHED_PASSWORD_CHECK: t("serverSettings.refusePasswordsFoundInKnownBreaches"),
  OFF_EXTRACT: t("serverSettings.offExtract"),
  TRUSTED_PROXIES: t("serverSettings.reverseProxiesInFront"),
  TEMPLATES_LICENCE_PUBLIC_KEY: t("serverSettings.licenceKey"),
  PORT: t("serverSettings.portInsideTheContainer"),
  FOODCOST_PORT: t("serverSettings.portOnTheServer"),
  SQLITE_PATH: t("serverSettings.sqliteFile"),
  BACKUP_DIR: t("serverSettings.backupFolder"),
  TZ: t("serverSettings.serverTimeZone"),
  SMTP_HOST: t("serverSettings.mailHost"),
  SMTP_PORT: t("serverSettings.mailPort"),
  SMTP_SECURITY: t("serverSettings.mailSecurity"),
  SMTP_SELF_SIGNED: t("serverSettings.mailSelfSigned"),
  SMTP_USER: t("serverSettings.mailUser"),
  SMTP_FROM: t("serverSettings.mailFrom"),
  SMTP_PASSWORD: t("serverSettings.mailPassword"),
  BETTER_AUTH_SECRET: t("serverSettings.signInSecret"),
  FOODCOST_SEAL_KEY: t("serverSettings.sealKey"),
  DATABASE_URL: t("serverSettings.postgresqlAddress"),
  POSTGRES_APP_PASSWORD: t("serverSettings.postgresqlPassword"),
  POSTGRES_ADMIN_PASSWORD: t("serverSettings.postgresqlAdminPassword"),
});
const sourceText = (s: ServerSetting) =>
  s.source === "env"
    ? t("serverSettings.setInEnv")
    : s.source === "file"
      ? t("serverSettings.inTheSettingsFile")
      : t("serverSettings.notSetTheDefault");

/** The server's own settings: what is set and where, changes to what the settings file holds, and a copy of that file. */
export function ServerSettingsScreen() {
  const [answer, setAnswer] = useState<ServerSettingsAnswer | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The test made just now, said aloud; the lines under it keep the last one. */
  /** A new mail password as typed; never filled from the server, which does not send it. */
  const [mailPassword, setMailPassword] = useState("");
  const [tested, setTested] = useState<MailStatus["lastCheck"]>(null);
  /** Which way of sending mail is being set up; until chosen, the one in use (a connected Microsoft account, else a mail host). */
  const [chosenKind, setChosenKind] = useState<"smtp" | "microsoft" | "google" | null>(null);

  const take = (got: ServerSettingsAnswer) => {
    setAnswer(got);
    setDraft(Object.fromEntries(got.settings.filter((s) => s.changeable).map((s) => [s.name, startOf(s, got.settings)])));
  };
  useEffect(() => {
    api<ServerSettingsAnswer>("/kitchen/server-settings").then(take, (e: Error) => setProblem({ message: e.message, field: null }));
  }, []);

  /** The fields that differ from what is saved, as they are sent. */
  const changedValues = (from: ServerSettingsAnswer, only: (s: ServerSetting) => boolean = () => true) =>
    Object.fromEntries(
      from.settings
        .filter((s) => s.changeable && s.name !== OLDER && only(s) && (s.value ?? "") !== (draft[s.name] ?? "").trim())
        .map((s) => [s.name, draft[s.name]!.trim()]),
    );

  async function save(removePassword = false) {
    if (!answer) return;
    setBusy(true);
    setProblem(null);
    setSaved(false);
    setTested(null);
    try {
      // Only what was changed is sent.
      const values = changedValues(answer);
      const password = removePassword ? { mailPassword: "" } : mailPassword ? { mailPassword } : {};
      take(await api<ServerSettingsAnswer>("/kitchen/server-settings", { method: "PUT", body: { values, ...password } }));
      setMailPassword("");
      setSaved(true);
    } catch (e) {
      setProblem(
        e instanceof ApiError
          ? { message: e.message, field: e.field }
          : { message: t("serverSettings.somethingWentWrongTryAgain"), field: null },
      );
    } finally {
      setBusy(false);
    }
  }
  /** Tries the mail settings, typed ones included; with `send` a test mail to the person asking follows. The password is asked first. */
  async function testMail(send: boolean) {
    setBusy(true);
    setProblem(null);
    setSaved(false);
    setTested(null);
    try {
      // What is typed and not saved yet is tried too: the test saves nothing.
      const values = changedValues(answer!, isMail);
      const typed = {
        ...(Object.keys(values).length > 0 ? { values } : {}),
        ...(mailPassword ? { mailPassword } : {}),
      };
      const got = await api<ServerSettingsAnswer>("/kitchen/server-settings/mail-test", { method: "POST", body: { send, ...typed } });
      setAnswer(got);
      setTested(got.mail?.lastCheck ?? null);
    } catch (e) {
      setProblem(
        e instanceof ApiError
          ? { message: e.message, field: e.field }
          : { message: t("serverSettings.somethingWentWrongTryAgain"), field: null },
      );
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    // The file holds the secrets: the password first, then the browser fetches it as a download.
    if (await confirmPassword()) window.location.assign("/api/kitchen/server-settings/file");
  }

  const names = labels();
  const set = (name: string) => (v: string) => setDraft((d) => ({ ...d, [name]: v }));
  const at = (name: string) => (problem?.field === name ? problem.message : null);
  /** Under a field whose setting the server's own .env sets too: which of the two is used, and the way back. */
  const fromEnv = (s: ServerSetting) => {
    if (s.envValue == null) return null;
    const label = names[s.name] ?? s.name;
    if (s.source !== "file") return <p className="fc-line__sub">{t("serverSettings.envSetsThis", { name: s.name })}</p>;
    return (
      <>
        <p className="fc-line__sub">{t("serverSettings.usedInsteadOfEnv", { name: s.name, value: s.envValue })}</p>
        {(draft[s.name] ?? "").trim() === s.envValue ? null : (
          <Actions>
            <Button variant="secondary" onClick={() => set(s.name)(s.envValue!)}>
              {t("serverSettings.backToEnv", { label })}
            </Button>
          </Actions>
        )}
      </>
    );
  };
  const field = (s: ServerSetting) => {
    const label = names[s.name] ?? s.name;
    const value = draft[s.name] ?? "";
    if (s.name === "START_APP")
      return (
        <SelectField
          key={s.name}
          label={label}
          value={value}
          onChange={set(s.name)}
          options={[
            { value: "", label: t("serverSettings.foodCostingTheDefault") },
            { value: "kitchen", label: t("serverSettings.foodCosting") },
            { value: "shifts", label: t("serverSettings.shiftPlanning") },
          ]}
          error={at(s.name)}
        />
      );
    if (s.name === "SMTP_SECURITY")
      return (
        <SelectField
          key={s.name}
          label={label}
          value={value}
          onChange={set(s.name)}
          options={[
            { value: "", label: t("serverSettings.securityAutoChoice") },
            { value: "starttls", label: t("serverSettings.securityStarttlsChoice") },
            { value: "tls", label: t("serverSettings.securityTlsChoice") },
            { value: "none", label: t("serverSettings.securityNoneChoice") },
          ]}
          hint={
            value === "none"
              ? t("serverSettings.securityNoneHint")
              : value === "tls"
                ? t("serverSettings.securityTlsHint")
                : value === "starttls"
                  ? t("serverSettings.securityStarttlsHint")
                  : t("serverSettings.securityAutoHint")
          }
          error={at(s.name)}
        />
      );
    if (s.name === "SMTP_SELF_SIGNED")
      return (
        <SelectField
          key={s.name}
          label={label}
          value={value}
          onChange={set(s.name)}
          options={[
            { value: "", label: t("serverSettings.selfSignedNo") },
            { value: "true", label: t("serverSettings.selfSignedYes") },
          ]}
          hint={value === "true" ? t("serverSettings.selfSignedOnHint") : t("serverSettings.selfSignedHint")}
          error={at(s.name)}
        />
      );
    if (s.name === "OFF_EXTRACT")
      return (
        <SelectField
          key={s.name}
          label={label}
          value={value}
          onChange={set(s.name)}
          options={[
            { value: "", label: t("serverSettings.offExtractOffChoice") },
            { value: "on", label: t("serverSettings.offExtractOnChoice") },
          ]}
          hint={t("serverSettings.offExtractHint")}
          error={at(s.name)}
        />
      );
    if (s.name === "BREACHED_PASSWORD_CHECK")
      return (
        <SelectField
          key={s.name}
          label={label}
          value={value}
          onChange={set(s.name)}
          options={[
            { value: "", label: t("serverSettings.noTheDefault") },
            { value: "true", label: t("serverSettings.yes") },
            { value: "false", label: t("serverSettings.no") },
          ]}
          error={at(s.name)}
        />
      );
    return (
      <TextField
        key={s.name}
        label={label}
        value={value}
        onChange={set(s.name)}
        hint={hints()[s.name] ?? t("serverSettings.emptyIsTheDefault")}
        error={at(s.name)}
      />
    );
  };

  const fields = (answer?.settings ?? []).filter((s) => s.changeable && s.name !== OLDER);
  const mailFields = fields.filter(isMail);
  const row = (s: ServerSetting) => (
    <Fragment key={s.name}>
      {field(s)}
      {fromEnv(s)}
    </Fragment>
  );
  const passwordRow = answer?.settings.find((s) => s.name === MAIL_PASSWORD);
  const mail = answer?.mail;
  const mailKind = chosenKind ?? (answer?.mailOauth?.account ? (answer.mailOauth.provider === "google" ? "google" : "microsoft") : "smtp");
  /** A mail field typed in and not saved: the test would try the old values. */
  const mailChanged = mailPassword !== "" || mailFields.some((s) => startOf(s, answer!.settings) !== (draft[s.name] ?? "").trim());

  return (
    <>
      <ScreenHeader kicker={t("serverSettings.backOffice")} title={t("serverSettings.serverSettings")} />
      <Body>
        {problem && !fields.some((s) => s.name === problem.field) && !(problem.field === MAIL_PASSWORD && passwordRow?.writable) ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {!answer ? (
          !problem ? (
            <p>{t("serverSettings.loading")}</p>
          ) : null
        ) : (
          <>
            <p className="fc-lead">{t("serverSettings.theseHoldForEveryBusinessOn")}</p>
            {answer.restartNeeded ? <Notice toast>{t("serverSettings.theSettingsFileHasChangedRestart")}</Notice> : null}
            {saved && !answer.restartNeeded ? <Notice toast>{t("serverSettings.nothingChanged")}</Notice> : null}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              {fields.filter((s) => !isMail(s)).map(row)}
              {mailFields.length > 0 ? (
                <>
                  <h2 className="fc-h2">{t("serverSettings.mail")}</h2>
                  <p className="fc-line__sub">{t("serverSettings.mailLead")}</p>
                  {answer.mailOauth ? (
                    <SelectField
                      label={t("serverSettings.mailKind")}
                      value={mailKind}
                      onChange={(v) => setChosenKind(v === "microsoft" || v === "google" ? v : "smtp")}
                      options={[
                        { value: "smtp", label: t("serverSettings.mailKindSmtp") },
                        { value: "microsoft", label: t("serverSettings.mailKindMicrosoft") },
                        { value: "google", label: t("serverSettings.mailKindGoogle") },
                      ]}
                    />
                  ) : null}
                  {mailKind === "smtp" ? mailFields.map(row) : null}
                  {mailKind !== "smtp" ? null : passwordRow?.writable ? (
                    <>
                      <TextField
                        label={t("serverSettings.mailPasswordField")}
                        type="password"
                        autoComplete="new-password"
                        value={mailPassword}
                        onChange={setMailPassword}
                        hint={passwordRow.set ? t("serverSettings.mailPasswordSetHint") : t("serverSettings.mailPasswordHint")}
                        error={at(MAIL_PASSWORD)}
                      />
                      {passwordRow.set ? (
                        <Actions>
                          <Button variant="secondary" disabled={busy} onClick={() => void save(true)}>
                            {t("serverSettings.removeMailPassword")}
                          </Button>
                        </Actions>
                      ) : null}
                    </>
                  ) : passwordRow ? (
                    <p className="fc-line__sub">{t("serverSettings.mailPasswordInEnv")}</p>
                  ) : null}
                </>
              ) : null}
              <Actions>
                <Button type="submit" disabled={busy}>
                  {t("serverSettings.save")}
                </Button>
              </Actions>
            </form>
            {answer?.offExtract?.on ? (
              <>
                <h2 className="fc-h2">{t("serverSettings.offExtractStatus")}</h2>
                <Line
                  label={t("serverSettings.offExtractProducts")}
                  sub={
                    answer.offExtract.builtAt
                      ? t("serverSettings.offExtractBuilt", { when: when(answer.offExtract.builtAt) })
                      : answer.offExtract.running
                        ? t("serverSettings.offExtractBuilding")
                        : t("serverSettings.offExtractNotBuilt")
                  }
                  value={answer.offExtract.count == null ? t("serverSettings.notSet") : String(answer.offExtract.count)}
                  status={answer.offExtract.count ? "good" : "attention"}
                />
                {answer.offExtract.error ? (
                  <Notice tone="error">{t("serverSettings.offExtractFailed", { reason: answer.offExtract.error })}</Notice>
                ) : null}
                <p className="fc-line__sub">{t("serverSettings.offExtractCredit")}</p>
              </>
            ) : null}
            {mail ? (
              <>
                <h2 className="fc-h2">{t("serverSettings.mailStatus")}</h2>
                {mail.problem ? <Notice tone="error">{t("serverSettings.mailWontStart", { problem: mail.problem })}</Notice> : null}
                <Line
                  label={t("serverSettings.mailNow")}
                  sub={mail.now ? hostWords(mail.now) : t("serverSettings.mailNowOffSub")}
                  value={mail.now ? t("serverSettings.on") : t("serverSettings.off")}
                  status={mail.now ? "good" : "attention"}
                />
                {JSON.stringify(mail.saved) !== JSON.stringify(mail.now) && !mail.problem ? (
                  <Line
                    label={t("serverSettings.mailAfterRestart")}
                    sub={mail.saved ? hostWords(mail.saved) : t("serverSettings.mailSavedOffSub")}
                    value={mail.saved ? t("serverSettings.on") : t("serverSettings.off")}
                  />
                ) : null}
                {mail.saved?.user && !mail.saved.passwordSet ? (
                  <Line
                    label={t("serverSettings.mailPasswordMissing")}
                    sub={t("serverSettings.mailPasswordMissingSub")}
                    value={t("serverSettings.notSet")}
                    status="bad"
                  />
                ) : null}
                <Line
                  label={t("serverSettings.lastTest")}
                  sub={
                    !mail.lastCheck
                      ? t("serverSettings.notTestedYet")
                      : mail.lastCheck.ok
                        ? mail.lastCheck.sentTo
                          ? t("serverSettings.testWorkedSent", { host: hostWords(mail.lastCheck), to: mail.lastCheck.sentTo })
                          : t("serverSettings.testWorked", { host: hostWords(mail.lastCheck) })
                        : t("serverSettings.testFailed", { reason: mail.lastCheck.reason, detail: mail.lastCheck.detail })
                  }
                  value={
                    !mail.lastCheck
                      ? ""
                      : mail.lastCheck.ok
                        ? t("serverSettings.workedAt", { when: when(mail.lastCheck.at) })
                        : t("serverSettings.failedAt", { when: when(mail.lastCheck.at) })
                  }
                  {...(mail.lastCheck ? { status: mail.lastCheck.ok ? ("good" as const) : ("bad" as const) } : {})}
                />
                {mail.lastMail ? (
                  <Line
                    label={t("serverSettings.lastMail")}
                    sub={mail.lastMail.ok ? t("serverSettings.lastMailSent") : (mail.lastMail.reason ?? "")}
                    value={
                      mail.lastMail.ok
                        ? t("serverSettings.workedAt", { when: when(mail.lastMail.at) })
                        : t("serverSettings.failedAt", { when: when(mail.lastMail.at) })
                    }
                    status={mail.lastMail.ok ? "good" : "bad"}
                  />
                ) : null}
                {tested ? (
                  <Notice tone={tested.ok ? "info" : "error"}>
                    {tested.ok
                      ? tested.sentTo
                        ? t("serverSettings.testedSent", { to: tested.sentTo })
                        : t("serverSettings.testedOk")
                      : t("serverSettings.testedFailed", { reason: tested.reason })}
                  </Notice>
                ) : null}
                <p className="fc-line__sub">
                  {!mail.saved && !mailChanged
                    ? t("serverSettings.testNeedsHost")
                    : mailChanged
                      ? t("serverSettings.testTypedHint")
                      : t("serverSettings.testHint")}
                </p>
                <Actions>
                  <Button variant="secondary" disabled={busy || (!mail.saved && !mailChanged)} onClick={() => void testMail(false)}>
                    {t("serverSettings.testConnection")}
                  </Button>
                  <Button variant="secondary" disabled={busy || (!mail.saved && !mailChanged)} onClick={() => void testMail(true)}>
                    {t("serverSettings.sendTestMail")}
                  </Button>
                </Actions>
              </>
            ) : null}
            {answer.mailOauth && mailKind !== "smtp" ? (
              <MailAccount
                key={mailKind}
                provider={mailKind}
                shown={answer.mailOauth}
                onChange={() =>
                  void api<ServerSettingsAnswer>("/kitchen/server-settings").then(
                    (got) => setAnswer(got),
                    () => undefined,
                  )
                }
              />
            ) : null}
            <h2 className="fc-h2">{t("serverSettings.setOutsideThisScreen", { name: productName() })}</h2>
            <p className="fc-line__sub">{t("serverSettings.changeTheseInTheServersEnv")}</p>
            {answer.settings
              .filter((s) => !s.changeable && !s.writable && !portHidden(s, answer.settings))
              .map((s) => (
                <Line
                  key={s.name}
                  label={names[s.name] ?? s.name}
                  sub={`${s.name}, ${sourceText(s)}`}
                  value={s.secret ? (s.set ? t("serverSettings.set") : t("serverSettings.notSet")) : (s.value ?? "")}
                />
              ))}
            <h2 className="fc-h2">{t("serverSettings.settingsFile")}</h2>
            <p className="fc-line__sub">{t("serverSettings.whatTheSetUpWizardAnd", { file: answer.file })}</p>
            <Actions>
              <Button variant="secondary" onClick={() => void download()}>
                {t("serverSettings.downloadTheSettingsFile")}
              </Button>
            </Actions>
          </>
        )}
      </Body>
    </>
  );
}
