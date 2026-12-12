import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, TextField, productName, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/signIn.json";

const t = textsOf("web", en);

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
  const [fields, setFields] = useState<{ name?: string; email?: string; password?: string; code?: string }>({});

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found: typeof fields = {};
    if (needsCode) {
      if (!code.trim()) found.code = backup ? t("signIn.typeABackupCode") : t("signIn.typeTheCode");
    } else {
      if (firstRun && !name.trim()) found.name = t("signIn.typeYourName");
      if (!email.trim()) found.email = t("signIn.typeYourEmail");
      else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) found.email = t("signIn.thatEmailLooksWrong");
      if (!password) found.password = t("signIn.typeYourPassword");
      else if (firstRun && password.length < 12) found.password = t("signIn.atLeast12CharactersFew", { value: password.length });
    }
    setFields(found);
    if (Object.keys(found).length > 0) return;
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
            ? t("signIn.thatBackupCodeDidnTWork")
            : t("signIn.thatCodeDidnTMatchType")
          : needsCode && err instanceof ApiError && err.code === "INVALID_TWO_FACTOR_COOKIE"
            ? t("signIn.thisSignInTookTooLong")
            : err instanceof ApiError && err.status === 401
              ? t("signIn.thatEmailAndPasswordDonT")
              : err instanceof ApiError && err.status === 429
                ? /this account/.test(err.message)
                  ? err.message
                  : t("signIn.tooManyTriesWaitAMinute")
                : err instanceof Error
                  ? err.message
                  : t("signIn.somethingWentWrongTryAgain"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader
        kicker={productName()}
        title={
          needsCode ? t("signIn.enterYourCode") : firstRun ? t("signIn.setUpFoodcost", { product: productName() }) : t("signIn.signIn")
        }
      />
      <Body>
        <form onSubmit={submit} noValidate>
          {firstRun && !needsCode ? <p className="fc-lead">{t("signIn.youReTheFirstPersonHere")}</p> : null}
          {error ? <Notice tone="error">{error}</Notice> : null}
          {needsCode ? (
            backup ? (
              <TextField
                label={t("signIn.oneOfYourBackupCodes")}
                value={code}
                onChange={setCode}
                autoComplete="one-time-code"
                error={fields.code}
                required
              />
            ) : (
              <TextField
                label={t("signIn.6DigitCodeFromYourAuthenticator")}
                value={code}
                onChange={setCode}
                inputMode="numeric"
                autoComplete="one-time-code"
                error={fields.code}
                required
              />
            )
          ) : (
            <>
              {firstRun ? (
                <TextField label={t("signIn.yourName")} value={name} onChange={setName} autoComplete="name" error={fields.name} required />
              ) : null}
              <TextField
                label={t("signIn.email")}
                type="email"
                value={email}
                onChange={setEmail}
                error={fields.email}
                autoComplete="email"
                inputMode="email"
                required
              />
              <TextField
                label={t("signIn.password")}
                type="password"
                value={password}
                onChange={setPassword}
                error={fields.password}
                required
                autoComplete={firstRun ? "new-password" : "current-password"}
                {...(firstRun && !fields.password ? { hint: t("signIn.atLeast12CharactersAFew") } : {})}
              />
            </>
          )}
          <Actions>
            <Button type="submit" disabled={busy}>
              {busy
                ? t("signIn.oneMoment")
                : needsCode
                  ? t("signIn.checkCode")
                  : firstRun
                    ? t("signIn.createMyAccount")
                    : t("signIn.signIn")}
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
                {backup ? t("signIn.useTheAppInstead") : t("signIn.lostYourPhoneUseABackup")}
              </Button>
            ) : null}
          </Actions>
        </form>
      </Body>
    </>
  );
}
