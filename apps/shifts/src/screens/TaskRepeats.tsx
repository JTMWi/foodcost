import { useCallback, useEffect, useState, type FormEvent } from "react";
import { EmptyState, Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf, type Site } from "../api.ts";
import type { Company } from "../App.tsx";
import { Check, TwoTap } from "../form.tsx";
import { clock, type Department, type TaskView } from "../tasks.ts";
import { dayName } from "../days.ts";
import en from "../locales/en/tasks.json";

const t = textsOf("shifts", en);

const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type Weekday = (typeof WEEKDAYS)[number];
type Kind = "daily" | "weekly" | "monthly";
interface Rule {
  id: string;
  taskId: string;
  taskTitle: string;
  taskArchived: boolean;
  siteId: string;
  department: string | null;
  startMin: number | null;
  repeat: Kind;
  weekdays: Weekday[];
  monthDay: number | null;
  startsOn: string;
  until: string | null;
}
const weekdayName = (d: Weekday) =>
  ({
    mon: t("tasks.repeatDay_mon"),
    tue: t("tasks.repeatDay_tue"),
    wed: t("tasks.repeatDay_wed"),
    thu: t("tasks.repeatDay_thu"),
    fri: t("tasks.repeatDay_fri"),
    sat: t("tasks.repeatDay_sat"),
    sun: t("tasks.repeatDay_sun"),
  })[d];

/** How often a rule makes its task, in words. */
function whenText(r: Rule): string {
  const time = r.startMin != null ? ` · ${clock(r.startMin)}` : "";
  if (r.repeat === "daily") return `${t("tasks.repeatEveryDay")}${time}`;
  if (r.repeat === "weekly") return `${r.weekdays.map(weekdayName).join(", ")}${time}`;
  return `${t("tasks.repeatMonthDay", { day: r.monthDay ?? 1 })}${time}`;
}

