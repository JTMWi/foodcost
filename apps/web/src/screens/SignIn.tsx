import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, TextField } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";

/** First run (create the first account), sign-in, and the two-factor code step. */
export function SignIn({ firstRun, onDone }: { firstRun: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [needsCode, setNeedsCode] = useState(false);
  const [backup, setBackup] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (needsCode) {
        if (backup) await api("/auth/two-factor/verify-backup-code", { method: "POST", body: { code: code.trim() } });
        else await api("/auth/two-factor/verify-totp", { method: "POST", body: { code: code.replace(/\s/g, "") } });
        return onDone();
      }
      if (firstRun) {
        await api("/auth/sign-up/email", { method: "POST", body: { name: name.trim(), email: email.trim(), password } });
        return onDone();
      }
      const res = await api<{ twoFactorRedirect?: boolean }>("/auth/sign-in/email", {
        method: "POST",
        body: { email: email.trim(), password },
      });
      if (res.twoFactorRedirect) setNeedsCode(true);
      else onDone();
    } catch (err) {
      setError(
        needsCode && err instanceof ApiError && err.status === 401 && err.code !== "INVALID_TWO_FACTOR_COOKIE"
          ? backup
            ? "That backup code didn't work. Each code works once; try another."
            : "That code didn't match. Type the 6 numbers the app shows now."
          : needsCode && err instanceof ApiError && err.code === "INVALID_TWO_FACTOR_COOKIE"
            ? "This sign-in took too long. Reload the page and sign in again."
            : err instanceof ApiError && err.status === 401
              ? "That email and password don't match. Check them and try again."
              : err instanceof ApiError && err.status === 429
                ? /this account/.test(err.message)
                  ? err.message
                  : "Too many tries. Wait a minute, then try again."
                : err instanceof Error
                  ? err.message
                  : "Something went wrong. Try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker="Foodcost" title={needsCode ? "Enter your code" : firstRun ? "Set up Foodcost" : "Sign in"} />
      <Body>
        <form onSubmit={submit} noValidate>
          {firstRun && !needsCode ? (
            <p className="fc-lead">
              You're the first person here, so this account will own the place. You can invite your team afterwards.
            </p>
          ) : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {needsCode ? (
            backup ? (
              <TextField label="One of your backup codes" value={code} onChange={setCode} autoComplete="one-time-code" required />
            ) : (
              <TextField
                label="6-digit code from your authenticator app"
                value={code}
                onChange={setCode}
                inputMode="numeric"
                autoComplete="one-time-code"
                required
              />
            )
          ) : (
            <>
              {firstRun ? <TextField label="Your name" value={name} onChange={setName} autoComplete="name" required /> : null}
              <TextField label="Email" type="email" value={email} onChange={setEmail} autoComplete="email" inputMode="email" required />
              <TextField
                label="Password"
                type="password"
                value={password}
                onChange={setPassword}
                required
                autoComplete={firstRun ? "new-password" : "current-password"}
                {...(firstRun ? { hint: "At least 12 characters. A few random words work well." } : {})}
              />
            </>
          )}
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy ? "One moment…" : needsCode ? "Check code" : firstRun ? "Create my account" : "Sign in"}
            </Button>
            {needsCode ? (
              <Button
                variant="secondary"
                onClick={() => {
                  setBackup(!backup);
                  setCode("");
                  setError(null);
                }}
              >
                {backup ? "Use the app instead" : "Lost your phone? Use a backup code"}
              </Button>
            ) : null}
          </Actions>
        </form>
      </Body>
    </>
  );
}
