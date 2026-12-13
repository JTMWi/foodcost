import { afterEach, describe, expect, it } from "vitest";
import { createMailer, isAddress, mailConfigOf, oneLine } from "../src/index.ts";
import { fakeSmtp } from "./fake-smtp.ts";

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
      secure: false,
      user: null,
      password: null,
      from: "noreply@example.com",
    });
    expect(
      mailConfigOf({ SMTP_HOST: "m", SMTP_SECURE: "true", SMTP_FROM: "Bistro <a@b.co>", SMTP_USER: "u", SMTP_PASSWORD: "p" }),
    ).toMatchObject({
      port: 465,
      secure: true,
      user: "u",
      password: "p",
    });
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
      secure: false,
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
    const mailer = createMailer({ host: "127.0.0.1", port: smtp.port, secure: false, user: null, password: null, from: "a@b.co" });
    await expect(mailer.send({ to: "nobody", subject: "x", text: "x" })).rejects.toThrow("not an email address");
    await expect(mailer.send({ to: "ann@example.com", subject: "x", text: "x" })).rejects.toThrow(/try again later/);
    await mailer.send({ to: "ann@example.com", subject: "x", text: "x" });
    expect(smtp.mails).toHaveLength(1);
  });
  it("fails clearly when nothing listens", async () => {
    const smtp = await fakeSmtp();
    const port = smtp.port;
    await smtp.close();
    const mailer = createMailer({ host: "127.0.0.1", port, secure: false, user: null, password: null, from: "a@b.co" });
    await expect(mailer.send({ to: "ann@example.com", subject: "x", text: "x" })).rejects.toThrow();
  });
});
