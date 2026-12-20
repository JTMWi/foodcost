import { afterEach, describe, expect, it } from "vitest";
import { checkMail, createMailer, explainMailError, isAddress, mailConfigOf, oneLine, type MailConfig } from "../src/index.ts";
import { fakeSmtp, testCertificate, type FakeSmtpOptions } from "./fake-smtp.ts";

let closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.map((c) => c()));
  closers = [];
});

describe("mail settings", () => {
  it("is off without a host, and takes the usual ports", () => {
    expect(mailConfigOf({})).toBeNull();
    expect(mailConfigOf({ SMTP_HOST: "  " })).toBeNull();
    expect(mailConfigOf({ SMTP_HOST: "mail.example.com", SMTP_FROM: "noreply@example.com" })).toEqual({
      host: "mail.example.com",
      port: 587,
      security: "auto",
      user: null,
      password: null,
      from: "noreply@example.com",
    });
    expect(
      mailConfigOf({ SMTP_HOST: "m", SMTP_SECURE: "true", SMTP_FROM: "Bistro <a@b.co>", SMTP_USER: "u", SMTP_PASSWORD: "p" }),
    ).toMatchObject({
      port: 465,
      security: "tls",
      user: "u",
      password: "p",
    });
  });
  it("takes the chosen security, which wins over the older SMTP_SECURE, and the port that goes with it", () => {
    const base = { SMTP_HOST: "m", SMTP_FROM: "a@b.co" };
    expect(mailConfigOf({ ...base, SMTP_SECURITY: "starttls" })).toMatchObject({ security: "starttls", port: 587 });
    expect(mailConfigOf({ ...base, SMTP_SECURITY: " TLS " })).toMatchObject({ security: "tls", port: 465 });
    expect(mailConfigOf({ ...base, SMTP_SECURITY: "none" })).toMatchObject({ security: "none", port: 587 });
    expect(mailConfigOf({ ...base, SMTP_SECURITY: "starttls", SMTP_SECURE: "true" })).toMatchObject({ security: "starttls", port: 587 });
    expect(mailConfigOf({ ...base, SMTP_SECURITY: "", SMTP_SECURE: "true" })).toMatchObject({ security: "tls" });
    expect(mailConfigOf({ ...base, SMTP_SECURITY: "tls", SMTP_PORT: "2465" })).toMatchObject({ security: "tls", port: 2465 });
    expect(() => mailConfigOf({ ...base, SMTP_SECURITY: "ssl" })).toThrow("SMTP_SECURITY");
  });
  it("says what is wrong with a value", () => {
    const base = { SMTP_HOST: "m", SMTP_FROM: "a@b.co" };
    expect(() => mailConfigOf({ ...base, SMTP_PORT: "0" })).toThrow("SMTP_PORT");
    expect(() => mailConfigOf({ ...base, SMTP_PORT: "abc" })).toThrow("SMTP_PORT");
    expect(() => mailConfigOf({ SMTP_HOST: "m" })).toThrow("SMTP_FROM");
    expect(() => mailConfigOf({ SMTP_HOST: "m", SMTP_FROM: "not an address" })).toThrow("SMTP_FROM");
    expect(() => mailConfigOf({ ...base, SMTP_HOST: "a b" })).toThrow("SMTP_HOST");
  });
  it("accepts ordinary addresses only", () => {
    expect(isAddress("ann@example.com")).toBe(true);
    for (const bad of ["", "ann", "ann@example", "a b@example.com", "a@b.co\r\nBcc: x@y.zz", "a@b.co,c@d.ee", "<a@b.co>", null, 4])
      expect(isAddress(bad), String(bad)).toBe(false);
  });
  it("keeps a subject on one line", () => {
    expect(oneLine("Hello\r\nBcc: evil@example.com")).toBe("Hello Bcc: evil@example.com");
    expect(oneLine("x".repeat(500))).toHaveLength(200);
  });
});

