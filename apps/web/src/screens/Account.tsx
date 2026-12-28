import { useEffect, useState } from "react";
import {
  Actions,
  Body,
  Button,
  ButtonLink,
  DENSITIES,
  FilterChips,
  LanguageChoice,
  Line,
  MODES,
  Notice,
  ScreenHeader,
  THEME_INFO,
  THEMES,
  useAppearance,
  type Appearance,
  textsOf,
  forgetStart,
} from "@foodcost/ui";
import { api, entersBackOffice, runsBusiness, seesCosts, takesLoyalty, type Apps, type Me } from "../api.ts";
import { BackupNotice } from "./BackupNotice.tsx";
import { NutritionChoice, OpenOnChoice } from "../personal.tsx";
import en from "../locales/en/account.json";

const t = textsOf("web", en);

const ROLE = (apps: Apps): Record<string, string> => ({
  owner: t("account.owner"),
  admin: t("account.admin"),
  manager: t("account.manager"),
  // Where only shifts are planned, the role of ordinary staff has nothing to do with cooking or prices.
  cook: apps.kitchen ? t("account.cookNoPrices") : t("account.staff"),
  front_of_house: t("account.frontOfHouse"),
  rental_staff: t("account.rentalStaff"),
  kitchen_help: apps.kitchen ? t("account.kitchenHelpNoPrices") : t("account.kitchenHelp"),
  chef: apps.kitchen ? t("account.chefNoPrices") : t("account.chef"),
  viewer: t("account.viewerReadOnly"),
});

export function Account({ me, apps, onSignedOut, onSwitched }: { me: Me; apps: Apps; onSignedOut: () => void; onSwitched: () => void }) {
  const { own: appearance, setAppearance, businessLook } = useAppearance();
  const set = (patch: Partial<Appearance>) => setAppearance({ ...appearance, ...patch });
  const [error, setError] = useState<string | null>(null);
  const admin = !!me.activeCompany && runsBusiness(me.activeCompany.role);
  const backOffice = !!me.activeCompany && entersBackOffice(me.activeCompany.role);
  // Which update is running, so a person can say what they are on (and what to go back to).
  const [running, setRunning] = useState<{ version: string; build: string | null } | null>(null);
  useEffect(() => {
    api<{ version?: { version: string; build: string | null } }>("/setup").then(
      (r) => setRunning(r.version ?? null),
      () => setRunning(null),
    );
  }, []);
  async function signOut() {
    try {
      // Told while the sign-in still holds (ADR 0033).
      await (await import("../forget-push.ts")).forgetPush();
      await api("/auth/sign-out", { method: "POST", body: {} });
      forgetStart();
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
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {admin ? <BackupNotice /> : null}
        {me.activeCompany ? (
          <Line
            label={me.activeCompany.name}
            sub={t("account.businessYouReWorkingIn")}
            value={ROLE(apps)[me.activeCompany.role] ?? me.activeCompany.role}
          />
        ) : null}
        {!apps.kitchen && (apps.shifts || apps.rental || backOffice) ? (
          <Actions>
            {apps.rental && !apps.kitchen ? (
              <ButtonLink href="/rent/" variant="primary">
                {t("account.openRental")}
              </ButtonLink>
            ) : null}
            {apps.shifts ? (
              <ButtonLink href="/shifts/" variant={apps.kitchen ? "secondary" : "primary"}>
                {t("account.openShiftPlanning")}
              </ButtonLink>
            ) : null}
            {backOffice ? (
              <ButtonLink href="/admin/" variant={apps.kitchen || apps.shifts || apps.rental ? "secondary" : "primary"}>
                {t("account.openBackOffice")}
              </ButtonLink>
            ) : null}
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
        <LanguageChoice />
        {apps.kitchen ? <OpenOnChoice /> : null}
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
        {me.activeCompany && seesCosts(me.activeCompany.role) && !(apps.rental && !apps.kitchen) ? (
          <>
            <h2 className="fc-h2">{t("account.changes")}</h2>
            <p className="fc-line__sub">{t("account.everySaveToRecipesPricesAnd")}</p>
            <Actions>
              <ButtonLink href="#account/changes">{t("account.changes")}</ButtonLink>
            </Actions>
          </>
        ) : null}
        {me.activeCompany && apps.loyalty !== false && takesLoyalty(me.activeCompany.role) ? (
          <>
            <h2 className="fc-h2">{t("account.loyalty")}</h2>
            <p className="fc-line__sub">{t("account.loyaltyHint")}</p>
            <Actions>
              <ButtonLink href="#loyalty">{t("account.loyalty")}</ButtonLink>
            </Actions>
          </>
        ) : null}
        {me.activeCompany ? (
          <>
            {apps.shifts ? (
              <>
                <h2 className="fc-h2">{t("account.aboutYou")}</h2>
                <p className="fc-line__sub">{t("account.aboutYouHint")}</p>
                <Actions>
                  <ButtonLink href="#welcome" variant="secondary">
                    {t("account.aboutYou")}
                  </ButtonLink>
                </Actions>
              </>
            ) : null}
            <h2 className="fc-h2">{t("account.notifications")}</h2>
            <p className="fc-line__sub">{t("account.noticesOnThisPhone")}</p>
            <Actions>
              <ButtonLink href="#account/notifications">{t("account.notifications")}</ButtonLink>
            </Actions>
            <h2 className="fc-h2">{t("account.apiTokens")}</h2>
            <p className="fc-line__sub">{t("account.letAScriptSpreadsheetOrOther")}</p>
            <Actions>
              <ButtonLink href="#account/api-tokens">{t("account.apiTokens")}</ButtonLink>
            </Actions>
          </>
        ) : null}
        <h2 className="fc-h2">{t("account.lookOnThisDevice")}</h2>
        {businessLook ? (
          <p className="fc-line__sub">{t("account.businessChoseLook")}</p>
        ) : (
          <>
            <FilterChips
              label={t("account.theme")}
              value={appearance.theme}
              onChange={(theme) => set({ theme })}
              options={THEMES.map((theme) => ({ value: theme, label: THEME_INFO[theme].name }))}
            />
            <p className="fc-line__sub">{THEME_INFO[appearance.theme].description}</p>
          </>
        )}
        <FilterChips
          label={t("account.mode")}
          value={appearance.mode}
          onChange={(mode) => set({ mode })}
          options={MODES.map((m) => ({ value: m, label: m === "contrast" ? t("account.highContrast") : m[0]!.toUpperCase() + m.slice(1) }))}
        />
        {businessLook ? null : (
          <FilterChips
            label={t("account.spacing")}
            value={appearance.density}
            onChange={(density) => set({ density })}
            options={DENSITIES.map((d) => ({ value: d, label: d === "compact" ? t("account.compact") : t("account.comfortable") }))}
          />
        )}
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
