import { useState } from "react";
import { Actions, forgetStart, Body, Button, Line, Notice, productName, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, type Me } from "../api.ts";
import en from "../locales/en/noBusiness.json";

const t = textsOf("web", en);

/**
 * For someone who is signed in and belongs to no business (taken off every team, or invited and not joined yet). Only an owner makes a
 * business, so there is nothing to set up here: the page says whom to ask, and lets the person sign out or look again.
 */
export function NoBusiness({ me, onDone }: { me: Me; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function signOut() {
    setError(null);
    try {
      await api("/auth/sign-out", { method: "POST", body: {} });
      forgetStart();
      onDone();
    } catch {
      setError(t("noBusiness.signOutFailed"));
    }
  }
  return (
    <>
      <ScreenHeader kicker={productName()} title={t("noBusiness.title")} />
      <Body>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <p className="fc-lead">{t("noBusiness.lead")}</p>
        <p>{t("noBusiness.whatToDo")}</p>
        <Line label={t("noBusiness.signedInAs")} value={me.user.email} />
        <Actions>
          <Button onClick={() => void signOut()}>{t("noBusiness.signOut")}</Button>
          <Button variant="secondary" onClick={onDone}>
            {t("noBusiness.again")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