/** The tasks that come back by themselves: opening, closing and cleaning lists. Each rule makes the day's task for its site. */
export function TaskRepeats({ company, go }: { company: Company; go: (path: string) => void }) {
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [base, setBase] = useState<{ tasks: TaskView[]; sites: Site[] } | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const [r, lib, sites] = await Promise.all([
        api<{ repeats: Rule[] }>("/kitchen/tasks/repeats"),
        api<{ tasks: TaskView[] }>("/kitchen/tasks/library"),
        api<Site[]>("/kitchen/sites"),
      ]);
      setRules(r.repeats);
      setBase({ tasks: lib.tasks, sites });
      api<{ departments: Department[] }>("/kitchen/tasks/departments").then(
        (d) => setDepartments(d.departments),
        () => setDepartments([]),
      );
      setError(null);
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const siteName = (id: string) => base?.sites.find((s) => s.id === id)?.name ?? "";
  const departmentName = (id: string | null) => departments.find((d) => d.id === id)?.name ?? null;
  const editingRule = editing && editing !== "new" ? (rules?.find((r) => r.id === editing) ?? null) : null;
  return (
    <>
      <ScreenHeader
        kicker={company.name}
        title={t("tasks.repeating")}
        actionMenu={
          <>
            {editing ? null : <Button onClick={() => setEditing("new")}>{t("tasks.repeatNew")}</Button>}
            <Button variant="secondary" onClick={() => go("tasks")}>
              {t("tasks.back")}
            </Button>
          </>
        }
      />
      <Body>
        <p className="fc-muted">{t("tasks.repeatingSub")}</p>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {editing && base ? (
          <RuleForm
            key={editing}
            rule={editingRule}
            base={base}
            departments={departments}
            onDone={() => {
              setEditing(null);
              void load();
            }}
            onCancel={() => setEditing(null)}
          />
        ) : null}
        {rules === null ? error ? null : <p>{t("tasks.loading")}</p> : null}
        {rules?.length === 0 && !editing ? <EmptyState>{t("tasks.repeatNone")}</EmptyState> : null}
        {rules?.map((r) => (
          <div key={r.id} className="fc-line">
            <p>
              <strong>{r.taskTitle}</strong>
              <span className="fc-block fc-muted">
                {[
                  whenText(r),
                  (base?.sites.length ?? 0) > 1 ? siteName(r.siteId) : null,
                  departmentName(r.department),
                  r.taskArchived ? t("tasks.repeatArchived") : null,
                  r.until ? t("tasks.repeatUntilOn", { day: dayName(r.until) }) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </p>
            <Actions>
              <Button variant="secondary" onClick={() => setEditing(r.id)}>
                {t("tasks.repeatChange", { title: r.taskTitle })}
              </Button>
              <TwoTap
                again={t("tasks.repeatYesRemove", { title: r.taskTitle })}
                onConfirm={() =>
                  void api(`/kitchen/tasks/repeats/${r.id}`, { method: "DELETE" }).then(load, (e: unknown) =>
                    setError(problemOf(e).message),
                  )
                }
              >
                {t("tasks.repeatRemove", { title: r.taskTitle })}
              </TwoTap>
            </Actions>
          </div>
        ))}
      </Body>
    </>
  );
}

function RuleForm({
  rule,
  base,
  departments,
  onDone,
  onCancel,
}: {
  rule: Rule | null;
  base: { tasks: TaskView[]; sites: Site[] };
  departments: Department[];
  onDone: () => void;
  onCancel: () => void;
}) {
  const [taskId, setTaskId] = useState(rule?.taskId ?? "");
  const [siteId, setSiteId] = useState(rule?.siteId ?? base.sites[0]?.id ?? "");
  const [repeat, setRepeat] = useState<Kind>(rule?.repeat ?? "daily");
  const [weekdays, setWeekdays] = useState<Weekday[]>(rule?.weekdays ?? []);
  const [monthDay, setMonthDay] = useState(rule?.monthDay != null ? String(rule.monthDay) : "1");
  const [start, setStart] = useState(rule?.startMin != null ? clock(rule.startMin) : "");
  const [department, setDepartment] = useState(rule?.department ?? "");
  const [startsOn, setStartsOn] = useState(rule?.startsOn ?? "");
  const [until, setUntil] = useState(rule?.until ?? "");
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    const body = {
      taskId,
      siteId,
      repeat,
      ...(repeat === "weekly" ? { weekdays } : {}),
      ...(repeat === "monthly" ? { monthDay: Number(monthDay) } : {}),
      start: start || null,
      department: department || null,
      startsOn: startsOn || null,
      until: until || null,
    };
    try {
      await api(rule ? `/kitchen/tasks/repeats/${rule.id}` : "/kitchen/tasks/repeats", { method: rule ? "PUT" : "POST", body });
      onDone();
    } catch (e2) {
      setProblem(problemOf(e2));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void save(e)} noValidate>
      {problem && !problem.field ? (
        <Notice tone="error" toast>
          {problem.message}
        </Notice>
      ) : null}
      <SelectField
        label={t("tasks.pickTask")}
        value={taskId}
        onChange={setTaskId}
        options={[{ value: "", label: t("tasks.pickTaskNone") }, ...base.tasks.map((x) => ({ value: x.id, label: x.title }))]}
        error={at("taskId")}
      />
      {base.sites.length > 1 ? (
        <SelectField
          label={t("tasks.giveSite")}
          value={siteId}
          onChange={setSiteId}
          options={base.sites.map((s) => ({ value: s.id, label: s.name }))}
          error={at("siteId")}
        />
      ) : null}
      <SelectField
        label={t("tasks.repeatHowOften")}
        value={repeat}
        onChange={(v) => setRepeat(v as Kind)}
        options={[
          { value: "daily", label: t("tasks.repeatEveryDay") },
          { value: "weekly", label: t("tasks.repeatOnWeekdays") },
          { value: "monthly", label: t("tasks.repeatOnADayOfTheMonth") },
        ]}
        error={at("repeat")}
      />
      {repeat === "weekly" ? (
        <fieldset>
          <legend>{t("tasks.repeatWhichDays")}</legend>
          {WEEKDAYS.map((d) => (
            <Check
              key={d}
              label={weekdayName(d)}
              checked={weekdays.includes(d)}
              onChange={(on) => setWeekdays((now) => (on ? [...now, d] : now.filter((x) => x !== d)))}
            />
          ))}
          {at("weekdays") ? <p role="alert">{at("weekdays")}</p> : null}
        </fieldset>
      ) : null}
      {repeat === "monthly" ? (
        <TextField
          label={t("tasks.repeatDayOfMonth")}
          value={monthDay}
          onChange={setMonthDay}
          inputMode="numeric"
          hint={t("tasks.repeatDayOfMonthHint")}
          error={at("monthDay")}
        />
      ) : null}
      <TextField label={t("tasks.giveStart")} type="time" value={start} onChange={setStart} error={at("start")} />
      {departments.length ? (
        <SelectField
          label={t("tasks.giveDepartment")}
          value={department}
          onChange={setDepartment}
          options={[{ value: "", label: t("tasks.noDepartment") }, ...departments.map((d) => ({ value: d.id, label: d.name }))]}
          error={at("department")}
        />
      ) : null}
      <TextField
        label={t("tasks.repeatFrom")}
        type="date"
        value={startsOn}
        onChange={setStartsOn}
        hint={t("tasks.repeatFromHint")}
        error={at("startsOn")}
      />
      <TextField
        label={t("tasks.repeatUntil")}
        type="date"
        value={until}
        onChange={setUntil}
        hint={t("tasks.repeatUntilHint")}
        error={at("until")}
      />
      <Actions>
        <Button type="submit" disabled={busy}>
          {t("tasks.repeatSave")}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t("tasks.repeatCancel")}
        </Button>
      </Actions>
    </form>
  );
}
