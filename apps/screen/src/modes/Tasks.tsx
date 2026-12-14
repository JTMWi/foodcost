import { useEffect, useState } from "react";
import { textsOf } from "@foodcost/ui";
import { ask, Refused } from "../api.ts";
import { hhmm, useAnswer } from "./poll.ts";
import { TaskRecipe } from "./TaskRecipe.tsx";
import en from "../locales/en/tasks.json";

const t = textsOf("screen", en);

interface Line {
  id: string;
  title: string;
  minutes: number | null;
  startMin: number | null;
  who: string | null;
  department: string | null;
  steps: number;
  stepsDone: number;
}
interface Whole extends Line {
  instructions: string | null;
  note: string | null;
  stepList: { id: string; text: string; done: boolean }[];
  media: { id: string; kind: "picture" | "video" }[];
  canComplete: boolean;
  completed: boolean;
}

const when = (task: Line) =>
  [task.startMin != null ? hhmm(task.startMin) : "", task.minutes != null ? t("tasks.minutes", { count: task.minutes }) : ""]
    .filter(Boolean)
    .join(" · ");
const forWhom = (task: Line) => [task.who, task.department].filter(Boolean).join(" · ");

/**
 * Today's tasks on a kitchen display, and one of them opened: its instructions, pictures and steps. A step is ticked and a task
 * finished with one tap; nobody signs in on a wall screen, so the record says which screen did it. Never a price (ADR 0013).
 */
export function Tasks() {
  const { data, offline, refresh } = useAnswer<{ tasks: Line[] }>("/tasks", 15_000);
  const [open, setOpen] = useState<string | null>(null);
  const [said, setSaid] = useState("");

  if (open)
    return (
      <Task
        id={open}
        onClose={(message) => {
          setOpen(null);
          setSaid(message);
          refresh();
        }}
      />
    );
  return (
    <section>
      <h2>{t("tasks.title")}</h2>
      {offline ? <p className="sc-small">{t("tasks.offline")}</p> : null}
      {said ? (
        <p className="sc-small" role="status">
          {said}
        </p>
      ) : null}
      {data && data.tasks.length === 0 ? <p className="sc-small">{t("tasks.none")}</p> : null}
      <ul className="sc-list">
        {data?.tasks.map((task) => (
          <li key={task.id}>
            <button type="button" className="sc-row" aria-label={t("tasks.open", { title: task.title })} onClick={() => setOpen(task.id)}>
              <span>
                {task.title}
                {forWhom(task) ? <span className="sc-small"> · {forWhom(task)}</span> : null}
              </span>
              <span className="sc-small">
                {[when(task), task.steps > 0 ? t("tasks.stepsDone", { done: task.stepsDone, count: task.steps }) : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Task({ id, onClose }: { id: string; onClose: (message: string) => void }) {
  const [task, setTask] = useState<Whole | null>(null);
  const [failed, setFailed] = useState("");

  useEffect(() => {
    let stop = false;
    const read = () =>
      ask<{ task: Whole }>(`/tasks/${id}`).then(
        (a) => {
          if (!stop) setTask(a.task);
        },
        (e: unknown) => {
          // Someone finished it elsewhere, or it was taken off today: back to the list, saying so.
          if (e instanceof Refused) onClose(t("tasks.gone"));
        },
      );
    void read();
    // Someone may tick the same task on a phone: keep in step.
    const timer = setInterval(() => void read(), 15_000);
    return () => {
      stop = true;
      clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onClose is made anew on every draw of the list; the id is what matters
  }, [id]);

  async function send(path: string, init: { method: string; body?: unknown }): Promise<Whole | null> {
    setFailed("");
    try {
      const a = await ask<{ task: Whole }>(path, init);
      setTask(a.task);
      return a.task;
    } catch (e) {
      setFailed(e instanceof Refused && e.message ? e.message : t("tasks.failed"));
      return null;
    }
  }

  if (!task) return <p className="sc-small">…</p>;
  return (
    <section className="sc-task">
      <p>
        <button type="button" className="sc-button sc-button--quiet" onClick={() => onClose("")}>
          {t("tasks.back")}
        </button>
      </p>
      <h2>{task.title}</h2>
      {forWhom(task) || when(task) ? <p className="sc-small">{[forWhom(task), when(task)].filter(Boolean).join(" · ")}</p> : null}
      {task.instructions ? <p className="sc-text">{task.instructions}</p> : null}
      {task.note ? <p className="sc-text">{task.note}</p> : null}
      {task.media.length > 0 ? (
        <div className="sc-media">
          {task.media.map((m, i) =>
            m.kind === "video" ? (
              <video
                key={m.id}
                controls
                preload="metadata"
                src={`/api/screen/task-media/${m.id}`}
                aria-label={t("tasks.video", { n: i + 1, title: task.title })}
              />
            ) : (
              <img key={m.id} src={`/api/screen/task-media/${m.id}`} alt={t("tasks.picture", { n: i + 1, title: task.title })} />
            ),
          )}
        </div>
      ) : null}
      <TaskRecipe taskId={task.id} />
      <h3>{t("tasks.steps")}</h3>
      {task.stepList.length === 0 ? <p className="sc-small">{t("tasks.noSteps")}</p> : null}
      <ul className="sc-steps">
        {task.stepList.map((step) => (
          <li key={step.id}>
            <button
              type="button"
              className="sc-step"
              role="checkbox"
              aria-checked={step.done}
              onClick={() => void send(`/tasks/${task.id}/steps/${step.id}`, { method: "PUT", body: { done: !step.done } })}
            >
              <span className="sc-tick" aria-hidden="true">
                {step.done ? "✓" : ""}
              </span>
              <span>{step.text}</span>
            </button>
          </li>
        ))}
      </ul>
      {failed ? (
        <p className="sc-small" role="alert">
          {failed}
        </p>
      ) : null}
      <p className="sc-actions">
        <button
          type="button"
          className="sc-button sc-button--main"
          disabled={!task.canComplete}
          onClick={() =>
            void send(`/tasks/${task.id}/complete`, { method: "POST" }).then((done) => {
              if (done?.completed) onClose(t("tasks.finished", { title: done.title }));
            })
          }
        >
          {t("tasks.finish")}
        </button>
        {!task.canComplete ? <span className="sc-small">{t("tasks.finishHint")}</span> : null}
      </p>
    </section>
  );
}
