import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPasswordAsker } from "../src/api.ts";
import { ServerSettingsScreen, type ServerSetting, type ServerSettingsAnswer } from "../src/screens/ServerSettings.tsx";
import { fakeServer } from "./server.ts";

/* Admin, Server settings: what can be changed is a field (also when the .env sets it), the rest is a line. */
const s = (name: string, value: string | null, source: ServerSetting["source"], over: Partial<ServerSetting> = {}): ServerSetting => ({
  name,
  value,
  set: value != null,
  source,
  secret: false,
  changeable: true,
  envValue: source === "env" ? value : null,
  ...over,
});
const answer = (over: Partial<ServerSettingsAnswer> = {}): ServerSettingsAnswer => ({
  file: "/data/foodcost.env",
  restartNeeded: false,
  settings: [
    s("BASE_URL", "https://bar.example.com", "file"),
    s("PRODUCT_NAME", "Corner Bar", "file"),
    s("START_APP", null, "default"),
    s("BACKUP_TIME", "03:15", "env"),
    s("SESSION_IDLE_HOURS", null, "default"),
    s("SESSION_MAX_DAYS", null, "default"),
    s("TRUSTED_PROXIES", null, "default", { changeable: false }),
    s("BETTER_AUTH_SECRET", null, "file", { secret: true, set: true, changeable: false }),
    s("DATABASE_URL", null, "default", { secret: true, changeable: false }),
  ],
  ...over,
});

afterEach(() => {
  cleanup();
  setPasswordAsker(null);
  vi.unstubAllGlobals();
});

describe("server settings", () => {
  it("shows what can be changed as fields, and the rest with where it is set and never a secret", async () => {
    fakeServer({ "GET /kitchen/server-settings": { body: answer() } });
    render(<ServerSettingsScreen go={vi.fn()} />);
    expect(((await screen.findByLabelText("Name on the screens")) as HTMLInputElement).value).toBe("Corner Bar");
    expect((screen.getByLabelText("App the front page opens") as HTMLSelectElement).value).toBe("");
    // Set in the server's own .env: a field with that value, and a line that says what saving another one does.
    expect((screen.getByLabelText("Time of the nightly backup (HH:MM or off)") as HTMLInputElement).value).toBe("03:15");
    expect(screen.getByText(/The server's own \.env sets this \(BACKUP_TIME\)\. Save another value here/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /use the value from \.env again/ })).toBeNull();
    expect(screen.getByText("TRUSTED_PROXIES, not set")).toBeTruthy();
    expect(screen.getByText("BETTER_AUTH_SECRET, in the settings file").closest(".fc-line")!.textContent).toMatch(/Set$/);
    expect(screen.getByText("DATABASE_URL, not set").closest(".fc-line")!.textContent).toMatch(/Not set$/);
    expect(screen.getByText(/\/data\/foodcost\.env/)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("sends only what was changed, and says a restart is needed after", async () => {
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer() },
      "PUT /kitchen/server-settings": {
        body: answer({ restartNeeded: true, settings: [s("PRODUCT_NAME", "Shifty Bar", "file"), s("SESSION_IDLE_HOURS", "48", "file")] }),
      },
    });
    render(<ServerSettingsScreen go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Name on the screens"), { target: { value: " Shifty Bar " } });
    // The two sign-in settings say what they do under the field.
    expect(screen.getByLabelText("Stay signed in for at most (days)")).toBeTruthy();
    expect(screen.getByText(/types their password again, even when they use the app every day/)).toBeTruthy();
    expect(screen.getByText(/hasn't opened the app for this many hours is signed out/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Hours until someone idle is signed out"), { target: { value: "48" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/Restart the server to use it/);
    expect(server.calls.find((c) => c.method === "PUT")?.body).toEqual({
      values: { PRODUCT_NAME: "Shifty Bar", SESSION_IDLE_HOURS: "48" },
    });
    expect((screen.getByLabelText("Name on the screens") as HTMLInputElement).value).toBe("Shifty Bar");
  });

  it("says when a value here is used instead of the .env's, and goes back to the .env's with one button", async () => {
    const used = s("BACKUP_TIME", "04:00", "file", { envValue: "03:15" });
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings: [s("PRODUCT_NAME", "Corner Bar", "file"), used] }) },
      "PUT /kitchen/server-settings": { body: answer({ restartNeeded: true, settings: [s("BACKUP_TIME", "03:15", "env")] }) },
    });
    render(<ServerSettingsScreen go={vi.fn()} />);
    const field = (await screen.findByLabelText("Time of the nightly backup (HH:MM or off)")) as HTMLInputElement;
    expect(field.value).toBe("04:00");
    expect(screen.getByText(/used instead of what the server's own \.env says \(BACKUP_TIME=03:15\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Time of the nightly backup (HH:MM or off): use the value from .env again" }));
    expect(field.value).toBe("03:15");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("status");
    expect(server.calls.find((c) => c.method === "PUT")?.body).toEqual({ values: { BACKUP_TIME: "03:15" } });
    expect(screen.getByText(/The server's own \.env sets this \(BACKUP_TIME\)/)).toBeTruthy();
  });

  it("puts what is wrong with a value under its field", async () => {
    fakeServer({
      "GET /kitchen/server-settings": { body: answer() },
      "PUT /kitchen/server-settings": {
        status: 400,
        body: { error: "Hours must be a whole number from 1 to 720.", field: "SESSION_IDLE_HOURS" },
      },
    });
    render(<ServerSettingsScreen go={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText("Hours until someone idle is signed out"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByLabelText("Hours until someone idle is signed out").getAttribute("aria-invalid")).toBe("true"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("asks for the password before fetching the file, and fetches nothing when that is cancelled", async () => {
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer() },
      "POST /kitchen/confirm-password": { body: { ok: true } },
    });
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    render(<ServerSettingsScreen go={vi.fn()} />);
    setPasswordAsker(async () => null);
    fireEvent.click(await screen.findByRole("button", { name: "Download the settings file" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(assign).not.toHaveBeenCalled();
    setPasswordAsker(async () => "my password");
    fireEvent.click(screen.getByRole("button", { name: "Download the settings file" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/api/kitchen/server-settings/file"));
    expect(server.sent("/kitchen/confirm-password")[0]!.body).toEqual({ password: "my password" });
  });

  it("says so to someone the server refuses", async () => {
    fakeServer({ "GET /kitchen/server-settings": { status: 403, body: { error: "Your role can't do this." } } });
    render(<ServerSettingsScreen go={vi.fn()} />);
    expect(within(await screen.findByRole("alert")).getByText("Your role can't do this.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });
});
