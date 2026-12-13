import { Fragment, useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError, confirmPassword } from "../api.ts";
import en from "../locales/en/serverSettings.json";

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
}
export interface ServerSettingsAnswer {
  file: string;
  settings: ServerSetting[];
  restartNeeded: boolean;
}

/** What a setting does, where its name alone leaves that open. */
const hints = (): Record<string, string> => ({
  SESSION_IDLE_HOURS: t("serverSettings.idleHoursHint"),
  SESSION_MAX_DAYS: t("serverSettings.maxDaysHint"),
  SMTP_HOST: t("serverSettings.mailHostHint"),
  SMTP_SECURE: t("serverSettings.mailSecureHint"),
});
/** What each setting is, in people's words. A list made when the screen is drawn. */
const labels = (): Record<string, string> => ({
  BASE_URL: t("serverSettings.addressPeopleOpen"),
  PRODUCT_NAME: t("serverSettings.nameOnTheScreens"),
  START_APP: t("serverSettings.appTheFrontPageOpens"),
  BACKUP_TIME: t("serverSettings.timeOfTheNightlyBackup"),
  SESSION_IDLE_HOURS: t("serverSettings.hoursUntilSomeoneIdleIsSigned"),
  SESSION_MAX_DAYS: t("serverSettings.daysUntilEveryoneSignsInAgain"),
  BREACHED_PASSWORD_CHECK: t("serverSettings.refusePasswordsFoundInKnownBreaches"),
  TRUSTED_PROXIES: t("serverSettings.reverseProxiesInFront"),
  PORT: t("serverSettings.portInsideTheContainer"),
  SQLITE_PATH: t("serverSettings.sqliteFile"),
  BACKUP_DIR: t("serverSettings.backupFolder"),
  TZ: t("serverSettings.serverTimeZone"),
  SMTP_HOST: t("serverSettings.mailHost"),
  SMTP_PORT: t("serverSettings.mailPort"),
  SMTP_SECURE: t("serverSettings.mailSecure"),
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
export function ServerSettingsScreen({ go }: { go: (path: string) => void }) {
  const [answer, setAnswer] = useState<ServerSettingsAnswer | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const take = (got: ServerSettingsAnswer) => {
    setAnswer(got);
    setDraft(Object.fromEntries(got.settings.filter((s) => s.changeable).map((s) => [s.name, s.value ?? ""])));
  };
  useEffect(() => {
    api<ServerSettingsAnswer>("/kitchen/server-settings").then(take, (e: Error) => setProblem({ message: e.message, field: null }));
  }, []);

  async function save() {
    if (!answer) return;
    setBusy(true);
    setProblem(null);
    setSaved(false);
    try {
      // Only what was changed is sent.
      const values = Object.fromEntries(
        answer.settings
          .filter((s) => s.changeable && (s.value ?? "") !== (draft[s.name] ?? "").trim())
          .map((s) => [s.name, draft[s.name]!.trim()]),
      );
      take(await api<ServerSettingsAnswer>("/kitchen/server-settings", { method: "PUT", body: { values } }));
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

  return (
    <>
      <ScreenHeader kicker={t("serverSettings.backOffice")} title={t("serverSettings.serverSettings")} />
      <Body>
        {problem && !answer?.settings.some((s) => s.changeable && s.name === problem.field) ? (
          <Notice tone="error">{problem.message}</Notice>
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
              {answer.settings
                .filter((s) => s.changeable)
                .map((s) => (
                  <Fragment key={s.name}>
                    {field(s)}
                    {fromEnv(s)}
                  </Fragment>
                ))}
              <Actions>
                <Button type="submit" disabled={busy}>
                  {t("serverSettings.save")}
                </Button>
              </Actions>
            </form>
            <h2 className="fc-h2">{t("serverSettings.setOutsideThisScreen")}</h2>
            <p className="fc-line__sub">{t("serverSettings.changeTheseInTheServersEnv")}</p>
            {answer.settings
              .filter((s) => !s.changeable)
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
              <Button variant="secondary" onClick={() => go("home")}>
                {t("serverSettings.back")}
              </Button>
            </Actions>
          </>
        )}
      </Body>
    </>
  );
}
