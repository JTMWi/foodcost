import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  DENSITIES,
  FilterChips,
  Line,
  MODES,
  Notice,
  ScreenHeader,
  THEME_INFO,
  THEMES,
  useAppearance,
  type Appearance,
  textsOf,
} from "@foodcost/ui";
import { api, type Me } from "../api.ts";
import { BusinessOptions } from "./BusinessOptions.tsx";
import en from "../locales/en/account.json";

const t = textsOf("web", en);

const ROLE = (): Record<string, string> => ({
  owner: t("account.owner"),
  admin: t("account.admin"),
  manager: t("account.manager"),
  cook: t("account.cookNoPrices"),
  viewer: t("account.viewerReadOnly"),
});

export function Account({ me, onSignedOut, onSwitched }: { me: Me; onSignedOut: () => void; onSwitched: () => void }) {
  const { appearance, setAppearance } = useAppearance();
  const set = (patch: Partial<Appearance>) => setAppearance({ ...appearance, ...patch });
  const [error, setError] = useState<string | null>(null);
  const [inventory, setInventory] = useState<boolean | null>(null);
  const admin = !!me.activeCompany && (me.activeCompany.role === "owner" || me.activeCompany.role === "admin");
  useEffect(() => {
    if (admin)
      api<{ inventory: boolean }>("/kitchen/apps").then(
        (a) => setInventory(a.inventory),
        () => {},
      );
  }, [admin]);
  async function setApp(on: boolean) {
    try {
      setInventory((await api<{ inventory: boolean }>("/kitchen/apps", { method: "PUT", body: { inventory: on } })).inventory);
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
        {me.activeCompany ? (
          <Line
            label={me.activeCompany.name}
            sub={t("account.businessYouReWorkingIn")}
            value={ROLE()[me.activeCompany.role] ?? me.activeCompany.role}
          />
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
        {me.activeCompany && me.activeCompany.role !== "cook" ? (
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
            <BusinessOptions />
            {inventory !== null ? (
              <>
                <h2 className="fc-h2">{t("account.inventoryApp")}</h2>
                <p className="fc-line__sub">{t("account.stocktakesAndCountingWithoutSignalAt")}</p>
                <FilterChips
                  label={t("account.inventoryApp")}
                  value={inventory ? "on" : "off"}
                  onChange={(v) => void setApp(v === "on")}
                  options={[
                    { value: "on", label: t("account.on") },
                    { value: "off", label: t("account.off") },
                  ]}
                />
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
      </Body>
    </>
  );
}
