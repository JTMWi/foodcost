import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppearanceProvider } from "@foodcost/ui";
import type { Apps, Me } from "../src/api.ts";
import { Account } from "../src/screens/Account.tsx";
import { BackupNotice } from "../src/screens/BackupNotice.tsx";
import { setPasswordAsker } from "../src/api.ts";
import { BackupLocationForm, BackupScreen } from "../src/screens/Backups.tsx";
import { fakeServer } from "./server.ts";

/* Backups that failed, are overdue or can't be encrypted are said on the Backups screen, and in one line on the account screen. */
const at = new Date(2026, 11, 11, 2, 30).getTime();
const overview = (patch: Record<string, unknown> = {}) => ({
  files: [],
  encryption: "off",
  schedule: { time: "02:30", keep: 14, next: at + 24 * 3600_000 },
  lastRun: null,
  overdue: false,
  notice: null,
  serverCopy: null,
  locations: [],
  types: { s3: "S3", webdav: "WebDAV", azure: "Azure" },
  sealKey: true,
  ...patch,
});
const alertText = async () => (await screen.findByRole("alert")).textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the Backups screen", () => {
  it("shows no warning when all is well", async () => {
    fakeServer({ "GET /kitchen/backups": { body: overview() } });
    render(<BackupScreen go={vi.fn()} />);
    await screen.findByRole("button", { name: "Make a backup now" });
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByText(/copy of the whole server/)).toBeNull();
  });

  it("says the last nightly backup failed, with the reason and what to do", async () => {
    const lastRun = { at, ok: false, file: "", error: "ENOSPC: no space left on device.", copies: [] };
    fakeServer({ "GET /kitchen/backups": { body: overview({ lastRun, notice: "failed" }) } });
    render(<BackupScreen go={vi.fn()} />);
    const text = await alertText();
    expect(text).toContain("The last nightly backup failed");
    expect(text).toContain("ENOSPC: no space left on device.");
    expect(text).toContain("Press “Make a backup now” to try at once.");
  });

  it("says a nightly backup is overdue, and from when the newest one is", async () => {
    const file = { name: "foodcost-auto-20261209-023000.zip", kind: "auto", encrypted: false, size: 2048, at: at - 48 * 3600_000 };
    fakeServer({ "GET /kitchen/backups": { body: overview({ files: [file], overdue: true, notice: "overdue" }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(await alertText()).toMatch(
      /^There has been no nightly backup for more than 36 hours: the newest is from .+\. Press “Make a backup now”/,
    );
  });

  it("names the place a copy did not reach", async () => {
    const lastRun = {
      at,
      ok: true,
      file: "foodcost-auto-20261211-023000.zip",
      error: "",
      copies: [
        { id: "l1", name: "NAS in the office", ok: false },
        { id: "l2", name: "Cloud", ok: true },
      ],
    };
    fakeServer({ "GET /kitchen/backups": { body: overview({ lastRun, notice: "copyFailed" }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(await alertText()).toBe(
      "The last nightly backup was made and is on this server, but the copy did not reach: NAS in the office. Open that place under Other places to see why.",
    );
  });

  it("says whether the copy of the whole server was made, and nothing more about it", async () => {
    fakeServer({ "GET /kitchen/backups": { body: overview({ serverCopy: { at, ok: false } }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(
      await screen.findByText(
        /^The copy of the whole server, accounts included, failed on .+\. Ask whoever runs the server to look at its log\.$/,
      ),
    ).toBeTruthy();
    cleanup();
    fakeServer({ "GET /kitchen/backups": { body: overview({ serverCopy: { at, ok: true } }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(await screen.findByText(/^The copy of the whole server, accounts included, was last made on .+\.$/)).toBeTruthy();
  });

  it("says no backups are made when the passphrase can't be opened, gives both ways out, and sets it again", async () => {
    let encryption = "broken";
    const server = fakeServer({
      "GET /kitchen/backups": () => ({ body: overview({ encryption, notice: encryption === "broken" ? "broken" : null }) }),
      "PUT /kitchen/backups/encryption": () => {
        encryption = "on";
        return { body: { encryption: "on" } };
      },
    });
    render(<BackupScreen go={vi.fn()} />);
    expect(await alertText()).toMatch(/^No backups are being made\./);
    expect(screen.getByText(/its seal key \(FOODCOST_SEAL_KEY\) is missing or is not the one it was set with/)).toBeTruthy();
    expect(
      screen.getByText("There are two ways: ask whoever runs the server to put the earlier key back, or set the passphrase again here."),
    ).toBeTruthy();
    // Not the words for a business that encrypts happily.
    expect(screen.queryByText(/New backups are encrypted with your passphrase/)).toBeNull();

    fireEvent.change(screen.getByLabelText("Passphrase (8 characters or more)"), { target: { value: "battery staple" } });
    fireEvent.change(screen.getByLabelText("Passphrase again"), { target: { value: "battery staple" } });
    fireEvent.click(screen.getByRole("button", { name: "Set the passphrase again" }));
    expect(await screen.findByText(/New backups are encrypted with your passphrase/)).toBeTruthy();
    expect(server.sent("/kitchen/backups/encryption")[0]).toMatchObject({
      method: "PUT",
      body: { passphrase: "battery staple", again: "battery staple" },
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("offers only the key or no encryption when the server has no seal key at all", async () => {
    fakeServer({ "GET /kitchen/backups": { body: overview({ encryption: "broken", notice: "broken", sealKey: false }) } });
    render(<BackupScreen go={vi.fn()} />);
    expect(
      await screen.findByText(
        "There are two ways: ask whoever runs the server to put the earlier key back, or stop encrypting new backups.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Passphrase again")).toBeNull();
    expect(screen.getByRole("button", { name: "Stop encrypting new backups" })).toBeTruthy();
  });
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
      expect(within(alert).getByRole("link", { name: "See what to do under Backups" }).getAttribute("href")).toBe("#account/backups");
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
      <Account me={me(role)} apps={apps} onApps={vi.fn()} onSignedOut={vi.fn()} onSwitched={vi.fn()} />
    </AppearanceProvider>
  );

  it("is at the top of the account screen for an owner and an admin", async () => {
    for (const role of ["owner", "admin"]) {
      fakeServer({
        "GET /kitchen/backups/health": { body: { notice: "failed" } },
        "GET /kitchen/server-settings/mine": { body: { keeper: false } },
        "GET /kitchen/options": { body: { historyKeepMonths: 12, timeZone: "Europe/Brussels" } },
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

describe("a new place to send backups to", () => {
  it("asks for the password before it is saved, saves nothing when that is cancelled, and saves after it is typed", async () => {
    let asked = 0;
    const server = fakeServer({
      "GET /kitchen/backups": { body: overview() },
      "POST /kitchen/confirm-password": { body: { ok: true } },
      "POST /kitchen/backups/locations": () =>
        asked++ === 0 || asked === 2
          ? { status: 403, body: { error: "Type your password again.", reauth: true } }
          : { body: { id: "l1", name: "NAS", type: "s3", cfg: {}, auto: true, keep: 14, allowPrivate: false, hasSecret: false } },
    });
    render(<BackupLocationForm id={null} go={vi.fn()} />);
    const save = async () => fireEvent.click(await screen.findByRole("button", { name: "Save" }));
    // Cancelled: the request went once, was refused, and nothing is saved.
    setPasswordAsker(async () => null);
    await save();
    await waitFor(() => expect(screen.getByRole("alert").textContent).toMatch(/password/i));
    expect(server.sent("/kitchen/backups/locations")).toHaveLength(1);
    expect(server.sent("/kitchen/confirm-password")).toHaveLength(0);
    // Typed: the password is checked, then the same save is sent again and goes through.
    setPasswordAsker(async () => "my password");
    await save();
    await waitFor(() => expect(server.sent("/kitchen/backups/locations")).toHaveLength(3));
    expect(server.sent("/kitchen/confirm-password")[0]!.body).toEqual({ password: "my password" });
    setPasswordAsker(null);
  });
});
