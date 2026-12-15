import { describe, expect, it } from "vitest";
import { mailAtStart } from "../src/mail-start.ts";

/* Mail settings never stop the start: nothing set is no mail, something wrong is no mail and one warning. */
describe("mail at start", () => {
  const start = (env: Record<string, string | undefined>) => {
    const warnings: string[] = [];
    const mailer = mailAtStart(env, (message) => warnings.push(message));
    return { mailer, warnings };
  };

  it("starts without mail and without a warning when nothing is set, or only empty lines", () => {
    expect(start({})).toEqual({ mailer: null, warnings: [] });
    const empty = { SMTP_HOST: "", SMTP_PORT: "", SMTP_SECURITY: "", SMTP_SECURE: "", SMTP_USER: "", SMTP_PASSWORD: "", SMTP_FROM: "" };
    expect(start(empty)).toEqual({ mailer: null, warnings: [] });
    // A sender address alone is not a mail host yet.
    expect(start({ SMTP_FROM: "noreply@example.com" })).toEqual({ mailer: null, warnings: [] });
  });

  it("starts without mail and says why when a host has no sender address", () => {
    for (const env of [{ SMTP_HOST: "smtp.example.com" }, { SMTP_HOST: "smtp.example.com", SMTP_FROM: "" }]) {
      const { mailer, warnings } = start(env);
      expect(mailer).toBeNull();
      expect(warnings).toEqual([
        "Mail is off: SMTP_FROM must be an address such as noreply@example.com, or Name <noreply@example.com>. The server starts without mail. Put it right in the back office under Server settings, or in .env, and restart.",
      ]);
    }
  });

  it("starts without mail when another value is wrong", () => {
    const base = { SMTP_HOST: "smtp.example.com", SMTP_FROM: "noreply@example.com" };
    for (const wrong of [{ SMTP_PORT: "abc" }, { SMTP_SECURITY: "ssl" }, { SMTP_FROM: "not an address" }]) {
      const { mailer, warnings } = start({ ...base, ...wrong });
      expect(mailer).toBeNull();
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toMatch(/^Mail is off: SMTP_/);
    }
  });

  it("gives a mailer when the settings are right", () => {
    const { mailer, warnings } = start({ SMTP_HOST: "smtp.example.com", SMTP_FROM: "Bistro <noreply@example.com>" });
    expect(mailer).not.toBeNull();
    expect(warnings).toEqual([]);
  });
});
