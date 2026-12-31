import { useState } from "react";
import { EmptyState, Actions, Button, FilterChips, Line, Notice, SelectField, TextField, textsOf, ToggleChips } from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import type { Menu } from "./Menus.tsx";
import { FileDrop } from "./PictureMenu.tsx";
import en from "../locales/en/menus.json";

const t = textsOf("admin", en);

type Day = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
const DAYS: Day[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const dayName = (d: Day) =>
  ({
    mon: t("menus.mon"),
    tue: t("menus.tue"),
    wed: t("menus.wed"),
    thu: t("menus.thu"),
    fri: t("menus.fri"),
    sat: t("menus.sat"),
    sun: t("menus.sun"),
  })[d];

interface Entry {
  menuId: string;
  days: Day[];
  windows: string;
}
export interface Schedule {
  id: string;
  name: string;
  entries: Entry[];
  /** `menuId`: the fallback menu, shown when no line fits the time; it comes before the picture and the notice. */
  outside: {
    kind: "nothing" | "notice" | "picture";
    notice: string;
    menuId?: string;
    picture?: { imageId: string; width: number; height: number };
  };
}

/** Sends the picture as the body, as the server wants it (a size up front, no wrapping). */
async function sendPicture(scheduleId: string, file: File): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/kitchen/menu-schedules/${scheduleId}/picture`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, t("menus.outsidePictureCantReach"));
  }
  if (res.ok) return;
  const data = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
  throw new ApiError(res.status, data.error ?? t("menus.outsidePictureNotSaved"), data.field ?? null);
}

/** Week plans that pick a menu by day and time (ADR 0029, phase 6). The first line that holds the moment wins. */
export function Schedules({
  menus,
  schedules,
  canWrite,
  onDone,
}: {
  menus: Menu[];
  schedules: Schedule[];
  canWrite: boolean;
  onDone: (message: string) => void;
}) {
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const edited = editing && editing !== "new" ? schedules.find((s) => s.id === editing) : undefined;
  if (editing && canWrite && menus.length > 0)
    return (
      <ScheduleForm
        key={editing}
        menus={menus}
        schedule={edited ?? null}
        onDone={(m) => {
          setEditing(null);
          onDone(m);
        }}
        onCancel={() => setEditing(null)}
      />
    );
  return (
    <section aria-label={t("menus.schedulesTitle")}>
      <h3>{t("menus.schedulesTitle")}</h3>
      <p className="fc-line__sub">{t("menus.schedulesIntro")}</p>
      {schedules.length === 0 ? <EmptyState>{t("menus.schedulesNone")}</EmptyState> : null}
      {schedules.map((s) => (
        <div key={s.id}>
          <Line label={s.name} value={t("menus.scheduleLines", { count: s.entries.length })} />
          {canWrite ? (
            <Actions>
              <Button variant="secondary" onClick={() => setEditing(s.id)} label={t("menus.changeNamed", { name: s.name })}>
                {t("menus.change")}
              </Button>
            </Actions>
          ) : null}
        </div>
      ))}
      {canWrite ? (
        menus.length === 0 ? (
          <p className="fc-line__sub">{t("menus.needMenu")}</p>
        ) : (
          <Actions>
            <Button onClick={() => setEditing("new")}>{t("menus.scheduleAdd")}</Button>
          </Actions>
        )
      ) : null}
    </section>
  );
}

function ScheduleForm({
  menus,
  schedule,
  onDone,
  onCancel,
}: {
  menus: Menu[];
  schedule: Schedule | null;
  onDone: (m: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(schedule?.name ?? "");
  const [entries, setEntries] = useState<Entry[]>(schedule?.entries ?? [{ menuId: menus[0]!.id, days: [...DAYS], windows: "" }]);
  const [outside, setOutside] = useState<Schedule["outside"]>(schedule?.outside ?? { kind: "nothing", notice: "" });
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  /** Once a new schedule is saved, a second try (after a picture the server refused) changes that one instead of making another. */
  const [madeId, setMadeId] = useState<string | null>(null);
  const change = (i: number, patch: Partial<Entry>) => setEntries((all) => all.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  async function save() {
    setError(null);
    try {
      const { menuId, picture: _picture, ...shown } = outside;
      const body = { name, entries, outside: menuId ? { ...shown, menuId } : shown };
      let id = schedule?.id ?? madeId;
      if (id) await api(`/kitchen/menu-schedules/${id}`, { method: "PUT", body });
      else {
        id = (await api<{ schedule: Schedule }>("/kitchen/menu-schedules", { method: "POST", body })).schedule.id;
        setMadeId(id);
      }
      // The picture goes after the schedule, which it belongs to. A menu chosen above comes first, so no picture is sent then.
      if (file && !menuId && outside.kind === "picture") await sendPicture(id, file);
      onDone(t("menus.scheduleSaved", { name }));
    } catch (e) {
      setError({ field: e instanceof ApiError ? e.field : null, message: errorText(e) });
    }
  }
  async function remove() {
    if (!schedule) return;
    try {
      await api(`/kitchen/menu-schedules/${schedule.id}`, { method: "DELETE" });
      onDone(t("menus.scheduleRemoved", { name: schedule.name }));
    } catch (e) {
      setError({ field: null, message: errorText(e) });
      setRemoving(false);
    }
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      noValidate
    >
      {error ? (
        <Notice tone="error" toast>
          {error.message}
        </Notice>
      ) : null}
      <TextField label={t("menus.scheduleName")} value={name} onChange={setName} error={error?.field === "name" ? error.message : null} />
      {entries.map((e, i) => (
        <fieldset key={i}>
          <SelectField
            label={t("menus.lineMenu", { n: i + 1 })}
            value={e.menuId}
            onChange={(menuId) => change(i, { menuId })}
            options={menus.map((m) => ({ value: m.id, label: m.name }))}
          />
          <ToggleChips
            label={t("menus.lineDays", { n: i + 1 })}
            value={e.days}
            onChange={(days) => change(i, { days })}
            options={DAYS.map((d) => ({ value: d, label: dayName(d) }))}
          />
          <TextField
            label={t("menus.lineTimes", { n: i + 1 })}
            value={e.windows}
            onChange={(windows) => change(i, { windows })}
            hint={t("menus.lineTimesHint")}
          />
          {entries.length > 1 ? (
            <Button
              variant="secondary"
              onClick={() => setEntries((all) => all.filter((_, j) => j !== i))}
              label={t("menus.lineRemove", { n: i + 1 })}
            >
              {t("menus.remove")}
            </Button>
          ) : null}
        </fieldset>
      ))}
      <Actions>
        <Button variant="secondary" onClick={() => setEntries((all) => [...all, { menuId: menus[0]!.id, days: [...DAYS], windows: "" }])}>
          {t("menus.lineAdd")}
        </Button>
      </Actions>
      <SelectField
        label={t("menus.fallback")}
        value={outside.menuId ?? ""}
        onChange={(menuId) => setOutside((o) => ({ ...o, menuId }))}
        options={[{ value: "", label: t("menus.fallbackNone") }, ...menus.map((m) => ({ value: m.id, label: m.name }))]}
        hint={t("menus.fallbackHint")}
        error={error?.field === "outside" ? error.message : null}
      />
      {outside.menuId ? null : (
        <>
          <FilterChips
            label={t("menus.outside")}
            value={outside.kind}
            onChange={(kind) => setOutside((o) => ({ ...o, kind }))}
            options={[
              { value: "nothing", label: t("menus.outsideNothing") },
              { value: "notice", label: t("menus.outsideNotice") },
              { value: "picture", label: t("menus.outsidePicture") },
            ]}
          />
          {outside.kind === "picture" ? (
            <>
              {schedule?.outside.picture ? (
                <img
                  className="ad-outside-picture"
                  src={`/api/kitchen/menu-schedules/${schedule.id}/picture?v=${encodeURIComponent(schedule.outside.picture.imageId)}`}
                  alt={t("menus.outsidePictureNow")}
                />
              ) : null}
              <FileDrop
                id="schedule-outside-picture"
                label={schedule?.outside.picture ? t("menus.outsidePictureReplace") : t("menus.outsidePictureFile")}
                file={file}
                onFile={setFile}
                error={error?.field === "file" || error?.field === "page" ? error.message : null}
              />
              <p className="fc-line__sub">{t("menus.outsidePictureHint")}</p>
            </>
          ) : null}
          {outside.kind === "notice" ? (
            <TextField
              label={t("menus.outsideNoticeField")}
              value={outside.notice}
              onChange={(notice) => setOutside((o) => ({ ...o, notice }))}
              hint={t("menus.outsideNoticeHint")}
              error={error?.field === "notice" ? error.message : null}
            />
          ) : null}
        </>
      )}
      <Actions>
        <Button type="submit">{t("menus.save")}</Button>
        <Button variant="secondary" onClick={onCancel}>
          {t("menus.cancel")}
        </Button>
        {schedule ? (
          removing ? (
            <Button variant="secondary" onClick={() => void remove()}>
              {t("menus.reallyRemove")}
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setRemoving(true)}>
              {t("menus.remove")}
            </Button>
          )
        ) : null}
      </Actions>
    </form>
  );
}
