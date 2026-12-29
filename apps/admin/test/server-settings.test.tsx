import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setPasswordAsker } from "../src/api.ts";
import { ServerSettingsScreen, type MailStatus, type ServerSetting, type ServerSettingsAnswer } from "../src/screens/ServerSettings.tsx";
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
    render(<ServerSettingsScreen />);
    expect(((await screen.findByLabelText("Name on the screens")) as HTMLInputElement).value).toBe("Corner Bar");
    expect((screen.getByLabelText("App the front page opens") as HTMLSelectElement).value).toBe("");
    // Set in the server's own .env: a field with that value, and a line that says what saving another one does.
    expect((screen.getByLabelText("Time of the nightly backup (HH:MM or off)") as HTMLInputElement).value).toBe("03:15");
    expect(screen.getByText(/The \.env file on the server sets this \(BACKUP_TIME\)\. Save another value here/)).toBeTruthy();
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
    render(<ServerSettingsScreen />);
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
    render(<ServerSettingsScreen />);
    const field = (await screen.findByLabelText("Time of the nightly backup (HH:MM or off)")) as HTMLInputElement;
    expect(field.value).toBe("04:00");
    expect(screen.getByText(/used instead of what the \.env file on the server says \(BACKUP_TIME=03:15\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Time of the nightly backup (HH:MM or off): use the value from .env again" }));
    expect(field.value).toBe("03:15");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("status");
    expect(server.calls.find((c) => c.method === "PUT")?.body).toEqual({ values: { BACKUP_TIME: "03:15" } });
    expect(screen.getByText(/The \.env file on the server sets this \(BACKUP_TIME\)/)).toBeTruthy();
  });

  it("puts what is wrong with a value under its field", async () => {
    fakeServer({
      "GET /kitchen/server-settings": { body: answer() },
      "PUT /kitchen/server-settings": {
        status: 400,
        body: { error: "Hours must be a whole number from 1 to 720.", field: "SESSION_IDLE_HOURS" },
      },
    });
    render(<ServerSettingsScreen />);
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
    render(<ServerSettingsScreen />);
    setPasswordAsker(async () => null);
    fireEvent.click(await screen.findByRole("button", { name: "Download the settings file" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(assign).not.toHaveBeenCalled();
    setPasswordAsker(async () => "my password");
    fireEvent.click(screen.getByRole("button", { name: "Download the settings file" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/api/kitchen/server-settings/file"));
    expect(server.sent("/kitchen/confirm-password").filter((c) => c.method === "POST")[0]!.body).toEqual({ password: "my password" });
  });

  it("says so to someone the server refuses", async () => {
    fakeServer({ "GET /kitchen/server-settings": { status: 403, body: { error: "Your role can't do this." } } });
    render(<ServerSettingsScreen />);
    expect(within(await screen.findByRole("alert")).getByText("Your role can't do this.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  });

  /* Mail: the security choice, the test of the saved settings and what the status lines say. */
  const host = {
    host: "smtp.example.com",
    port: 587,
    security: "starttls",
    user: "bistro",
    from: "noreply@example.com",
    passwordSet: true,
  } as const;
  const mailStatus = (over: Partial<MailStatus> = {}): MailStatus => ({
    now: null,
    saved: null,
    problem: null,
    lastCheck: null,
    lastMail: null,
    ...over,
  });
  const mailSettings = (over: Record<string, string | null> = {}) =>
    (["SMTP_HOST", "SMTP_PORT", "SMTP_SECURE", "SMTP_SECURITY", "SMTP_SELF_SIGNED", "SMTP_USER", "SMTP_FROM"] as const).map((name) =>
      s(name, over[name] ?? null, over[name] ? "file" : "default"),
    );

  it("offers STARTTLS, TLS or none for the mail connection, and sends the choice", async () => {
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings: mailSettings(), mail: mailStatus() }) },
      "PUT /kitchen/server-settings": { body: answer({ restartNeeded: true, settings: mailSettings(), mail: mailStatus() }) },
    });
    render(<ServerSettingsScreen />);
    const choice = (await screen.findByLabelText("Mail connection security")) as HTMLSelectElement;
    expect([...choice.options].map((o) => o.textContent)).toEqual([
      "STARTTLS when the host offers it (the default)",
      "STARTTLS, always",
      "TLS from the start",
      "None: not encrypted",
    ]);
    // The older true/false setting has no field of its own any more.
    expect(screen.queryByLabelText(/encrypted from the start/)).toBeNull();
    fireEvent.change(choice, { target: { value: "none" } });
    expect(screen.getByText(/the user name, the password and every mail can be read on the way/)).toBeTruthy();
    fireEvent.change(choice, { target: { value: "starttls" } });
    expect(screen.getByText(/a mail host that can't do that is refused/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Mail host (SMTP)"), { target: { value: "smtp.example.com" } });
    fireEvent.change(screen.getByLabelText("Mail sender address"), { target: { value: "noreply@example.com" } });
    // Typed and not saved yet: it can be tested before saving.
    expect((screen.getByRole("button", { name: "Test connection" }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(server.calls.find((c) => c.method === "PUT")?.body).toEqual({
        values: { SMTP_HOST: "smtp.example.com", SMTP_SECURITY: "starttls", SMTP_FROM: "noreply@example.com" },
      }),
    );
  });

  it("shows TLS as the choice for a server that still sets the older SMTP_SECURE", async () => {
    fakeServer({
      "GET /kitchen/server-settings": {
        body: answer({ settings: mailSettings({ SMTP_HOST: "smtp.example.com", SMTP_SECURE: "true" }), mail: mailStatus() }),
      },
    });
    render(<ServerSettingsScreen />);
    expect(((await screen.findByLabelText("Mail connection security")) as HTMLSelectElement).value).toBe("tls");
  });

  it("says what mail the server sends now and after a restart, and asks to save before a test", async () => {
    fakeServer({
      "GET /kitchen/server-settings": {
        body: answer({
          restartNeeded: true,
          settings: mailSettings({
            SMTP_HOST: "smtp.example.com",
            SMTP_SECURITY: "starttls",
            SMTP_USER: "bistro",
            SMTP_FROM: "noreply@example.com",
          }),
          mail: mailStatus({ saved: { ...host, passwordSet: false } }),
        }),
      },
    });
    render(<ServerSettingsScreen />);
    const now = (await screen.findByText("Mail from this server")).closest(".fc-line")!;
    expect(now.textContent).toMatch(/No mail host was set when the server started, so no mail is sent\..*Off$/);
    expect(screen.getByText("After a restart").closest(".fc-line")!.textContent).toMatch(/smtp\.example\.com, port 587, STARTTLS.*On$/);
    expect(screen.getByText(/A mail user name is saved but there is no password\. Type the mail password above/)).toBeTruthy();
    expect(screen.getByText("Not tested since the server started.")).toBeTruthy();
    const test = screen.getByRole("button", { name: "Test connection" }) as HTMLButtonElement;
    expect(test.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText("Mail port"), { target: { value: "465" } });
    // A typed change is tried as it is, and says so.
    expect(test.disabled).toBe(false);
    expect(screen.getByText(/The test tries what is typed above, saved or not, and saves nothing/)).toBeTruthy();
  });

  it("tests the connection and says why it failed, then sends a test mail", async () => {
    const settings = mailSettings({ SMTP_HOST: "smtp.example.com", SMTP_SECURITY: "starttls", SMTP_FROM: "noreply@example.com" });
    const failed = {
      host: "smtp.example.com",
      port: 587,
      security: "starttls",
      at: Date.UTC(2026, 11, 14, 12, 0),
      ok: false,
      reason: "The mail host refused the user name or the password. Check the mail user name and the mail password.",
      detail: "535 5.7.8 Username and Password not accepted",
      sentTo: null,
    } as const;
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings, mail: mailStatus({ now: host, saved: host }) }) },
      "POST /kitchen/server-settings/mail-test": (call) => ({
        body: answer({
          settings,
          mail: mailStatus({
            now: host,
            saved: host,
            lastCheck: (call.body as { send: boolean }).send
              ? { ...failed, ok: true, reason: null, detail: null, sentTo: "owner@example.com" }
              : failed,
          }),
        }),
      }),
    });
    render(<ServerSettingsScreen />);
    expect((await screen.findByText("Mail from this server")).closest(".fc-line")!.textContent).toMatch(
      /smtp\.example\.com, port 587, STARTTLS.*On$/,
    );
    // Same now and after a restart: one line, not two.
    expect(screen.queryByText("After a restart")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "The test failed. The mail host refused the user name or the password. Check the mail user name and the mail password.",
    );
    expect(server.sent("/kitchen/server-settings/mail-test")[0]!.body).toEqual({ send: false });
    const last = screen.getByText("Last test").closest(".fc-line")!;
    expect(last.textContent).toMatch(/The mail host said: 535 5\.7\.8 Username and Password not accepted/);
    expect(last.textContent).toMatch(/Failed, /);

    fireEvent.click(screen.getByRole("button", { name: "Send me a test mail" }));
    expect((await screen.findByRole("status")).textContent).toMatch(/a test mail is on its way to owner@example\.com/);
    expect(server.sent("/kitchen/server-settings/mail-test")[1]!.body).toEqual({ send: true });
    expect(screen.getByText("Last test").closest(".fc-line")!.textContent).toMatch(
      /Connected, signed in and sent a test mail to owner@example\.com/,
    );
  });

  it("tests what is typed before it is saved, and sends nothing but the typed mail fields", async () => {
    const settings = mailSettings({ SMTP_HOST: "smtp.example.com", SMTP_SECURITY: "starttls", SMTP_FROM: "noreply@example.com" });
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings, mail: mailStatus({ now: host, saved: host }) }) },
      "POST /kitchen/server-settings/mail-test": { body: answer({ settings, mail: mailStatus({ now: host, saved: host }) }) },
    });
    render(<ServerSettingsScreen />);
    const port = await screen.findByLabelText("Mail port");
    fireEvent.change(port, { target: { value: "465" } });
    fireEvent.change(screen.getByLabelText("Accept a self-signed mail certificate"), { target: { value: "true" } });
    expect(screen.getByText(/no longer checks that the mail host is the one you meant/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Test connection" }));
    await waitFor(() => expect(server.sent("/kitchen/server-settings/mail-test")).toHaveLength(1));
    expect(server.sent("/kitchen/server-settings/mail-test")[0]!.body).toEqual({
      send: false,
      values: { SMTP_PORT: "465", SMTP_SELF_SIGNED: "true" },
    });
    // Nothing was saved by testing.
    expect(server.calls.some((c) => c.method === "PUT")).toBe(false);
  });

  it("connects a Microsoft account: opens the sign-in window with the typed app and never shows a token", async () => {
    const shown = {
      redirectUri: "https://bar.example.com/api/kitchen/server-settings/mail-oauth/callback",
      redirectProblem: null,
      account: null,
      clientId: null,
      authority: null,
      secretSet: false,
      runningAs: null,
      inEnv: false,
      waiting: false,
      result: null,
    };
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings: mailSettings({}), mailOauth: shown }) },
      "POST /kitchen/server-settings/mail-oauth/start": {
        body: { url: "https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?x=1" },
      },
    });
    render(<ServerSettingsScreen />);
    // Only the mail host's fields show until the other way is chosen.
    expect(await screen.findByLabelText("Mail host (SMTP)")).toBeTruthy();
    expect(screen.queryByText(shown.redirectUri)).toBeNull();
    fireEvent.change(screen.getByLabelText("How should mail be sent?"), { target: { value: "microsoft" } });
    expect(screen.queryByLabelText("Mail host (SMTP)")).toBeNull();
    expect(await screen.findByText(shown.redirectUri)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Connect Microsoft" }));
    expect(await screen.findByText("Fill in the application ID and the account first.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Application (client) ID"), { target: { value: "0ae18060-b5c3-43f8-921e-80a81985b2f5" } });
    fireEvent.change(screen.getByLabelText("Microsoft account to send from"), { target: { value: "bistro@hotmail.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect Microsoft" }));
    await waitFor(() => expect(server.sent("/kitchen/server-settings/mail-oauth/start")).toHaveLength(1));
    expect(server.sent("/kitchen/server-settings/mail-oauth/start")[0]!.body).toEqual({
      provider: "microsoft",
      clientId: "0ae18060-b5c3-43f8-921e-80a81985b2f5",
      account: "bistro@hotmail.com",
      authority: "consumers",
    });
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?x=1"));
  });

  it("connects a Google account: the client secret is sent, and a connected Microsoft account is not shown as Google's", async () => {
    const shown = {
      provider: "microsoft" as const,
      redirectUri: "https://bar.example.com/api/kitchen/server-settings/mail-oauth/callback",
      redirectProblem: null,
      account: "bistro@hotmail.com",
      clientId: "0ae18060-b5c3-43f8-921e-80a81985b2f5",
      authority: "consumers" as const,
      secretSet: false,
      runningAs: null,
      inEnv: false,
      waiting: false,
      result: null,
    };
    const assign = vi.fn();
    vi.stubGlobal("location", { ...window.location, assign });
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings: mailSettings({}), mailOauth: shown }) },
      "POST /kitchen/server-settings/mail-oauth/start": { body: { url: "https://accounts.google.com/o/oauth2/v2/auth?x=1" } },
    });
    render(<ServerSettingsScreen />);
    // A connected Microsoft account opens on Microsoft.
    expect(await screen.findByText("Connected as bistro@hotmail.com")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("How should mail be sent?"), { target: { value: "google" } });
    expect(screen.queryByText("Connected as bistro@hotmail.com")).toBeNull();
    expect(screen.queryByLabelText("Kind of account")).toBeNull();
    fireEvent.change(screen.getByLabelText("Client ID"), { target: { value: "1234567890-abc.apps.googleusercontent.com" } });
    fireEvent.change(screen.getByLabelText("Google account to send from"), { target: { value: "bistro@gmail.com" } });
    fireEvent.change(screen.getByLabelText("Client secret"), { target: { value: "GOCSPX-s" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect Google" }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("https://accounts.google.com/o/oauth2/v2/auth?x=1"));
    expect(server.sent("/kitchen/server-settings/mail-oauth/start")[0]!.body).toEqual({
      provider: "google",
      clientId: "1234567890-abc.apps.googleusercontent.com",
      account: "bistro@gmail.com",
      authority: "consumers",
      clientSecret: "GOCSPX-s",
    });
  });

  it("warns when the saved mail settings leave mail off", async () => {
    fakeServer({
      "GET /kitchen/server-settings": {
        body: answer({
          settings: mailSettings({ SMTP_HOST: "smtp.example.com" }),
          mail: mailStatus({ problem: "SMTP_FROM must be an address." }),
        }),
      },
    });
    render(<ServerSettingsScreen />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Mail is off with the saved mail settings: SMTP_FROM must be an address. Change them here, save and restart the server.",
    );
    expect((screen.getByRole("button", { name: "Test connection" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("takes a mail password that is typed and never shown, and removes the saved one with a button", async () => {
    const password = (set: boolean) =>
      s("SMTP_PASSWORD", null, set ? "file" : "default", { secret: true, set, changeable: false, writable: true });
    const settings = mailSettings({ SMTP_HOST: "smtp.example.com", SMTP_USER: "bistro", SMTP_FROM: "noreply@example.com" });
    const server = fakeServer({
      "GET /kitchen/server-settings": { body: answer({ settings: [...settings, password(false)], mail: mailStatus({ saved: host }) }) },
      "PUT /kitchen/server-settings": (call) => ({
        body: answer({
          restartNeeded: true,
          settings: [...settings, password((call.body as { mailPassword: string }).mailPassword !== "")],
          mail: mailStatus({ saved: host }),
        }),
      }),
    });
    render(<ServerSettingsScreen />);
    const field = (await screen.findByLabelText("Mail password", { exact: true })) as HTMLInputElement;
    expect(field.type).toBe("password");
    expect(field.value).toBe("");
    expect(field.getAttribute("autocomplete")).toBe("new-password");
    // It has its field, so it is not also listed with what only the .env file changes.
    expect(screen.queryByText(/^SMTP_PASSWORD, /)).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove the saved mail password" })).toBeNull();
    fireEvent.change(field, { target: { value: "host secret 9" } });
    // Typed and not saved: the test tries it too.
    expect(screen.getByText(/The test tries what is typed above, saved or not, and saves nothing/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText(/A password is saved\. It is never shown/);
    expect(server.calls.find((c) => c.method === "PUT")?.body).toEqual({ values: {}, mailPassword: "host secret 9" });
    // After the save the field is empty again: the password does not come back from the server.
    expect((screen.getByLabelText("Mail password", { exact: true }) as HTMLInputElement).value).toBe("");
    fireEvent.click(screen.getByRole("button", { name: "Remove the saved mail password" }));
    await screen.findByText(/It is kept in the settings file and never shown again/);
    expect(server.calls.filter((c) => c.method === "PUT")[1]!.body).toEqual({ values: {}, mailPassword: "" });
  });

  it("points to the .env file for a mail password that is set there, and says that the master settings can't be changed here", async () => {
    fakeServer({
      "GET /kitchen/server-settings": {
        body: answer({
          settings: [
            ...mailSettings({ SMTP_HOST: "smtp.example.com" }),
            s("SMTP_PASSWORD", null, "env", { secret: true, set: true, changeable: false }),
          ],
          mail: mailStatus(),
        }),
      },
    });
    render(<ServerSettingsScreen />);
    expect(
      await screen.findByText("The mail password is set in the .env file on the server (SMTP_PASSWORD). Change it there."),
    ).toBeTruthy();
    expect(screen.queryByLabelText("Mail password", { exact: true })).toBeNull();
    expect(screen.getByText("SMTP_PASSWORD, set in .env").closest(".fc-line")!.textContent).toMatch(/Set$/);
    expect(screen.getByRole("heading", { name: "Foodcost's master settings." })).toBeTruthy();
    expect(
      screen.getByText(
        "These settings are configured in the .env file for the docker container. This is purely informative, they can't be changed here.",
      ),
    ).toBeTruthy();
  });

  it("shows the port on the machine when the compose file passes it, else the one inside the container", async () => {
    const fixed = { changeable: false } as const;
    fakeServer({
      "GET /kitchen/server-settings": {
        body: answer({ settings: [s("FOODCOST_PORT", "8081", "env", fixed), s("PORT", "3000", "env", fixed)] }),
      },
    });
    const first = render(<ServerSettingsScreen />);
    expect((await screen.findByText("FOODCOST_PORT, set in .env")).closest(".fc-line")!.textContent).toMatch(/^Port.*8081$/);
    expect(screen.queryByText("PORT, set in .env")).toBeNull();
    first.unmount();
    // An older compose file does not pass it: the container's own port, named as such.
    fakeServer({
      "GET /kitchen/server-settings": {
        body: answer({ settings: [s("FOODCOST_PORT", null, "default", fixed), s("PORT", "3000", "env", fixed)] }),
      },
    });
    render(<ServerSettingsScreen />);
    expect((await screen.findByText("PORT, set in .env")).closest(".fc-line")!.textContent).toMatch(/^Port inside the container.*3000$/);
    expect(screen.queryByText(/^FOODCOST_PORT, /)).toBeNull();
  });
});
