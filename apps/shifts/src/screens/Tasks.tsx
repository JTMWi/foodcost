import { useCallback, useEffect, useState } from "react";
import {
  EmptyState,
  departmentName,
  Actions,
  Body,
  Button,
  LinkLine,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
} from "@foodcost/ui";
import { api, problemOf, plansRoster, type PeopleList, type Person } from "../api.ts";
import type { Company } from "../App.tsx";
import { addDays, dateName, dayName, today } from "../days.ts";
import { Check, TwoTap } from "../form.tsx";
import {
  clock,
  loadHideLower,
  mediaSrc,
  saveHideLower,
  shownTasks,
  type DayAnswer,
  type Department,
  type Given,
  type Level,
} from "../tasks.ts";
import en from "../locales/en/tasks.json";

const t = textsOf("shifts", en);

export const levelName = (level: Level): string =>
  ({
    staff: t("tasks.level_staff"),
    cook: t("tasks.level_cook"),
    chef: t("tasks.level_chef"),
    manager: t("tasks.level_manager"),
    owner: t("tasks.level_owner"),
  })[level];

/** Who a task is for: a person, a department, both, or anyone at its level. */
const whoOf = (g: Given) =>
  g.staffName && g.departmentName
    ? t("tasks.forWhoAndDepartment", { name: g.staffName, department: g.departmentName })
    : g.staffName
      ? t("tasks.forWho", { name: g.staffName })
      : g.departmentName
        ? t("tasks.forDepartment", { department: g.departmentName })
        : t("tasks.forWhoOpen");
const aboutOf = (g: Given) =>
  [whoOf(g), g.startMin != null ? clock(g.startMin) : null, g.minutes ? t("tasks.minutes", { count: g.minutes }) : null]
    .filter(Boolean)
    .join(" · ");
const progressOf = (g: Given) =>
  g.completedAt != null
    ? t("tasks.completed")
    : g.steps.length === 0
      ? t("tasks.noSteps")
      : t("tasks.stepsDone", { done: g.steps.filter((s) => s.done).length, total: g.steps.length });