describe("sending", () => {
  it("delivers text to the mail host, with the sender and one subject line", async () => {
    const smtp = await fakeSmtp();
    closers.push(smtp.close);
    const mailer = createMailer({
      host: "127.0.0.1",
      port: smtp.port,
      security: "auto",
      user: null,
      password: null,
      from: "Bistro <noreply@example.com>",
    });
    await mailer.send({ to: "ann@example.com", subject: "Your shifts\r\nBcc: x@y.zz", text: "Mon 4 Jan, 09:00–17:00" });
    expect(smtp.mails).toHaveLength(1);
    expect(smtp.mails[0]!.to).toEqual(["ann@example.com"]);
    expect(smtp.mails[0]!.from).toBe("noreply@example.com");
    expect(smtp.mails[0]!.data).toMatch(/^Subject: Your shifts Bcc: x@y\.zz$/m);
    expect(smtp.mails[0]!.data).not.toMatch(/^Bcc:/m);
    expect(smtp.mails[0]!.data).toContain("Mon 4 Jan");
  });
  it("refuses a bad address before connecting, and reports the host's refusal", async () => {
    const smtp = await fakeSmtp({ failFirst: 1 });
    closers.push(smtp.close);
    const mailer = createMailer({ host: "127.0.0.1", port: smtp.port, security: "auto", user: null, password: null, from: "a@b.co" });
    await expect(mailer.send({ to: "nobody", subject: "x", text: "x" })).rejects.toThrow("not an email address");
    await expect(mailer.send({ to: "ann@example.com", subject: "x", text: "x" })).rejects.toThrow(/try again later/);
    await mailer.send({ to: "ann@example.com", subject: "x", text: "x" });
    expect(smtp.mails).toHaveLength(1);
  });
  it("fails clearly when nothing listens", async () => {
    const smtp = await fakeSmtp();
    const port = smtp.port;
    await smtp.close();
    const mailer = createMailer({ host: "127.0.0.1", port, security: "auto", user: null, password: null, from: "a@b.co" });
    await expect(mailer.send({ to: "ann@example.com", subject: "x", text: "x" })).rejects.toThrow();
  });
});

