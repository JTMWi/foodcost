import { useMemo, useState, type FormEvent } from "react";
import qrcode from "qrcode-generator";
import { Actions, Body, Button, Notice, ScreenHeader, TextField } from "@foodcost/ui";
import { api, ApiError, type Me } from "../api.ts";

/** Better Auth's codes in plain words; the field the message belongs to. */
function explain(err: unknown, passwordField = "current"): { field: string; message: string } {
  const code = err instanceof ApiError ? err.code : null;
  if (code === "INVALID_PASSWORD") return { field: passwordField, message: "That isn't your current password. Try again." };
  if (code === "PASSWORD_TOO_SHORT")
    return { field: "next", message: "Use at least 12 characters. A few words in a row is easy to remember." };
  if (code === "PASSWORD_TOO_LONG") return { field: "next", message: "Use at most 128 characters." };
  if (code === "PASSWORD_COMPROMISED")
    return { field: "next", message: "This password shows up in leaked password lists, so others could guess it. Choose another one." };
  if (code === "INVALID_CODE")
    return { field: "code", message: "That code didn't match. Check the app shows Foodcost and type the 6 numbers it shows now." };
  if (err instanceof ApiError && err.status === 429) return { field: "form", message: "Too many tries. Wait a minute, then try again." };
  return { field: "form", message: err instanceof Error ? err.message : "Something went wrong. Try again." };
}

