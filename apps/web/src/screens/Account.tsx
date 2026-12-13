import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  DENSITIES,
  FilterChips,
  holdsOwner,
  Line,
  MODES,
  Notice,
  productName,
  ScreenHeader,
  THEME_INFO,
  THEMES,
  useAppearance,
  type Appearance,
  textsOf,
} from "@foodcost/ui";
import { api, runsBusiness, seesCosts, seesRoles, type Apps, type Me } from "../api.ts";
import { BackupNotice } from "./BackupNotice.tsx";
import { NutritionChoice } from "../personal.tsx";
import { BusinessOptions } from "./BusinessOptions.tsx";
import en from "../locales/en/account.json";

const t = textsOf("web", en);

const ROLE = (apps: Apps): Record<string, string> => ({
  owner: t("account.owner"),
  admin: t("account.admin"),
  manager: t("account.manager"),
  // Where only shifts are planned, the role of ordinary staff has nothing to do with cooking or prices.
  cook: apps.kitchen ? t("account.cookNoPrices") : t("account.staff"),
  kitchen_help: apps.kitchen ? t("account.kitchenHelpNoPrices") : t("account.kitchenHelp"),
  chef: apps.kitchen ? t("account.chefNoPrices") : t("account.chef"),
  viewer: t("account.viewerReadOnly"),
});

const onOff = (): { value: "on" | "off"; label: string }[] => [
  { value: "on", label: t("account.on") },
  { value: "off", label: t("account.off") },
];

