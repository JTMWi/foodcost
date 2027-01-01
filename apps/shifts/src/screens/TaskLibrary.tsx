import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  LinkLine,
  Notice,
  ScreenHeader,
  SelectField,
  TextAreaField,
  TextField,
  textsOf,
} from "@foodcost/ui";
import { api, ApiError, problemOf, type PeopleList, type Person, type Site } from "../api.ts";
import type { Company } from "../App.tsx";
import { TwoTap } from "../form.tsx";
import { LEVELS, mediaSrc, rankOf, type Department, type Media, type TaskView } from "../tasks.ts";
import { levelName } from "./Tasks.tsx";
import en from "../locales/en/tasks.json";

const t = textsOf("shifts", en);

/** A recipe a task can be made from: its steps, the minutes they say, and the task already made from it. */
interface RecipeOption {
  id: string;
  name: string;
  steps: number;
  handsOnMin: number;
  restMin: number;
  taskId: string | null;
}

/** The departments a task can be given to: the business's own short list, front of house and back of house to start with. */
function Departments() {
  const [list, setList] = useState<Department[] | null>(null);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<{ departments: Department[] }>("/kitchen/tasks/departments").then(
      (r) => setList(r.departments),
      () => setList(null),
    );
  }, []);
  if (!list) return null;
  async function save(next: { id?: string; name: string }[]) {
    setError(null);
    try {
      setList(
        (await api<{ departments: Department[] }>("/kitchen/tasks/departments", { method: "PUT", body: { departments: next } }))
          .departments,
      );
      setName("");
    } catch (e) {
      setError(problemOf(e).message);
    }
  }
  return (
    <>
      <h2 className="fc-h2">{t("tasks.departments")}</h2>
      <p className="fc-muted">{t("tasks.departmentsHint")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {list.map((d) => (
        <Actions key={d.id}>
          <span>{d.name}</span>
          <TwoTap again={t("tasks.yesRemoveDepartment", { name: d.name })} onConfirm={() => void save(list.filter((x) => x.id !== d.id))}>
            {t("tasks.removeDepartment", { name: d.name })}
          </TwoTap>
        </Actions>
      ))}
      <TextField label={t("tasks.newDepartment")} value={name} onChange={setName} />
      <Actions>
        <Button variant="secondary" disabled={!name.trim()} onClick={() => void save([...list, { name }])}>
          {t("tasks.addDepartment")}
        </Button>
      </Actions>
    </>
  );
}