/** You > Password: change it, and sign out every other phone and computer. */
export function PasswordScreen({ go }: { go: (path: string) => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const errs: Record<string, string> = {};
    if (!current) errs.current = "Type the password you use now.";
    if (next.length < 12) errs.next = "Use at least 12 characters. A few words in a row is easy to remember.";
    else if (next === current) errs.next = "Choose a password that's different from the current one.";
    if (!errs.next && again !== next) errs.again = "This doesn't match the new password. Type it again.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy(true);
    try {
      await api("/auth/change-password", {
        method: "POST",
        body: { currentPassword: current, newPassword: next, revokeOtherSessions: true },
      });
      setDone(true);
      setCurrent("");
      setNext("");
      setAgain("");
    } catch (err) {
      const { field, message } = explain(err);
      setErrors({ [field]: message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker="You" title="Change password" />
      <Body>
        {done ? (
          <>
            <Notice>
              Your password is changed. Other phones and computers signed in to your account are signed out; sign in there with the new
              password.
            </Notice>
            <Actions>
              <Button onClick={() => go("account")}>Done</Button>
            </Actions>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
            <TextField
              label="Current password"
              type="password"
              autoComplete="current-password"
              value={current}
              onChange={setCurrent}
              error={errors.current}
            />
            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={setNext}
              error={errors.next}
              hint="At least 12 characters"
            />
            <TextField
              label="New password again"
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={setAgain}
              error={errors.again}
            />
            <p className="fc-lead">Changing it signs you out on every other phone and computer.</p>
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy ? "Changing…" : "Change password"}
              </Button>
              <Button variant="secondary" onClick={() => go("account")}>
                Cancel
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}

/** The set-up link as a QR code, drawn as one SVG path (no inline styles, so the CSP allows it). */
function QrCode({ text }: { text: string }) {
  const { size, d } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    const n = qr.getModuleCount();
    let path = "";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + 4} ${r + 4}h1v1h-1z`;
    return { size: n + 8, d: path };
  }, [text]);
  return (
    <svg
      className="fc-qr"
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label="QR code to scan with your authenticator app"
      shapeRendering="crispEdges"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

function BackupCodes({ codes }: { codes: string[] }) {
  return (
    <div className="fc-callout">
      <p>
        <strong>Backup codes.</strong> If you lose your phone, each of these works once instead of a code from the app. Write them down or
        save them in your password manager now: they aren't shown again.
      </p>
      <ul className="fc-backup-codes">
        {codes.map((c) => (
          <li key={c} className="fc-code">
            {c}
          </li>
        ))}
      </ul>
      <Actions>
        <Button variant="secondary" onClick={() => void navigator.clipboard?.writeText(codes.join("\n"))}>
          Copy the codes
        </Button>
      </Actions>
    </div>
  );
}

type Step = { kind: "idle" } | { kind: "scan"; uri: string; codes: string[] } | { kind: "codes"; codes: string[]; title: string };

/** You > Two-step sign-in: turn it on with an authenticator app, make new backup codes, or turn it off. */
export function TwoStepScreen({ me, onChanged, go }: { me: Me; onChanged: () => void; go: (path: string) => void }) {
  const on = me.user.twoFactorEnabled;
  const [step, setStep] = useState<Step>({ kind: "idle" });
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const act = async (what: string, fn: () => Promise<void>) => {
    setBusy(what);
    setErrors({});
    setNotice(null);
    try {
      await fn();
    } catch (err) {
      const { field, message } = explain(err, "password");
      setErrors({ [field]: message });
    } finally {
      setBusy(null);
    }
  };
  const needPassword = () => {
    if (password) return false;
    setErrors({ password: "Type your password first." });
    return true;
  };
  const start = () => {
    if (!needPassword())
      void act("start", async () => {
        const r = await api<{ totpURI: string; backupCodes: string[] }>("/auth/two-factor/enable", { method: "POST", body: { password } });
        setPassword("");
        setStep({ kind: "scan", uri: r.totpURI, codes: r.backupCodes });
      });
  };
  const confirm = (e: FormEvent) => {
    e.preventDefault();
    if (step.kind !== "scan") return;
    const clean = code.replace(/\s/g, "");
    if (!/^\d{6}$/.test(clean)) return setErrors({ code: "Type the 6 numbers the app shows." });
    void act("confirm", async () => {
      await api("/auth/two-factor/verify-totp", { method: "POST", body: { code: clean } });
      setCode("");
      setStep({ kind: "codes", codes: step.codes, title: "Two-step sign-in is on" });
      onChanged();
    });
  };
  const newCodes = () => {
    if (!needPassword())
      void act("codes", async () => {
        const r = await api<{ backupCodes: string[] }>("/auth/two-factor/generate-backup-codes", { method: "POST", body: { password } });
        setPassword("");
        setStep({ kind: "codes", codes: r.backupCodes, title: "New backup codes" });
      });
  };
  const turnOff = () => {
    if (!needPassword())
      void act("off", async () => {
        await api("/auth/two-factor/disable", { method: "POST", body: { password } });
        setPassword("");
        setNotice("Two-step sign-in is off. Signing in now needs only your password.");
        onChanged();
      });
  };

  const secret = step.kind === "scan" ? (new URL(step.uri).searchParams.get("secret") ?? "") : "";
  return (
    <>
      <ScreenHeader kicker="You" title="Two-step sign-in" />
      <Body>
        {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
        {notice ? <Notice>{notice}</Notice> : null}
        {step.kind === "scan" ? (
          <form onSubmit={confirm} noValidate>
            <p className="fc-lead">
              1. Open an authenticator app on your phone (for example Google Authenticator, Microsoft Authenticator, 1Password or Bitwarden)
              and scan this code.
            </p>
            <QrCode text={step.uri} />
            <p className="fc-line__sub">Can't scan? Add an account in the app by hand with this key:</p>
            <p className="fc-code fc-code--wrap">{secret.replace(/(.{4})/g, "$1 ").trim()}</p>
            <p className="fc-lead">2. Type the 6 numbers the app now shows for Foodcost.</p>
            <TextField
              label="Code from the app"
              value={code}
              onChange={setCode}
              inputMode="numeric"
              autoComplete="one-time-code"
              error={errors.code}
            />
            <Actions>
              <Button type="submit" disabled={busy !== null}>
                {busy === "confirm" ? "Checking…" : "Turn on two-step sign-in"}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setStep({ kind: "idle" });
                  setCode("");
                }}
              >
                Cancel
              </Button>
            </Actions>
          </form>
        ) : step.kind === "codes" ? (
          <>
            <Notice>{step.title}. From now on, signing in asks for a code from the app after your password.</Notice>
            <BackupCodes codes={step.codes} />
            <Actions>
              <Button
                onClick={() => {
                  setStep({ kind: "idle" });
                  go("account");
                }}
              >
                I've saved them
              </Button>
            </Actions>
          </>
        ) : (
          <>
            <p className="fc-lead">
              {on
                ? "Two-step sign-in is on: after your password, signing in asks for a code from your authenticator app."
                : "With two-step sign-in, someone who learns your password still can't get in without your phone. It protects prices, staff data and backups."}
            </p>
            <TextField
              label="Your password"
              type="password"
              autoComplete="current-password"
              value={password}
              onChange={setPassword}
              error={errors.password}
              hint="Needed to change two-step sign-in"
            />
            <Actions>
              {on ? (
                <>
                  <Button variant="secondary" disabled={busy !== null} onClick={newCodes}>
                    {busy === "codes" ? "Making codes…" : "Make new backup codes"}
                  </Button>
                  <Button variant="secondary" disabled={busy !== null} onClick={turnOff}>
                    {busy === "off" ? "Turning off…" : "Turn off two-step sign-in"}
                  </Button>
                </>
              ) : (
                <Button disabled={busy !== null} onClick={start}>
                  {busy === "start" ? "Starting…" : "Set up two-step sign-in"}
                </Button>
              )}
              <Button variant="secondary" onClick={() => go("account")}>
                Back
              </Button>
            </Actions>
          </>
        )}
      </Body>
    </>
  );
}
