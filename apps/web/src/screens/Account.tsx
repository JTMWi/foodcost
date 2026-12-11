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
} from "@foodcost/ui";
import { api, type Me } from "../api.ts";

const ROLE: Record<string, string> = {
  owner: "Owner",
  admin: "Admin",
  manager: "Manager",
  cook: "Cook (no prices)",
  viewer: "Viewer (read only)",
};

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
      setError(e instanceof Error ? e.message : "Couldn't change it. Try again.");
    }
  }

  async function signOut() {
    try {
      await api("/auth/sign-out", { method: "POST", body: {} });
      onSignedOut();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't sign out. Try again.");
    }
  }
  async function switchTo(id: string) {
    try {
      await api("/auth/organization/set-active", { method: "POST", body: { organizationId: id } });
      onSwitched();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't switch. Try again.");
    }
  }

  return (
    <>
      <ScreenHeader kicker={me.user.email} title={me.user.name || "Your account"} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {me.activeCompany ? (
          <Line
            label={me.activeCompany.name}
            sub="Business you're working in"
            value={ROLE[me.activeCompany.role] ?? me.activeCompany.role}
          />
        ) : null}
        {me.user.twoFactorEnabled ? null : (
          <Notice>Two-step sign-in is off. Turn it on below: it protects prices and staff data if your password leaks.</Notice>
        )}
        <h2 className="fc-h2">Signing in</h2>
        <Line label="Two-step sign-in" value={me.user.twoFactorEnabled ? "On" : "Off"} />
        <Actions>
          <ButtonLink href="#account/two-step">{me.user.twoFactorEnabled ? "Two-step sign-in" : "Turn on two-step sign-in"}</ButtonLink>
          <ButtonLink href="#account/password">Change password</ButtonLink>
        </Actions>
        {me.companies.length > 1 ? (
          <>
            <h2 className="fc-h2">Switch business</h2>
            <FilterChips
              label="Business"
              value={me.activeCompany?.id ?? ""}
              onChange={(id) => void switchTo(id)}
              options={me.companies.map((c) => ({ value: c.id, label: c.name }))}
            />
          </>
        ) : null}
        {me.activeCompany && me.activeCompany.role !== "cook" ? (
          <>
            <h2 className="fc-h2">Changes</h2>
            <p className="fc-line__sub">Every save to recipes, prices and dishes, who made it, and undo.</p>
            <Actions>
              <ButtonLink href="#account/changes">Changes</ButtonLink>
            </Actions>
          </>
        ) : null}
        {admin ? (
          <>
            <h2 className="fc-h2">Team</h2>
            <p className="fc-line__sub">Invite people with a link, change what they can do, or make a temporary password.</p>
            <Actions>
              <ButtonLink href="#account/team">Team</ButtonLink>
            </Actions>
            <h2 className="fc-h2">Backups</h2>
            <p className="fc-line__sub">Make, download and restore backups of this business, and copy them to cloud storage.</p>
            <Actions>
              <ButtonLink href="#account/backups">Backups</ButtonLink>
            </Actions>
            <h2 className="fc-h2">Security log</h2>
            <p className="fc-line__sub">Who signed in, wrong passwords, lock-outs, role changes and restores.</p>
            <Actions>
              <ButtonLink href="#account/security">Security log</ButtonLink>
            </Actions>
            {inventory !== null ? (
              <>
                <h2 className="fc-h2">Inventory app</h2>
                <p className="fc-line__sub">
                  Stocktakes and counting without signal, at /inventory/ on this server. Turning it off hides it; counts and stock stay.
                </p>
                <FilterChips
                  label="Inventory app"
                  value={inventory ? "on" : "off"}
                  onChange={(v) => void setApp(v === "on")}
                  options={[
                    { value: "on", label: "On" },
                    { value: "off", label: "Off" },
                  ]}
                />
              </>
            ) : null}
          </>
        ) : null}
        {me.activeCompany ? (
          <>
            <h2 className="fc-h2">API tokens</h2>
            <p className="fc-line__sub">Let a script, spreadsheet or other app use this business's data, with your role.</p>
            <Actions>
              <ButtonLink href="#account/api-tokens">API tokens</ButtonLink>
            </Actions>
          </>
        ) : null}
        <h2 className="fc-h2">Look on this device</h2>
        <FilterChips
          label="Theme"
          value={appearance.theme}
          onChange={(theme) => set({ theme })}
          options={THEMES.map((t) => ({ value: t, label: THEME_INFO[t].name }))}
        />
        <p className="fc-line__sub">{THEME_INFO[appearance.theme].description}</p>
        <FilterChips
          label="Mode"
          value={appearance.mode}
          onChange={(mode) => set({ mode })}
          options={MODES.map((m) => ({ value: m, label: m === "contrast" ? "High contrast" : m[0]!.toUpperCase() + m.slice(1) }))}
        />
        <FilterChips
          label="Spacing"
          value={appearance.density}
          onChange={(density) => set({ density })}
          options={DENSITIES.map((d) => ({ value: d, label: d === "compact" ? "Compact" : "Comfortable" }))}
        />
        <Actions>
          <Button variant="secondary" onClick={() => void signOut()}>
            Sign out
          </Button>
        </Actions>
      </Body>
    </>
  );
}
