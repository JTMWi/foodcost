import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, ScreenHeader, SelectField, TextAreaField, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf, type PeopleList, type Person, type Site } from "../api.ts";
import type { Company } from "../App.tsx";
import { dateName } from "../days.ts";
import { Check } from "../form.tsx";
import en from "../locales/en/tasks.json";

const t = textsOf("shifts", en);

interface Part {
  from: number;
  to: number;
  title: string;
  steps: string[];
  handsOnMin: number;
  minutes: number | null;
  restAfter: number;
  day?: string;
  start?: string;
}
interface Plan {
  name: string;
  steps: string[];
  parts: Part[];
}

/**
 * A recipe planned over time (ADR 0022, stage 3): it falls into parts at every step that rests, and at any step the
 * person splits after. Each part is a task for someone, starting after the one before and its rest.
 */
export function RecipePlan({
  recipeId,
  day,
  company,
  go,
}: {
  recipeId: string;
  day: string;
  company: Company;
  go: (path: string) => void;
}) {
  const [on, setOn] = useState(day);
  const [start, setStart] = useState("08:00");
  const [siteId, setSiteId] = useState("");
  const [sites, setSites] = useState<Site[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [split, setSplit] = useState<number[]>([]);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [staff, setStaff] = useState<string[]>([]);
  const [notes, setNotes] = useState<string[]>([]);
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<Site[]>("/kitchen/sites"), api<PeopleList>("/kitchen/people")]).then(
      ([s, p]) => {
        setSites(s);
        setSiteId((now) => now || s[0]?.id || "");
        setPeople(p.people);
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, []);
  // The plan is asked for again whenever the day, the time or the splits change, so the starts shown are the server's.
  useEffect(() => {
    const q = new URLSearchParams({ day: on, start, split: split.join(",") });
    api<Plan>(`/kitchen/tasks/recipes/${recipeId}/plan?${q.toString()}`).then(
      (p) => {
        setPlan(p);
        setProblem(null);
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [recipeId, on, start, split]);

  const toggle = (step: number, yes: boolean) =>
    setSplit((now) => (yes ? [...now, step].sort((a, b) => a - b) : now.filter((x) => x !== step)));
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  async function save() {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/kitchen/tasks/recipes/${recipeId}/plan`, {
        method: "POST",
        body: {
          siteId,
          day: on,
          start,
          split,
          staff: plan?.parts.map((_, i) => staff[i] || null),
          notes: plan?.parts.map((_, i) => notes[i] ?? ""),
        },
      });
      go(`tasks/${on}`);
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  // A step that rests ends a part by itself; only the others can be split after, and never the last one.
  const restsAfter = (i: number) => plan?.parts.some((p) => p.to === i && p.restAfter > 0) ?? false;

  return (
    <>
      <ScreenHeader kicker={company.name} title={plan ? t("tasks.planTitle", { name: plan.name }) : t("tasks.planTitleLoading")} />
      <Body>
        {problem && !problem.field ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        <p className="fc-muted">{t("tasks.planHint")}</p>
        <TextField label={t("tasks.giveDay")} type="date" value={on} onChange={setOn} error={at("day")} />
        <TextField label={t("tasks.planStart")} type="time" value={start} onChange={setStart} error={at("start")} />
        {sites.length > 1 ? (
          <SelectField
            label={t("tasks.giveSite")}
            value={siteId}
            onChange={setSiteId}
            options={sites.map((s) => ({ value: s.id, label: s.name }))}
            error={at("siteId")}
          />
        ) : null}
        {plan ? (
          <>
            <h2 className="fc-h2">{t("tasks.planSplit")}</h2>
            <p className="fc-muted">
              {plan.parts.some((p) => p.restAfter > 0) ? t("tasks.planSplitHintRest") : t("tasks.planSplitHintNone")}
            </p>
            {plan.steps
              .slice(0, -1)
              .map((text, i) =>
                restsAfter(i) ? null : (
                  <Check
                    key={i}
                    label={t("tasks.planSplitAfter", { n: i + 1, text })}
                    checked={split.includes(i + 1)}
                    onChange={(yes) => toggle(i + 1, yes)}
                  />
                ),
              )}
            <h2 className="fc-h2">{t("tasks.planParts", { count: plan.parts.length })}</h2>
            {plan.parts.map((p, i) => (
              <section key={p.from} className="fc-card">
                <h3 className="fc-h3">{p.title}</h3>
                <p className="fc-muted">
                  {t("tasks.planPartLine", {
                    day: p.day ? dateName(p.day) : "",
                    start: p.start ?? "",
                    minutes: p.minutes ?? 0,
                    steps: p.steps.length,
                  })}
                  {p.restAfter > 0 ? ` ${t("tasks.planThenRests", { rest: p.restAfter })}` : ""}
                </p>
                <SelectField
                  label={t("tasks.planWho", { n: i + 1 })}
                  value={staff[i] ?? ""}
                  onChange={(v) => setStaff((now) => Object.assign([...now], { [i]: v }))}
                  options={[{ value: "", label: t("tasks.giveOpen") }, ...people.map((x) => ({ value: x.id, label: x.name }))]}
                />
                <TextAreaField
                  label={t("tasks.planNote", { n: i + 1 })}
                  value={notes[i] ?? ""}
                  onChange={(v) => setNotes((now) => Object.assign([...now], { [i]: v }))}
                />
              </section>
            ))}
          </>
        ) : null}
        <Actions>
          <Button disabled={busy || !plan} onClick={() => void save()}>
            {t("tasks.planSave")}
          </Button>
          <Button variant="secondary" onClick={() => go("tasks/library")}>
            {t("tasks.planCancel")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