/** The standard tasks of the business: made once, given out many times. For managers, admins and owners. */
export function TaskLibrary({ company, go, kitchenOn = false }: { company: Company; go: (path: string) => void; kitchenOn?: boolean }) {
  const [tasks, setTasks] = useState<TaskView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recipes, setRecipes] = useState<RecipeOption[]>([]);
  const [recipeId, setRecipeId] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<{ tasks: TaskView[] }>("/kitchen/tasks/library").then(
      (r) => setTasks(r.tasks),
      (e: unknown) => setError(problemOf(e).message),
    );
  }, []);
  // Recipes are offered only where food costing is on too; a failure here leaves the rest of the screen alone.
  useEffect(() => {
    if (!kitchenOn) return;
    api<{ recipes: RecipeOption[] }>("/kitchen/tasks/recipes").then(
      (r) => setRecipes(r.recipes),
      () => setRecipes([]),
    );
  }, [kitchenOn]);
  async function fromRecipe() {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ task: TaskView }>("/kitchen/tasks/library/from-recipe", { method: "POST", body: { recipeId } });
      go(`tasks/library/${r.task.id}`);
    } catch (e) {
      setError(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }
  const picked = recipes.find((r) => r.id === recipeId);
  return (
    <>
      <ScreenHeader
        kicker={company.name}
        title={t("tasks.library")}
        actionMenu={
          <>
            <Button onClick={() => go("tasks/library/new")}>{t("tasks.newTask")}</Button>
            <Button variant="secondary" onClick={() => go("tasks")}>
              {t("tasks.back")}
            </Button>
          </>
        }
      />
      <Body>
        <p className="fc-muted">{t("tasks.librarySub")}</p>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {tasks === null ? error ? null : <p>{t("tasks.loading")}</p> : null}
        {tasks?.length === 0 ? <EmptyState>{t("tasks.noLibrary")}</EmptyState> : null}
        {tasks?.map((x) => (
          <LinkLine
            key={x.id}
            href={`#tasks/library/${x.id}`}
            label={x.title}
            sub={t("tasks.libraryLine", { steps: x.steps.length, level: levelName(x.level) })}
            value={x.minutes ? t("tasks.minutes", { count: x.minutes }) : ""}
          />
        ))}
        {kitchenOn && recipes.length ? (
          <>
            <h2 className="fc-h2">{t("tasks.fromRecipe")}</h2>
            <p className="fc-muted">{t("tasks.fromRecipeHint")}</p>
            <SelectField
              label={t("tasks.recipeField")}
              value={recipeId}
              onChange={setRecipeId}
              options={[{ value: "", label: t("tasks.recipeNone") }, ...recipes.map((r) => ({ value: r.id, label: r.name }))]}
            />
            {picked ? (
              <p className="fc-muted">
                {picked.handsOnMin ? t("tasks.recipeTimes", { hands: picked.handsOnMin, rest: picked.restMin }) : t("tasks.recipeNoTimes")}
              </p>
            ) : null}
            <Actions>
              <Button variant="secondary" disabled={!picked} onClick={() => go(`tasks/plan/${recipeId}`)}>
                {t("tasks.planIt")}
              </Button>
              <Button variant="secondary" disabled={!picked || busy} onClick={() => void fromRecipe()}>
                {picked?.taskId ? t("tasks.refreshFromRecipe") : t("tasks.makeFromRecipe")}
              </Button>
            </Actions>
          </>
        ) : null}
        <Departments />
      </Body>
    </>
  );
}