export function Account({
  me,
  apps,
  onApps,
  onSignedOut,
  onSwitched,
}: {
  me: Me;
  apps: Apps;
  /** An app was switched on or off: the tabs change with it. */
  onApps: () => void;
  onSignedOut: () => void;
  onSwitched: () => void;
}) {
  const { appearance, setAppearance } = useAppearance();
  const set = (patch: Partial<Appearance>) => setAppearance({ ...appearance, ...patch });
  const [error, setError] = useState<string | null>(null);
  const admin = !!me.activeCompany && runsBusiness(me.activeCompany.role);
  // The server's own settings are for the owner of the first business on it; the server says who that is.
  const [keeper, setKeeper] = useState(false);
  const owner = !!me.activeCompany && holdsOwner(me.activeCompany.role);
  // Which update is running, so a person can say what they are on (and what to go back to).
  const [running, setRunning] = useState<{ version: string; build: string | null } | null>(null);
  useEffect(() => {
    api<{ version?: { version: string; build: string | null } }>("/setup").then(
      (r) => setRunning(r.version ?? null),
      () => setRunning(null),
    );
  }, []);
  useEffect(() => {
    if (!owner) return;
    api<{ keeper: boolean }>("/kitchen/server-settings/mine").then(
      (r) => setKeeper(r.keeper),
      () => setKeeper(false),
    );
  }, [owner]);
  async function setApp(name: keyof Apps, on: boolean) {
    setError(null);
    try {
      await api<Apps>("/kitchen/apps", { method: "PUT", body: { [name]: on } });
      onApps();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("account.couldnTChangeItTryAgain"));
    }
  }

  async function signOut() {
    try {
      await api("/auth/sign-out", { method: "POST", body: {} });
      onSignedOut();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("account.couldnTSignOutTryAgain"));
    }
  }
  async function switchTo(id: string) {
    try {
      await api("/auth/organization/set-active", { method: "POST", body: { organizationId: id } });
      onSwitched();
    } catch (e) {
      setError(e instanceof Error ? e.message : t("account.couldnTSwitchTryAgain"));
    }
  }

  return (
    <>
      <ScreenHeader kicker={me.user.email} title={me.user.name || t("account.yourAccount")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {admin ? <BackupNotice /> : null}
        {me.activeCompany ? (
          <Line
            label={me.activeCompany.name}
            sub={t("account.businessYouReWorkingIn")}
            value={ROLE(apps)[me.activeCompany.role] ?? me.activeCompany.role}
          />
        ) : null}
        {apps.shifts ? (
          <Actions>
            <ButtonLink href="/shifts/" variant={apps.kitchen ? "secondary" : "primary"}>
              {t("account.openShiftPlanning")}
            </ButtonLink>
          </Actions>
        ) : null}
        {me.user.twoFactorEnabled ? null : <Notice>{t("account.twoStepSignInIsOff")}</Notice>}
        <h2 className="fc-h2">{t("account.signingIn")}</h2>
        <Line label={t("account.twoStepSignIn")} value={me.user.twoFactorEnabled ? t("account.on2") : t("account.off2")} />
        <Actions>
          <ButtonLink href="#account/two-step">
            {me.user.twoFactorEnabled ? t("account.twoStepSignIn") : t("account.turnOnTwoStepSignIn")}
          </ButtonLink>
          <ButtonLink href="#account/password">{t("account.changePassword")}</ButtonLink>
        </Actions>
        {apps.kitchen ? <NutritionChoice /> : null}
        {me.companies.length > 1 ? (
          <>
            <h2 className="fc-h2">{t("account.switchBusiness")}</h2>
            <FilterChips
              label={t("account.business")}
              value={me.activeCompany?.id ?? ""}
              onChange={(id) => void switchTo(id)}
              options={me.companies.map((c) => ({ value: c.id, label: c.name }))}
            />
          </>
        ) : null}
        {me.activeCompany && seesCosts(me.activeCompany.role) ? (
          <>
            <h2 className="fc-h2">{t("account.changes")}</h2>
            <p className="fc-line__sub">{t("account.everySaveToRecipesPricesAnd")}</p>
            <Actions>
              <ButtonLink href="#account/changes">{t("account.changes")}</ButtonLink>
            </Actions>
          </>
        ) : null}
        {admin ? (
          <>
            <h2 className="fc-h2">{t("account.team")}</h2>
            <p className="fc-line__sub">{t("account.invitePeopleWithALinkChange")}</p>
            <Actions>
              <ButtonLink href="#account/team">{t("account.team")}</ButtonLink>
              {me.activeCompany && seesRoles(me.activeCompany.role) ? (
                <ButtonLink href="#account/roles">{t("account.roles")}</ButtonLink>
              ) : null}
            </Actions>
            <h2 className="fc-h2">{t("account.backups")}</h2>
            <p className="fc-line__sub">{t("account.makeDownloadAndRestoreBackupsOf")}</p>
            <Actions>
              <ButtonLink href="#account/backups">{t("account.backups")}</ButtonLink>
            </Actions>
            <h2 className="fc-h2">{t("account.securityLog")}</h2>
            <p className="fc-line__sub">{t("account.whoSignedInWrongPasswordsLock")}</p>
            <Actions>
              <ButtonLink href="#account/security">{t("account.securityLog")}</ButtonLink>
            </Actions>
            {keeper ? (
              <>
                <h2 className="fc-h2">{t("account.serverSettings")}</h2>
                <p className="fc-line__sub">{t("account.theAddressTheNameOnThe")}</p>
                <Actions>
                  <ButtonLink href="#account/server">{t("account.serverSettings")}</ButtonLink>
                </Actions>
              </>
            ) : null}
            <BusinessOptions />
            <h2 className="fc-h2">{t("account.apps")}</h2>
            <p className="fc-line__sub">{t("account.whatThisBusinessUsesSwitchingOne", { product: productName() })}</p>
            <p className="fc-line__label">{t("account.foodCosting")}</p>
            <FilterChips
              label={t("account.foodCosting")}
              value={apps.kitchen ? "on" : "off"}
              onChange={(v) => void setApp("kitchen", v === "on")}
              options={onOff()}
            />
            <p className="fc-line__sub">{t("account.recipesPricesMenuAndStock")}</p>
            {apps.kitchen ? (
              <>
                <p className="fc-line__label">{t("account.inventoryApp")}</p>
                <FilterChips
                  label={t("account.inventoryApp")}
                  value={apps.inventory ? "on" : "off"}
                  onChange={(v) => void setApp("inventory", v === "on")}
                  options={onOff()}
                />
                <p className="fc-line__sub">{t("account.stocktakesAndCountingWithoutSignalAt")}</p>
              </>
            ) : null}
            <p className="fc-line__label">{t("account.shiftPlanning")}</p>
            <FilterChips
              label={t("account.shiftPlanning")}
              value={apps.shifts ? "on" : "off"}
              onChange={(v) => void setApp("shifts", v === "on")}
              options={onOff()}
            />
            <p className="fc-line__sub">{t("account.peoplePositionsAndSitesAtShifts")}</p>
            {apps.shifts ? (
              <>
                <p className="fc-line__label">{t("account.tasksAddOn")}</p>
                <FilterChips
                  label={t("account.tasksAddOn")}
                  value={apps.tasks ? "on" : "off"}
                  onChange={(v) => void setApp("tasks", v === "on")}
                  options={onOff()}
                />
                <p className="fc-line__sub">{t("account.tasksAddOnHint")}</p>
              </>
            ) : null}
          </>
        ) : null}
        {me.activeCompany ? (
          <>
            <h2 className="fc-h2">{t("account.apiTokens")}</h2>
            <p className="fc-line__sub">{t("account.letAScriptSpreadsheetOrOther")}</p>
            <Actions>
              <ButtonLink href="#account/api-tokens">{t("account.apiTokens")}</ButtonLink>
            </Actions>
          </>
        ) : null}
        <h2 className="fc-h2">{t("account.lookOnThisDevice")}</h2>
        <FilterChips
          label={t("account.theme")}
          value={appearance.theme}
          onChange={(theme) => set({ theme })}
          options={THEMES.map((theme) => ({ value: theme, label: THEME_INFO[theme].name }))}
        />
        <p className="fc-line__sub">{THEME_INFO[appearance.theme].description}</p>
        <FilterChips
          label={t("account.mode")}
          value={appearance.mode}
          onChange={(mode) => set({ mode })}
          options={MODES.map((m) => ({ value: m, label: m === "contrast" ? t("account.highContrast") : m[0]!.toUpperCase() + m.slice(1) }))}
        />
        <FilterChips
          label={t("account.spacing")}
          value={appearance.density}
          onChange={(density) => set({ density })}
          options={DENSITIES.map((d) => ({ value: d, label: d === "compact" ? t("account.compact") : t("account.comfortable") }))}
        />
        <Actions>
          <Button variant="secondary" onClick={() => void signOut()}>
            {t("account.signOut")}
          </Button>
        </Actions>
        {running ? (
          <p className="fc-line__sub">
            {running.build
              ? t("account.versionBuild", { version: running.version, build: running.build })
              : t("account.version", { version: running.version })}
          </p>
        ) : null}
      </Body>
    </>
  );
}
