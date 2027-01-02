import { useEffect, useState } from "react";
import { FilterChips, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import { Check } from "../form.tsx";
import en from "../locales/en/notify.json";

const t = textsOf("shifts", en);
type Kind =
  | "published"
  | "timeoff"
  | "swap"
  | "asks"
  | "task"
  | "tasklate"
  | "notclocked"
  | "backup"
  | "orderdue"
  | "allergen"
  | "quote"
  | "news"
  | "foodsafety";
type Channel = "push" | "mail";
type Choices = Record<Channel, Partial<Record<Kind, boolean>>>;
/** `offered`: the kinds that make sense for this person, per way of telling (the server knows who plans and whether tasks are on). */
interface Answer {
  choices: Choices;
  offered: Record<Channel, Kind[]>;
  /** Minutes before a shift the person wants a reminder on the phone; 0 = none. */
  reminder: number;
}

/**
 * What a person wants to hear about, one tick box per kind, for the phone or for mail (ADR 0033, phase 1). The
 * choice is the person's, the same on every phone; a box that could not be saved goes back to what it was.
 */
export function NotifyKinds({ channel }: { channel: Channel }) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  useEffect(() => {
    api<Answer>("/kitchen/push/choices").then(setAnswer, () => setAnswer(null));
  }, []);
  if (!answer) return null;
  const { choices, offered } = answer;
  const labels: Record<Kind, string> = {
    published: t("notify.published"),
    timeoff: t("notify.timeoff"),
    swap: t("notify.swap"),
    asks: t("notify.asks"),
    task: t("notify.task"),
    tasklate: t("notify.tasklate"),
    notclocked: t("notify.notclocked"),
    backup: t("notify.backup"),
    orderdue: t("notify.orderdue"),
    allergen: t("notify.allergen"),
    quote: t("notify.quote"),
    foodsafety: t("notify.foodsafety"),
    news: t("notify.news"),
  };
  async function choose(kind: Kind, on: boolean) {
    setSaid(null);
    try {
      setAnswer(await api<Answer>("/kitchen/push/choices", { method: "PUT", body: { [channel]: { [kind]: on } } }));
      setSaid(t("notify.saved"));
    } catch {
      setSaid(t("notify.notSaved"));
    }
  }
  async function remind(minutes: number) {
    setSaid(null);
    try {
      setAnswer(await api<Answer>("/kitchen/push/choices", { method: "PUT", body: { reminder: minutes } }));
      setSaid(t("notify.saved"));
    } catch {
      setSaid(t("notify.notSaved"));
    }
  }
  return (
    <fieldset className="sh-kinds">
      <legend>{channel === "push" ? t("notify.pushAbout") : t("notify.mailAbout")}</legend>
      {offered[channel].map((kind) => (
        <Check key={kind} label={labels[kind]} checked={choices[channel][kind] !== false} onChange={(on) => void choose(kind, on)} />
      ))}
      {channel === "push" ? (
        <>
          <p className="fc-line__label">{t("notify.reminder")}</p>
          <FilterChips
            label={t("notify.reminder")}
            value={String(answer.reminder ?? 0)}
            onChange={(v) => void remind(Number(v))}
            options={[
              { value: "0", label: t("notify.reminderOff") },
              { value: "30", label: t("notify.reminder30") },
              { value: "60", label: t("notify.reminder60") },
              { value: "120", label: t("notify.reminder120") },
            ]}
          />
        </>
      ) : null}
      {said ? (
        <p className="fc-muted" role="status">
          {said}
        </p>
      ) : null}
    </fieldset>
  );
}