/** One standard task: title, instructions, level, minutes, the steps to tick, and pictures or videos. */
export function TaskForm({ id, company, go }: { id: string | null; company: Company; go: (path: string) => void }) {
  const [task, setTask] = useState<TaskView | null>(null);
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [level, setLevel] = useState("staff");
  const [minutes, setMinutes] = useState("");
  const [steps, setSteps] = useState<{ id: string | null; text: string }[]>([]);
  const [myLevel, setMyLevel] = useState("owner");
  const [media, setMedia] = useState<Media[]>([]);
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ level: string; tasks: TaskView[] }>("/kitchen/tasks/library").then(
      (r) => {
        setMyLevel(r.level);
        const found = id === null ? undefined : r.tasks.find((x) => x.id === id);
        if (id !== null && !found) return setProblem({ message: t("tasks.loadFailed"), field: null });
        if (found) {
          setTask(found);
          setTitle(found.title);
          setInstructions(found.instructions ?? "");
          setLevel(found.level);
          setMinutes(found.minutes ? String(found.minutes) : "");
          setSteps(found.steps.map((s) => ({ id: s.id, text: s.text })));
          setMedia(found.media);
        }
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [id]);

  const at = (field: string) => (problem?.field === field ? problem.message : null);
  async function run(send: () => Promise<string | null>) {
    setBusy(true);
    setProblem(null);
    setSaid(null);
    try {
      setSaid(await send());
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  const body = () => ({
    title,
    instructions,
    level,
    minutes: minutes.trim() === "" ? null : Number.isFinite(Number(minutes)) ? Number(minutes) : minutes,
    steps: steps.map((s) => (s.id ? { id: s.id, text: s.text } : s.text)),
  });
  function save(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      if (id === null) {
        const made = await api<{ task: TaskView }>("/kitchen/tasks/library", { method: "POST", body: body() });
        go(`tasks/library/${made.task.id}`);
        return null;
      }
      const r = await api<{ task: TaskView }>(`/kitchen/tasks/library/${id}`, { method: "PUT", body: body() });
      setSteps(r.task.steps.map((s) => ({ id: s.id, text: s.text })));
      return t("tasks.saved");
    });
  }
  /** The file goes as it is, not as JSON: its size up front, its name in a header. */
  async function upload(file: File) {
    await run(async () => {
      const res = await fetch(`/api/kitchen/tasks/library/${id}/media`, {
        method: "PUT",
        credentials: "same-origin",
        headers: { "x-file-name": encodeURIComponent(file.name), "content-type": "application/octet-stream" },
        body: file,
      });
      const answer = (await res.json().catch(() => ({}))) as { error?: string; media?: Media };
      if (!res.ok || !answer.media) throw new ApiError(res.status, answer.error ?? t("tasks.loadFailed"), "file");
      setMedia((now) => [...now, answer.media!]);
      return t("tasks.fileAdded");
    });
  }
  const move = (i: number, text: string) => setSteps((now) => now.map((s, j) => (j === i ? { ...s, text } : s)));
  const levels = LEVELS.filter((l) => rankOf(l) <= rankOf(myLevel));
  const title_ = id === null ? t("tasks.newTask") : (task?.title ?? t("tasks.tasks"));

  return (
    <>
      <ScreenHeader kicker={company.name} title={title_} />
      <Body>
        {problem && !problem.field ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        <form onSubmit={save} noValidate>
          <TextField label={t("tasks.title")} value={title} onChange={setTitle} error={at("title")} required />
          <TextAreaField label={t("tasks.instructionsField")} value={instructions} onChange={setInstructions} error={at("instructions")} />
          <SelectField
            label={t("tasks.levelField")}
            hint={t("tasks.levelHint")}
            value={level}
            onChange={setLevel}
            options={levels.map((l) => ({ value: l, label: levelName(l) }))}
            error={at("level")}
          />
          <TextField label={t("tasks.minutesField")} value={minutes} onChange={setMinutes} inputMode="numeric" error={at("minutes")} />
          <h2 className="fc-h2">{t("tasks.steps")}</h2>
          {at("steps") ? <Notice tone="error">{at("steps")}</Notice> : null}
          {steps.map((s, i) => (
            <div key={s.id ?? `new-${i}`} className="sh-steprow">
              <TextField label={t("tasks.stepField", { n: i + 1 })} value={s.text} onChange={(v) => move(i, v)} />
              <Button variant="secondary" onClick={() => setSteps((now) => now.filter((_, j) => j !== i))}>
                {t("tasks.removeStep", { n: i + 1 })}
              </Button>
            </div>
          ))}
          <Button variant="secondary" onClick={() => setSteps((now) => [...now, { id: null, text: "" }])}>
            {t("tasks.addStep")}
          </Button>
          {id !== null ? (
            <>
              <h2 className="fc-h2">{t("tasks.pictures")}</h2>
              <p className="fc-muted">{t("tasks.picturesHint")}</p>
              {at("file") ? <Notice tone="error">{at("file")}</Notice> : null}
              {media.map((m) => (
                <div key={m.id} className="sh-steprow">
                  {m.kind === "video" ? (
                    <video className="sh-media" src={mediaSrc(m.id)} controls preload="metadata" aria-label={m.name} />
                  ) : (
                    <img className="sh-media" src={mediaSrc(m.id)} alt={m.name} />
                  )}
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await api(`/kitchen/tasks/media/${m.id}`, { method: "DELETE" });
                        setMedia((now) => now.filter((x) => x.id !== m.id));
                        return t("tasks.fileRemoved");
                      })
                    }
                  >
                    {t("tasks.removeFile", { name: m.name })}
                  </Button>
                </div>
              ))}
              <div className="fc-field">
                <label htmlFor="task-file">{t("tasks.addFile")}</label>
                <input
                  id="task-file"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime,video/webm"
                  disabled={busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (file) void upload(file);
                  }}
                />
              </div>
            </>
          ) : (
            <p className="fc-muted">{t("tasks.picturesHint")}</p>
          )}
          <Actions>
            <Button type="submit" disabled={busy}>
              {t("tasks.save")}
            </Button>
            {id !== null ? (
              <TwoTap
                again={t("tasks.yesDelete")}
                onConfirm={() =>
                  void run(async () => {
                    const r = await api<{ archived: boolean }>(`/kitchen/tasks/library/${id}`, { method: "DELETE" });
                    go("tasks/library");
                    return r.archived ? t("tasks.archived") : t("tasks.deleted");
                  })
                }
              >
                {t("tasks.delete")}
              </TwoTap>
            ) : null}
            <Button variant="secondary" onClick={() => go("tasks/library")}>
              {t("tasks.back")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}

