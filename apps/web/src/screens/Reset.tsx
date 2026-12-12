import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import en from "../locales/en/reset.json";

const t = textsOf("web", en);

/** Opened from a reset link (#reset/<token>): the person chooses a new password, and signs in with it. */
export function Reset({ token }: { token: string }) {
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [errors, setErrors] = useState<{ password?: string; again?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const found: typeof errors = {};
    if (!password) found.password = t("reset.typeANewPassword");
    else if (password.length < 12) found.password = t("reset.atLeast12Characters", { value: password.length });
    if (!found.password && again !== password) found.again = t("reset.thePasswordsDifferType");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await api("/auth/reset-password", { method: "POST", body: { token, newPassword: password } });
      setDone(true);
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 429
          ? t("reset.tooManyTriesWaitAMinute")
          : err instanceof ApiError && err.status === 400 && /token/i.test(err.message)
            ? t("reset.thisLinkHasBeenUsedOr")
            : err instanceof Error
              ? err.message
              : t("reset.somethingWentWrongTryAgain"),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader title={done ? t("reset.passwordChanged") : t("reset.chooseANewPassword")} />
      <Body>
        {done ? (
          <>
            <p className="fc-lead">{t("reset.signInWithTheNewPassword")}</p>
            <Actions>
              <Button
                onClick={() => {
                  window.location.hash = "";
                  window.location.reload();
                }}
              >
                {t("reset.goToSignIn")}
              </Button>
            </Actions>
          </>
        ) : (
          <form onSubmit={submit} noValidate>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <TextField
              label={t("reset.newPassword")}
              type="password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              error={errors.password}
              hint={t("reset.atLeast12CharactersAFew")}
              required
            />
            <TextField
              label={t("reset.newPasswordAgain")}
              type="password"
              value={again}
              onChange={setAgain}
              autoComplete="new-password"
              error={errors.again}
              required
            />
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy ? t("reset.oneMoment") : t("reset.saveNewPassword")}
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}