/* Each choice against a host that does and does not go along, and the sentence a failure gets. */
describe("connection security", () => {
  const ca = testCertificate();
  async function host(opts: FakeSmtpOptions, over: Partial<MailConfig> = {}) {
    const smtp = await fakeSmtp(opts);
    closers.push(smtp.close);
    const config: MailConfig = {
      host: "127.0.0.1",
      port: smtp.port,
      security: "auto",
      user: null,
      password: null,
      from: "a@b.co",
      ...over,
    };
    return { smtp, config };
  }
  const mail = { to: "ann@example.com", subject: "x", text: "x" };
  const why = async (run: Promise<unknown>, config: MailConfig) => {
    try {
      await run;
    } catch (e) {
      return explainMailError(e, config).reason;
    }
    throw new Error("It went through.");
  };

  it("STARTTLS: switches to an encrypted connection before the sign-in and the mail", async () => {
    const { smtp, config } = await host(
      { starttls: true, encryptedOnly: true, login: { user: "u", password: "p" } },
      { security: "starttls", user: "u", password: "p" },
    );
    await checkMail(config, { ca });
    expect(smtp.seen).toEqual({ logins: 1, encrypted: 1 });
    expect(smtp.mails).toHaveLength(0);
    const mailer = createMailer(config, { ca });
    await mailer.send(mail);
    expect(smtp.mails).toHaveLength(1);
    expect(smtp.mails[0]!.encrypted).toBe(true);
    expect(mailer.last!()).toMatchObject({ ok: true, reason: null });
  });
  it("STARTTLS: refuses a host that does not offer it, and sends nothing in the clear", async () => {
    const { smtp, config } = await host({ login: { user: "u", password: "p" } }, { security: "starttls", user: "u", password: "p" });
    expect(await why(checkMail(config), config)).toBe(
      `The mail host at 127.0.0.1, port ${smtp.port} does not offer STARTTLS. Check the port (usually 587); on port 465 choose TLS.`,
    );
    const mailer = createMailer(config);
    await expect(mailer.send(mail)).rejects.toThrow();
    expect(smtp.seen.logins).toBe(0);
    expect(smtp.mails).toHaveLength(0);
    expect(mailer.last!()).toMatchObject({ ok: false, reason: expect.stringContaining("does not offer STARTTLS") });
  });
  it("not chosen: uses STARTTLS when the host offers it, and goes on in the clear when it does not", async () => {
    const offered = await host({ starttls: true });
    await createMailer(offered.config, { ca }).send(mail);
    expect(offered.smtp.mails[0]!.encrypted).toBe(true);
    const plain = await host({});
    await createMailer(plain.config).send(mail);
    expect(plain.smtp.mails[0]!.encrypted).toBe(false);
  });
  it("not chosen, with a password: never signs in or sends in the clear", async () => {
    const { smtp, config } = await host({ login: { user: "u", password: "p" } }, { user: "u", password: "p" });
    const mailer = createMailer(config);
    await expect(mailer.send(mail)).rejects.toThrow();
    expect(smtp.seen.logins).toBe(0);
    expect(smtp.mails).toHaveLength(0);
    const offered = await host({ starttls: true, login: { user: "u", password: "p" } }, { user: "u", password: "p" });
    await createMailer(offered.config, { ca }).send(mail);
    expect(offered.smtp.seen).toEqual({ logins: 1, encrypted: 1 });
  });
  it("none: stays in the clear although the host offers STARTTLS, and says so when the host insists", async () => {
    const { smtp, config } = await host({ starttls: true }, { security: "none" });
    await createMailer(config, { ca }).send(mail);
    expect(smtp.mails[0]!.encrypted).toBe(false);
    const strict = await host({ starttls: true, encryptedOnly: true }, { security: "none" });
    expect(await why(createMailer(strict.config).send(mail), strict.config)).toBe(
      "The mail host wants an encrypted connection first. Choose STARTTLS instead of no encryption.",
    );
  });
  it("TLS: encrypted from the first byte", async () => {
    const { smtp, config } = await host({ tls: true }, { security: "tls" });
    await checkMail(config, { ca });
    await createMailer(config, { ca }).send(mail);
    expect(smtp.mails[0]!.encrypted).toBe(true);
  });
  it("TLS on a port that starts plain says to choose STARTTLS", async () => {
    const { smtp, config } = await host({ starttls: true }, { security: "tls" });
    expect(await why(checkMail(config, { ca }), config)).toBe(
      `127.0.0.1, port ${smtp.port} does not start with an encrypted connection. Choose STARTTLS (usual on port 587), or use the port your mail host gives for TLS (usually 465).`,
    );
  });
  it("a certificate nobody vouches for is refused, for STARTTLS and for TLS", async () => {
    for (const [opts, security] of [
      [{ starttls: true }, "starttls"],
      [{ tls: true }, "tls"],
    ] as const) {
      const { smtp, config } = await host(opts, { security });
      expect(await why(checkMail(config), config), security).toBe(
        `The mail host's certificate was not accepted: it signed its certificate itself. Mail is only sent to a host whose certificate checks out. If this is your own mail server and you trust it, switch on "Accept a self-signed certificate" under Server settings, Mail.`,
      );
      expect(smtp.mails).toHaveLength(0);
    }
  });
  it("a self-signed certificate is taken only where an owner switched that on, and stays encrypted", async () => {
    for (const [opts, security] of [
      [{ starttls: true }, "starttls"],
      [{ tls: true }, "tls"],
    ] as const) {
      const { smtp, config } = await host(opts, { security });
      const accepting = { ...config, selfSigned: true };
      await checkMail(accepting);
      await createMailer(accepting).send(mail);
      expect(smtp.mails[0]!.encrypted, security).toBe(true);
    }
    expect(mailConfigOf({ SMTP_HOST: "h.example.com", SMTP_FROM: "n@example.com", SMTP_SELF_SIGNED: "true" })?.selfSigned).toBe(true);
    expect(mailConfigOf({ SMTP_HOST: "h.example.com", SMTP_FROM: "n@example.com", SMTP_SELF_SIGNED: "false" })?.selfSigned).toBeUndefined();
    expect(() => mailConfigOf({ SMTP_HOST: "h.example.com", SMTP_FROM: "n@example.com", SMTP_SELF_SIGNED: "maybe" })).toThrow(
      /SMTP_SELF_SIGNED/,
    );
  });
  it("says when the user name or password is refused, or missing", async () => {
    const login = { user: "u", password: "p" };
    const wrong = await host({ starttls: true, login }, { security: "starttls", user: "u", password: "nope" });
    const problem = await checkMail(wrong.config, { ca }).then(
      () => null,
      (e: unknown) => explainMailError(e, wrong.config),
    );
    expect(problem?.reason).toBe("The mail host refused the user name or the password. Check the mail user name and the mail password.");
    expect(problem?.detail).toContain("535");
    expect(JSON.stringify(problem)).not.toContain("nope");
    // The check signs in only when there is a user name, so a host that wants one shows at the first mail.
    const none = await host({ login });
    expect(await why(createMailer(none.config).send(mail), none.config)).toBe(
      "The mail host wants a user name and a password. Give the mail user name and the mail password.",
    );
  });
  it("explains a host that switched off password sign-in (Microsoft), and never shows the password", () => {
    const fake = "Fake-Pass-123!x";
    const config = { host: "smtp-mail.outlook.com", port: 587, security: "starttls" as const, user: "me@hotmail.com" };
    const refused = Object.assign(new Error("Invalid login: 535 5.7.139 Authentication unsuccessful, basic authentication is disabled."), {
      code: "EAUTH",
      responseCode: 535,
      response: "535 5.7.139 Authentication unsuccessful, basic authentication is disabled. [AS4P195CA0030.EURP195.PROD.OUTLOOK.COM]",
      command: "AUTH PLAIN",
    });
    const problem = explainMailError(refused, config);
    expect(problem.reason).toContain("turned off sign-in with a password");
    expect(problem.reason).toContain("app password");
    expect(problem.detail).toContain("535");
    expect(JSON.stringify(problem)).not.toContain(fake);
    // An error that carries the password in its own text is not echoed by our sentence.
    const odd = Object.assign(new Error("failed"), { code: "EAUTH", command: "AUTH PLAIN", password: fake });
    expect(JSON.stringify(explainMailError(odd, config))).not.toContain(fake);
  });
  it("says when nothing answers, and when the name is not found", async () => {
    const { smtp, config } = await host({});
    await smtp.close();
    closers = [];
    expect(await why(checkMail(config), config)).toBe(
      `Nothing answers at 127.0.0.1, port ${smtp.port}. Check the host and the port (usually 587 for STARTTLS, 465 for TLS).`,
    );
    // No look-up of a real name here: a test must not wait for someone's name server.
    const unknown = Object.assign(new Error("getaddrinfo ENOTFOUND mail.example.invalid"), { code: "EDNS", command: "CONN" });
    expect(explainMailError(unknown, { ...config, host: "mail.example.invalid" }).reason).toBe(
      'The mail host "mail.example.invalid" was not found. Check the name for typing mistakes.',
    );
  });
  it("reads the usual timeouts by the port they happen on", () => {
    const late = Object.assign(new Error("Greeting never received"), { code: "ETIMEDOUT", command: "CONN" });
    const on = (port: number, security: MailConfig["security"]) =>
      explainMailError(late, { host: "smtp.example.com", port, security, user: null }).reason;
    expect(on(465, "starttls")).toMatch(/Port 465 usually wants TLS from the start: choose TLS/);
    expect(on(587, "tls")).toMatch(/This port may not start with TLS: choose STARTTLS/);
    expect(on(587, "starttls")).toMatch(/did not answer in time\. Check the host and the port, and that a firewall/);
    expect(explainMailError(null, { host: "h", port: 25, security: "auto", user: null })).toEqual({
      reason: "The mail host did not accept this.",
      detail: "No reason given.",
    });
  });
});
