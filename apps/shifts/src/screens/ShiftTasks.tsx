import { useCallback, useEffect, useState } from "react";
import { EmptyState, Notice, SelectField, textsOf, ToggleChips } from "@foodcost/ui";
import { api, problemOf } from "../api.ts";
import { TwoTap } from "../form.tsx";
import type { DayAnswer, Given, TaskView } from "../tasks.ts";
import en from "../locales/en/tasks.json";

const t = textsOf("shifts", en);

/**
 * The tasks of a shift, on the shift form. A new shift picks them and the form gives them out when it saves;
 * a saved shift shows what is given and gives or takes off at once.
 */
export function ShiftTasks({
  shiftId,
  day,
  value,
  onChange,
}: {
  shiftId: string | null;
  day: string;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const [library, setLibrary] = useState<TaskView[] | null>(null);
  const [given, setGiven] = useState<Given[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const lib = await api<{ tasks: TaskView[] }>("/kitchen/tasks/library");
      setLibrary(lib.tasks);
      if (shiftId) {
        const on = await api<DayAnswer>(`/kitchen/tasks/day?from=${day}&to=${day}`);
        setGiven(on.tasks.filter((g) => g.shiftId === shiftId));
      }
    } catch (e) {
      setError(problemOf(e).message);
    }
  }, [shiftId, day]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (send: () => Promise<unknown>) => {
    setError(null);
    try {
      await send();
      await load();
    } catch (e) {
      setError(problemOf(e).message);
    }
  };
  return (
    <section aria-label={t("tasks.shiftTasks")}>
      <h2 className="fc-h2">{t("tasks.shiftTasks")}</h2>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {library && library.length === 0 ? <EmptyState>{t("tasks.shiftNoLibrary")}</EmptyState> : null}
      {shiftId === null ? (
        library && library.length > 0 ? (
          <ToggleChips
            label={t("tasks.shiftPick")}
            options={library.map((x) => ({ value: x.id, label: x.title }))}
            value={value}
            onChange={onChange}
          />
        ) : null
      ) : (
        <>
          {given.length === 0 ? <EmptyState>{t("tasks.shiftNone")}</EmptyState> : null}
          {given.map((g) => (
            <div key={g.id} className="sh-steprow">
              <span>{g.title}</span>
              <TwoTap
                again={t("tasks.yesTakeOff")}
                onConfirm={() => void act(() => api(`/kitchen/tasks/assignments/${g.id}`, { method: "DELETE" }))}
              >
                {t("tasks.shiftRemove", { title: g.title })}
              </TwoTap>
            </div>
          ))}
          {library && library.length > 0 ? (
            <SelectField
              label={t("tasks.shiftAdd")}
              value=""
              onChange={(taskId) =>
                taskId && void act(() => api("/kitchen/tasks/assignments", { method: "POST", body: { taskId, shiftId } }))
              }
              options={[{ value: "", label: t("tasks.pickTaskNone") }, ...library.map((x) => ({ value: x.id, label: x.title }))]}
            />
          ) : null}
        </>
      )}
      <p className="fc-muted">{t("tasks.shiftHint")}</p>
    </section>
  );
}
