import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import type { Apps, Me } from "../src/api.ts";
import { Account } from "../src/screens/Account.tsx";
import { BackupNotice } from "../src/screens/BackupNotice.tsx";
import { fakeServer } from "./server.ts";

/* A backup that failed or is overdue is said in one line on the account screen, with a link to the back office. */
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the line on the account screen", () => {
  const texts = {
    broken: "No backups are being made: this server can't open the backup passphrase any more.",
    failed: "The last nightly backup failed.",
    overdue: "There has been no nightly backup for more than 36 hours.",
    copyFailed: "The last nightly backup did not reach every place it is copied to.",
  };
  for (const [notice, text] of Object.entries(texts))
    it(`says "${text}" and leads to Backups`, async () => {
      fakeServer({ "GET /kitchen/backups/health": { body: { notice } } });
      render(<BackupNotice />);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe(`${text} See what to do under Backups`);
      expect(within(alert).getByRole("link", { name: "See what to do under Backups" }).getAttribute("href")).toBe("/admin/#backups");
    });

  it("shows nothing when all is well, or when the server can't be asked", async () => {
    const server = fakeServer({ "GET /kitchen/backups/health": { body: { notice: null } } });
    render(<BackupNotice />);
    await waitFor(() => expect(server.sent("/kitchen/backups/health")).toHaveLength(1));
    expect(screen.queryByRole("alert")).toBeNull();
    cleanup();
    fakeServer({ "GET /kitchen/backups/health": "no signal" });
    render(<BackupNotice />);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  const me = (role: string): Me => ({
    user: { id: "u1", name: "Ann", email: "ann@example.com", twoFactorEnabled: true },
    companies: [{ id: "c1", name: "Bistro" }],
    activeCompany: { id: "c1", name: "Bistro", role, currency: "EUR" },
  });
  const apps: Apps = { kitchen: true, inventory: true, shifts: false, tasks: false };
  const account = (role: string) => (
    <AppearanceProvider>
      <Account me={me(role)} apps={apps} onSignedOut={vi.fn()} onSwitched={vi.fn()} />
    </AppearanceProvider>
  );

  it("is at the top of the account screen for an owner and an admin", async () => {
    for (const role of ["owner", "admin"]) {
      fakeServer({
        "GET /kitchen/backups/health": { body: { notice: "failed" } },
        "GET /kitchen/server-settings/mine": { body: { keeper: false } },
      });
      render(account(role));
      expect((await screen.findByRole("alert")).textContent).toContain("The last nightly backup failed.");
      cleanup();
    }
  });

  it("is never asked for by a cook or a manager's screen", async () => {
    for (const role of ["cook", "manager", "viewer"]) {
      const server = fakeServer({ "GET /kitchen/backups/health": { body: { notice: "failed" } } });
      render(account(role));
      await screen.findByText("Bistro");
      await new Promise((r) => setTimeout(r, 20));
      expect(server.calls.map((c) => c.path).filter((p) => p.includes("backups"))).toEqual([]);
      expect(screen.queryByRole("alert")).toBeNull();
      expect(screen.queryByText(/backup/i)).toBeNull();
      cleanup();
    }
  });
});