/** Every task of a day for the people who may see it: their own first, then the others of their level and below. */
export function TasksDay({ company, day, go }: { company: Company; day: string; go: (path: string) => void }) {
  const [data, setData] = useState<DayAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [hideLower, setHideLower] = useState(loadHideLower);
  const plans = plansRoster(company.role);

  const load = useCallback(async () => {
    try {
      setData(await api<DayAnswer>(`/kitchen/tasks/day?from=${day}&to=${day}`));
      setError(null);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [day]);
  useEffect(() => {
    void load();
  }, [load]);

  const header = (
    <ScreenHeader
      kicker={company.name}
      title={t("tasks.tasks")}
      actionMenu={
        plans ? (
          <>
            <Button onClick={() => go(`tasks/give/${day}`)}>{t("tasks.giveATask")}</Button>
            <Button variant="secondary" onClick={() => go("tasks/library")}>
              {t("tasks.library")}
            </Button>
            <Button variant="secondary" onClick={() => go("tasks/repeats")}>
              {t("tasks.repeating")}
            </Button>
          </>
        ) : undefined
      }
    />
  );
  const shown = data ? shownTasks(data.tasks, data.me.level, hideLower) : [];
  const line = (g: Given) => (
    <LinkLine
      key={g.id}
      href={`#tasks/task/${g.id}`}
      label={g.title}
      sub={aboutOf(g)}
      value={progressOf(g)}
      status={g.completedAt != null ? "good" : undefined}
    />
  );
  const mine = shown.filter((g) => g.mine);
  const others = shown.filter((g) => !g.mine);
  return (
    <>
      {header}
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        <h2 className="fc-h2">{`${dayName(day)}, ${dateName(day)}`}</h2>
        <Actions>
          <Button variant="secondary" onClick={() => go(`tasks/${addDays(day, -1)}`)}>
            {t("tasks.previousDay")}
          </Button>
          <Button variant="secondary" onClick={() => go(`tasks/${today()}`)}>
            {t("tasks.today")}
          </Button>
          <Button variant="secondary" onClick={() => go(`tasks/${addDays(day, 1)}`)}>
            {t("tasks.nextDay")}
          </Button>
        </Actions>
        <TextField label={t("tasks.day")} type="date" value={day} onChange={(v) => v && go(`tasks/${v}`)} />
        {!data ? (
          error ? null : (
            <p>{t("tasks.loading")}</p>
          )
        ) : (
          <>
            {data.me.level !== "staff" ? (
              <Check
                label={t("tasks.hideLower")}
                hint={t("tasks.hideLowerHint")}
                checked={hideLower}
                onChange={(on) => {
                  setHideLower(on);
                  saveHideLower(on);
                }}
              />
            ) : null}
            {shown.length === 0 ? <EmptyState>{t("tasks.noTasks")}</EmptyState> : null}
            {mine.length > 0 ? <h2 className="fc-h2">{t("tasks.yours")}</h2> : null}
            {mine.map(line)}
            {others.length > 0 ? <h2 className="fc-h2">{t("tasks.everyoneElse")}</h2> : null}
            {others.map(line)}
          </>
        )}
      </Body>
    </>
  );
}

/** For planners, on a task that is not finished: who it is for (a person, a department, both or neither) and when it starts. */
function WhoFor({ task, onSaved }: { task: Given; onSaved: (task: Given) => void }) {
  const [base, setBase] = useState<{ people: Person[]; departments: Department[] } | null>(null);
  const [staffId, setStaffId] = useState(task.staffId ?? "");
  const [department, setDepartment] = useState(task.department ?? "");
  const [start, setStart] = useState(task.startMin != null ? clock(task.startMin) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api<PeopleList>("/kitchen/people"), api<{ departments: Department[] }>("/kitchen/tasks/departments")]).then(
      ([people, d]) => setBase({ people: people.people, departments: d.departments }),
      () => setBase(null),
    );
  }, []);
  if (!base) return null;
  async function save() {
    setBusy(true);
    setError(null);
    try {
      await api(`/kitchen/tasks/assignments/${task.id}`, {
        method: "PUT",
        // A task on a shift goes to whoever has the shift, so its person is not sent.
        body: { ...(task.shiftId ? {} : { staffId }), department, start },
      });
      onSaved((await api<{ task: Given }>(`/kitchen/tasks/assignments/${task.id}`)).task);
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h2 className="fc-h2">{t("tasks.whoFor")}</h2>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {task.shiftId ? null : (
        <SelectField
          label={t("tasks.giveWho")}
          value={staffId}
          onChange={setStaffId}
          options={[{ value: "", label: t("tasks.giveOpen") }, ...base.people.map((p) => ({ value: p.id, label: p.name }))]}
        />
      )}
      <SelectField
        label={t("tasks.giveDepartment")}
        value={department}
        onChange={setDepartment}
        options={[
          { value: "", label: t("tasks.noDepartment") },
          ...base.departments.map((d) => ({ value: d.id, label: departmentName(d) })),
        ]}
      />
      <TextField label={t("tasks.giveStart")} type="time" value={start} onChange={setStart} />
      <Actions>
        <Button variant="secondary" disabled={busy} onClick={() => void save()}>
          {t("tasks.saveWhoFor")}
        </Button>
      </Actions>
    </>
  );
}

