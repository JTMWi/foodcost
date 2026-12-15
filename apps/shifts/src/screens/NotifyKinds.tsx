import { useEffect, useState } from "react";
import { textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import { Check } from "../form.tsx";
import en from "../locales/en/notify.json";

const t = textsOf("shifts", en);
const KINDS = ["published", "timeoff", "swap"] as const;
type Kind = (typeof KINDS)[number];
type Channel = "push" | "mail";
type Choices = Record<Channel, Record<Kind, boolean>>;

/**
 * What a person wants to hear about, one tick box per kind, for the phone or for mail (ADR 0033, phase 1). The
 * choice is the person's, the same on every phone; a box that could not be saved goes back to what it was.
 */
export function NotifyKinds({ channel }: { channel: Channel }) {
  const [choices, setChoices] = useState<Choices | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    api<{ choices: Choices }>("/kitchen/push/choices").then(
      (r) => setChoices(r.choices),
      () => setChoices(null),
    );
  }, []);
  if (!choices) return null;
  const labels: Record<Kind, string> = {
    published: t("notify.published"),
    timeoff: t("notify.timeoff"),
    swap: t("notify.swap"),
  };
  async function choose(kind: Kind, on: boolean) {
    setSaid(null);
    try {
      const saved = await api<{ choices: Choices }>("/kitchen/push/choices", { method: "PUT", body: { [channel]: { [kind]: on } } });
      setChoices(saved.choices);
      setSaid(t("notify.saved"));
    } catch {
      setSaid(t("notify.notSaved"));
    }
  }
  return (
    <fieldset className="sh-kinds">
      <legend>{channel === "push" ? t("notify.pushAbout") : t("notify.mailAbout")}</legend>
      {KINDS.map((kind) => (
        <Check key={kind} label={labels[kind]} checked={choices[channel][kind]} onChange={(on) => void choose(kind, on)} />
      ))}
      {said ? (
        <p className="fc-muted" role="status">
          {said}
        </p>
      ) : null}
    </fieldset>
  );
}
