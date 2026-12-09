import { useState } from "react";
import { Actions, Body, Button, ButtonLink, DENSITIES, FilterChips, Line, MODES, Notice, ScreenHeader, THEME_INFO, THEMES, useAppearance, type Appearance } from "@foodcost/ui";
import { api, type Me } from "../api.ts";

const ROLE: Record<string, string> = {
  owner: "Owner", admin: "Admin", manager: "Manager", cook: "Cook (no prices)", viewer: "Viewer (read only)",
};

export function Account({ me, onSignedOut, onSwitched }: { me: Me; onSignedOut: () => void; onSwitched: () => void }) {
  const { appearance, setAppearance } = useAppearance();
  const set = (patch: Partial<Appearance>) => setAppearance({ ...appearance, ...patch });
  const [error, setError] = useState<string | null>(null);

  async function signOut() {
    try { await api("/auth/sign-out", { method: "POST", body: {} }); onSignedOut(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't sign out. Try again."); }
  }
  async function switchTo(id: string) {
    try { await api("/auth/organization/set-active", { method: "POST", body: { organizationId: id } }); onSwitched(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't switch. Try again."); }
  }

  return (
    <>
      <ScreenHeader kicker={me.user.email} title={me.user.name || "Your account"} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {me.activeCompany ? <Line label={me.activeCompany.name} sub="Business you're working in" value={ROLE[me.activeCompany.role] ?? me.activeCompany.role} /> : null}
        {me.user.twoFactorEnabled ? null : <Notice>Two-step sign-in is off. Turning it on protects prices and staff data if your password leaks; it's coming to this screen next.</Notice>}
        {me.companies.length > 1 ? (
          <>
            <h2 className="fc-h2">Switch business</h2>
            <FilterChips label="Business" value={me.activeCompany?.id ?? ""} onChange={(id) => void switchTo(id)} options={me.companies.map((c) => ({ value: c.id, label: c.name }))} />
          </>
        ) : null}
        {me.activeCompany && (me.activeCompany.role === "owner" || me.activeCompany.role === "admin") ? (
          <>
            <h2 className="fc-h2">Backups</h2>
            <p className="fc-line__sub">Make, download and restore backups of this business, and copy them to cloud storage.</p>
            <Actions><ButtonLink href="#account/backups">Backups</ButtonLink></Actions>
            <h2 className="fc-h2">Security log</h2>
            <p className="fc-line__sub">Who signed in, wrong passwords, lock-outs, role changes and restores.</p>
            <Actions><ButtonLink href="#account/security">Security log</ButtonLink></Actions>
          </>
        ) : null}
        {me.activeCompany ? (
          <>
            <h2 className="fc-h2">API tokens</h2>
            <p className="fc-line__sub">Let a script, spreadsheet or other app use this business's data, with your role.</p>
            <Actions><ButtonLink href="#account/api-tokens">API tokens</ButtonLink></Actions>
          </>
        ) : null}
        <h2 className="fc-h2">Look on this device</h2>
        <FilterChips label="Theme" value={appearance.theme} onChange={(theme) => set({ theme })} options={THEMES.map((t) => ({ value: t, label: THEME_INFO[t].name }))} />
        <p className="fc-line__sub">{THEME_INFO[appearance.theme].description}</p>
        <FilterChips label="Mode" value={appearance.mode} onChange={(mode) => set({ mode })} options={MODES.map((m) => ({ value: m, label: m === "contrast" ? "High contrast" : m[0]!.toUpperCase() + m.slice(1) }))} />
        <FilterChips label="Spacing" value={appearance.density} onChange={(density) => set({ density })} options={DENSITIES.map((d) => ({ value: d, label: d === "compact" ? "Compact" : "Comfortable" }))} />
        <Actions><Button variant="secondary" onClick={() => void signOut()}>Sign out</Button></Actions>
      </Body>
    </>
  );
}