/** One task given for a day: its instructions and pictures, the steps to tick and the button that completes it. */
export function TaskDetail({ id, company, go }: { id: string; company: Company; go: (path: string) => void }) {
  const [task, setTask] = useState<Given | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const plans = plansRoster(company.role);

  useEffect(() => {
    api<{ task: Given }>(`/kitchen/tasks/assignments/${id}`).then(
      (r) => setTask(r.task),
      (e: unknown) => setError(problemOf(e).message),
    );
  }, [id]);

  async function run(send: () => Promise<{ task: Given } | null>) {
    setBusy(true);
    setError(null);
    try {
      const r = await send();
      if (r) setTask(r.task);
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const back = (day?: string) => go(day ? `tasks/${day}` : "tasks");
  const header = <ScreenHeader kicker={company.name} title={task?.title ?? t("tasks.tasks")} />;
  if (!task)
    return (
      <>
        {header}
        <Body>
          {error ? (
            <Notice tone="error" toast>
              {error}
            </Notice>
          ) : (
            <p>{t("tasks.loading")}</p>
          )}
          <Actions>
            <Button variant="secondary" onClick={() => back()}>
              {t("tasks.back")}
            </Button>
          </Actions>
        </Body>
      </>
    );
  const done = task.completedAt != null;
  return (
    <>
      {header}
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <p className="fc-muted">
          {[
            t(task.startMin != null ? "tasks.when" : "tasks.whenNoTime", {
              day: dayName(task.day),
              time: task.startMin != null ? clock(task.startMin) : "",
            }),
            whoOf(task),
            task.minutes ? t("tasks.minutes", { count: task.minutes }) : null,
            t("tasks.level", { level: levelName(task.level) }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {task.note ? <p>{task.note}</p> : null}
        {task.instructions ? (
          <>
            <h2 className="fc-h2">{t("tasks.instructions")}</h2>
            <p className="sh-pre">{task.instructions}</p>
          </>
        ) : null}
        {task.media.map((m) =>
          m.kind === "video" ? (
            <video key={m.id} className="sh-media" src={mediaSrc(m.id)} controls preload="metadata" aria-label={m.name} />
          ) : (
            <img key={m.id} className="sh-media" src={mediaSrc(m.id)} alt={m.name} />
          ),
        )}
        <h2 className="fc-h2">{t("tasks.steps")}</h2>
        {task.steps.length === 0 ? (
          <p className="fc-muted">{t("tasks.noStepsHint")}</p>
        ) : (
          <p className="fc-muted">{t("tasks.stepsHint")}</p>
        )}
        {task.steps.map((s) => (
          <Check
            key={s.id}
            label={s.text}
            checked={s.done}
            disabled={busy || done || !task.canTick}
            onChange={(on) =>
              void run(() => api<{ task: Given }>(`/kitchen/tasks/assignments/${id}/steps/${s.id}`, { method: "PUT", body: { done: on } }))
            }
          />
        ))}
        {done ? (
          <Notice>{t("tasks.doneOn")}</Notice>
        ) : (
          <>
            <Button
              disabled={busy || !task.canComplete}
              onClick={() =>
                void run(
                  async () => (
                    setSaid(null),
                    api<{ task: Given }>(`/kitchen/tasks/assignments/${id}/complete`, { method: "POST", body: {} })
                  ),
                )
              }
            >
              {t("tasks.complete")}
            </Button>
            {!task.canComplete ? (
              <p className="fc-muted">{task.canTick ? t("tasks.completeHintWaiting") : t("tasks.completeHintNotYours")}</p>
            ) : null}
          </>
        )}
        {plans && !done ? <WhoFor task={task} onSaved={setTask} /> : null}
        <Actions>
          <Button variant="secondary" onClick={() => back(task.day)}>
            {t("tasks.back")}
          </Button>
          {plans ? (
            <TwoTap
              again={t("tasks.yesTakeOff")}
              onConfirm={() =>
                void run(async () => {
                  await api(`/kitchen/tasks/assignments/${id}`, { method: "DELETE" });
                  back(task.day);
                  return null;
                })
              }
            >
              {t("tasks.takeOff")}
            </TwoTap>
          ) : null}
        </Actions>
      </Body>
    </>
  );
}
