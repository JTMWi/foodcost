import { useEffect, useRef, useState, type FormEvent } from "react";
import { Actions, Button, Notice, TextField, textsOf } from "@foodcost/ui";
import { setPasswordAsker, signInAgainWith, type ReAuthHow } from "../api.ts";
import en from "../locales/en/passwordPrompt.json";

const t = textsOf("admin", en);

/**
 * "Type your password again": shown when an action needs it (backups, team changes, temporary passwords). One per app; api.ts opens it.
 */
export function PasswordPrompt() {
  const dialog = useRef<HTMLDialogElement>(null);
  const resolver = useRef<((v: string | null) => void) | null>(null);
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [how, setHow] = useState<ReAuthHow | null>(null);

  useEffect(() => {
    setPasswordAsker(
      (why, asked) =>
        new Promise((resolve) => {
          resolver.current = resolve;
          setProblem(why);
          setHow(asked);
          setPassword("");
          if (!dialog.current?.open) dialog.current?.showModal();
        }),
    );
    return () => setPasswordAsker(null);
  }, []);

  const finish = (value: string | null) => {
    dialog.current?.close();
    const r = resolver.current;
    resolver.current = null;
    r?.(value);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    finish(password);
  };

  const provider = how?.method === "provider" ? how.provider : null;
  const providerName = provider ? (provider === "google" ? "Google" : provider) : "";
  const again = async () => {
    if (!provider) return;
    try {
      await signInAgainWith(provider);
    } catch (e) {
      setProblem(e instanceof Error ? e.message : t("passwordPrompt.couldNotStart"));
    }
  };

  if (provider)
    return (
      <dialog
        ref={dialog}
        className="fc-ask"
        aria-labelledby="fc-ask-title"
        onCancel={(e) => {
          e.preventDefault();
          finish(null);
        }}
      >
        <div>
          <h2 id="fc-ask-title" className="fc-h2">
            {t("passwordPrompt.signInAgain", { provider: providerName })}
          </h2>
          <p className="fc-lead">{t("passwordPrompt.signInAgainWhy", { provider: providerName })}</p>
          {problem && <Notice tone="error">{problem}</Notice>}
          <Actions>
            <Button onClick={() => void again()}>{t("passwordPrompt.signInAgainButton", { provider: providerName })}</Button>
            <Button variant="secondary" onClick={() => finish(null)}>
              {t("passwordPrompt.cancel")}
            </Button>
          </Actions>
        </div>
      </dialog>
    );

  return (
    <dialog
      ref={dialog}
      className="fc-ask"
      aria-labelledby="fc-ask-title"
      onCancel={(e) => {
        e.preventDefault();
        finish(null);
      }}
    >
      <form onSubmit={submit}>
        <h2 id="fc-ask-title" className="fc-h2">
          {t("passwordPrompt.typeYourPasswordAgain")}
        </h2>
        <p className="fc-lead">{t("passwordPrompt.thisChangeMattersForTheWhole")}</p>
        {problem && <Notice tone="error">{problem}</Notice>}
        <TextField
          label={t("passwordPrompt.password")}
          type="password"
          value={password}
          onChange={setPassword}
          autoComplete="current-password"
          required
        />
        <Actions>
          <Button type="submit" disabled={!password}>
            {t("passwordPrompt.goOn")}
          </Button>
          <Button variant="secondary" onClick={() => finish(null)}>
            {t("passwordPrompt.cancel")}
          </Button>
        </Actions>
      </form>
    </dialog>
  );
}
