import { useEffect, useState } from "react";
import { Actions, Body, ButtonLink, FilterChips, Notice, ScreenHeader, textsOf } from "@foodcost/ui";
import { api, errorText, TWO_STEP_SETUP } from "../api.ts";
import en from "../locales/en/twoStep.json";

const t = textsOf("admin", en);

interface Answer {
  twoStep: boolean;
  /** Whether the person looking has two-step sign-in themselves. */
  mine: boolean;
  /** Names of people who may enter the back office and have no two-step sign-in. */
  without: string[];
}

/** Security > Two-step sign-in: whether the back office asks for it, and who it would keep out. Owners and admins. */
export function TwoStepScreen() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => {
    api<Answer>("/kitchen/backoffice/two-step").then(setAnswer, (e) => setError(errorText(e)));
  }, []);
  async function choose(on: boolean) {
    if (!answer || on === answer.twoStep) return;
    setError(null);
    setSaved(null);
    try {
      const r = await api<{ twoStep: boolean }>("/kitchen/backoffice/two-step", { method: "PUT", body: { twoStep: on } });
      setAnswer({ ...answer, twoStep: r.twoStep });
      setSaved(r.twoStep ? t("twoStep.savedOn") : t("twoStep.savedOff"));
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      <ScreenHeader kicker={t("twoStep.backOffice")} title={t("twoStep.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {saved ? <Notice toast>{saved}</Notice> : null}
        <p className="fc-line__sub">{t("twoStep.intro")}</p>
        {answer ? (
          <>
            <p className="fc-line__label">{t("twoStep.ask")}</p>
            <FilterChips
              label={t("twoStep.ask")}
              value={answer.twoStep ? "on" : "off"}
              onChange={(v) => void choose(v === "on")}
              options={[
                { value: "on", label: t("twoStep.on") },
                { value: "off", label: t("twoStep.off") },
              ]}
            />
            <p className="fc-line__sub">{t("twoStep.hint")}</p>
            {answer.mine ? null : (
              <>
                <Notice>{t("twoStep.youFirst")}</Notice>
                <Actions>
                  <ButtonLink href={TWO_STEP_SETUP}>{t("twoStep.turnOnMine")}</ButtonLink>
                </Actions>
              </>
            )}
            <h2 className="fc-h2">{answer.twoStep ? t("twoStep.keptOut") : t("twoStep.wouldBeKeptOut")}</h2>
            {answer.without.length === 0 ? (
              <p>{t("twoStep.everyoneHasIt")}</p>
            ) : (
              <>
                <p className="fc-line__sub">{t("twoStep.withoutHint")}</p>
                <ul>
                  {answer.without.map((name, i) => (
                    <li key={`${name}-${i}`}>{name}</li>
                  ))}
                </ul>
              </>
            )}
          </>
        ) : null}
      </Body>
    </>
  );
}
