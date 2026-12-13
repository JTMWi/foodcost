import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import type { Apps, Me } from "../src/api.ts";
import { Account } from "../src/screens/Account.tsx";
import { fakeServer } from "./server.ts";

/* The version and the build are shown at the foot of the account screen. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const me = (role: string): Me => ({
  user: { id: "u1", name: "Ann", email: "ann@example.com", twoFactorEnabled: true },
  companies: [{ id: "c1", name: "Bistro" }],
  activeCompany: { id: "c1", name: "Bistro", role, currency: "EUR" },
});
const show = (role: string, apps: Apps) =>
  render(
    <AppearanceProvider>
      <Account me={me(role)} apps={apps} onSignedOut={vi.fn()} onSwitched={vi.fn()} />
    </AppearanceProvider>,
  );
const routes = {
  "GET /kitchen/backups/health": { body: { notice: null } },
  "GET /kitchen/server-settings/mine": { body: { keeper: false } },
  "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels" } },
  "PUT /kitchen/apps": { body: {} },
};

describe("which update is running", () => {
  it("says the version and the build, from the server", async () => {
    fakeServer({ ...routes, "GET /setup": { body: { version: { version: "0.1.0", build: "5c444bf" } } } });
    show("cook", { kitchen: true, inventory: true, shifts: false, tasks: false });
    expect(await screen.findByText("Version 0.1.0, build 5c444bf")).toBeTruthy();
  });

  it("says only the version when the build is not known", async () => {
    fakeServer({ ...routes, "GET /setup": { body: { version: { version: "0.1.0", build: null } } } });
    show("cook", { kitchen: true, inventory: true, shifts: false, tasks: false });
    expect(await screen.findByText("Version 0.1.0")).toBeTruthy();
  });
});