/** Gives a standard task to a person, or to anyone at its level, for a day. */
export function GiveForm({ day, company, go }: { day: string; company: Company; go: (path: string) => void }) {
  const [base, setBase] = useState<{ tasks: TaskView[]; sites: Site[]; people: Person[] } | null>(null);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [department, setDepartment] = useState("");
  const [taskId, setTaskId] = useState("");
  const [on, setOn] = useState(day);
  const [siteId, setSiteId] = useState("");
  const [staffId, setStaffId] = useState("");
  const [start, setStart] = useState("");
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [lib, sites, people] = await Promise.all([
        api<{ tasks: TaskView[] }>("/kitchen/tasks/library"),
        api<Site[]>("/kitchen/sites"),
        api<PeopleList>("/kitchen/people"),
      ]);
      setBase({ tasks: lib.tasks, sites, people: people.people });
      setSiteId((now) => now || sites[0]?.id || "");
      // The departments are an extra: without them a task can still be given.
      api<{ departments: Department[] }>("/kitchen/tasks/departments").then(
        (r) => setDepartments(r.departments),
        () => setDepartments([]),
      );
    } catch (e) {
      setProblem(problemOf(e));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const at = (field: string) => (problem?.field === field ? problem.message : null);
  async function give(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setProblem(null);
    try {
      await api("/kitchen/tasks/assignments", {
        method: "POST",
        body: { taskId, siteId, day: on, staffId: staffId || null, start: start || null, note, ...(department ? { department } : {}) },
      });
      go(`tasks/${on}`);
    } catch (e2) {
      setProblem(problemOf(e2));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <ScreenHeader kicker={company.name} title={t("tasks.giveTitle")} />
      <Body>
        {problem && !problem.field ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {base && base.tasks.length === 0 ? <EmptyState>{t("tasks.noLibraryToGive")}</EmptyState> : null}
        {base ? (
          <form onSubmit={(e) => void give(e)} noValidate>
            <SelectField
              label={t("tasks.pickTask")}
              value={taskId}
              onChange={setTaskId}
              options={[{ value: "", label: t("tasks.pickTaskNone") }, ...base.tasks.map((x) => ({ value: x.id, label: x.title }))]}
              error={at("taskId")}
            />
            <TextField label={t("tasks.giveDay")} type="date" value={on} onChange={setOn} error={at("day")} />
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
              label={t("tasks.giveWho")}
              value={staffId}
              onChange={setStaffId}
              options={[{ value: "", label: t("tasks.giveOpen") }, ...base.people.map((p) => ({ value: p.id, label: p.name }))]}
              error={at("staffId")}
            />
            {departments.length ? (
              <SelectField
                label={t("tasks.giveDepartment")}
                value={department}
                onChange={setDepartment}
                options={[{ value: "", label: t("tasks.noDepartment") }, ...departments.map((d) => ({ value: d.id, label: d.name }))]}
                error={at("department")}
              />
            ) : null}
            <TextField label={t("tasks.giveStart")} type="time" value={start} onChange={setStart} error={at("start")} />
            <TextField label={t("tasks.giveNote")} value={note} onChange={setNote} error={at("note")} />
            <Actions>
              <Button type="submit" disabled={busy}>
                {t("tasks.give")}
              </Button>
              <Button variant="secondary" onClick={() => go(`tasks/${on}`)}>
                {t("tasks.back")}
              </Button>
            </Actions>
          </form>
        ) : (
          <p>{t("tasks.loading")}</p>
        )}
      </Body>
    </>
  );
}
