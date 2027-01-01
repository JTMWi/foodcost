import { useCallback, useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, Notice, ScreenHeader, SelectField, TextAreaField, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError } from "../api.ts";
import { dateName } from "../days.ts";
import { TwoTap } from "../form.tsx";
import en from "../locales/en/announcements.json";

const t = textsOf("shifts", en);
export interface Announcement {
  id: string;
  text: string;
  until: string | null;
  byName: string;
  at: number;
  /** For the writer's team only. */
  team?: boolean;
}
const dayOf = (at: number) => dateName(new Date(at).toISOString().slice(0, 10));
const said = (e: unknown) => (e instanceof ApiError ? e.message : t("announcements.failed"));

/**
 * What the planners tell everyone, at the top of My shifts. One way: words, who wrote them and when, nothing to tap.
 * It draws nothing while there is none, and nothing when it can't be read: My shifts works without it.
 */
export function AnnouncementList() {
  const [list, setList] = useState<Announcement[]>([]);
  useEffect(() => {
    api<{ announcements: Announcement[] }>("/kitchen/my/announcements").then(
      (r) => setList(r.announcements),
      () => {},
    );
  }, []);
  if (list.length === 0) return null;
  return (
    <section className="sh-announce" aria-label={t("announcements.heading")}>
      <h2 className="fc-h2">{t("announcements.heading")}</h2>
      {list.map((a) => (
        <article key={a.id} className="sh-announce__one">
          <p>{a.text}</p>
          <p className="fc-line__sub">
            {t("announcements.by", { name: a.byName, day: dayOf(a.at) })}
            {a.team ? ` · ${t("announcements.forTeam")}` : ""}
          </p>
        </article>
      ))}
    </section>
  );
}

/** The planners' screen: write one, see what is shown, take one away. */
export function Announcements({ go }: { go: (path: string) => void }) {
  const [data, setData] = useState<{ announcements: Announcement[]; canWrite: boolean; canTeam?: boolean } | null>(null);
  const [text, setText] = useState("");
  const [until, setUntil] = useState("");
  const [audience, setAudience] = useState<"everyone" | "team">("everyone");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<{ message: string; field?: string } | null>(null);
  const load = useCallback(
    () =>
      api<{ announcements: Announcement[]; canWrite: boolean; canTeam?: boolean }>("/kitchen/announcements").then(setData, (e: unknown) =>
        setError({ message: said(e) }),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function post() {
    setBusy(true);
    setNote(null);
    setError(null);
    try {
      const out = await api<{ told: number }>("/kitchen/announcements", {
        method: "POST",
        body: { text, until, audience: toTeam ? "team" : "everyone" },
      });
      setText("");
      setUntil("");
      setNote(t(toTeam ? "announcements.postedTeam" : "announcements.posted", { count: out.told }));
      await load();
    } catch (e) {
      setError({ message: said(e), field: e instanceof ApiError ? (e.field ?? undefined) : undefined });
    } finally {
      setBusy(false);
    }
  }
  async function remove(id: string) {
    setNote(null);
    setError(null);
    try {
      await api(`/kitchen/announcements/${id}`, { method: "DELETE" });
      setNote(t("announcements.removed"));
    } catch (e) {
      setError({ message: said(e) });
    }
    await load();
  }
  // Someone who may only tell their team has no choice; someone who may do both picks.
  const toTeam = data ? (data.canWrite ? audience === "team" && !!data.canTeam : !!data.canTeam) : false;
  const fieldError = (field: string) => (error?.field === field ? error.message : undefined);

  return (
    <>
      <ScreenHeader kicker={t("announcements.kicker")} title={t("announcements.title")} />
      <Body>
        {error && !error.field ? (
          <Notice tone="error" toast>
            {error.message}
          </Notice>
        ) : null}
        {note ? <Notice toast>{note}</Notice> : null}
        {!data ? (
          error ? null : (
            <p>{t("announcements.loading")}</p>
          )
        ) : (
          <>
            {data.canWrite || data.canTeam ? (
              <>
                <p className="fc-muted">{t(data.canWrite ? "announcements.intro" : "announcements.introTeam")}</p>
                {data.canWrite && data.canTeam ? (
                  <SelectField<"everyone" | "team">
                    label={t("announcements.audience")}
                    value={audience}
                    onChange={setAudience}
                    options={[
                      { value: "everyone", label: t("announcements.everyone") },
                      { value: "team", label: t("announcements.myTeam") },
                    ]}
                    error={fieldError("audience")}
                  />
                ) : null}
                <TextAreaField
                  label={t("announcements.text")}
                  hint={t("announcements.textHint")}
                  value={text}
                  onChange={setText}
                  error={fieldError("text")}
                  required
                />
                <TextField
                  label={t("announcements.until")}
                  hint={t("announcements.untilHint")}
                  type="date"
                  value={until}
                  onChange={setUntil}
                  error={fieldError("until")}
                />
                {busy ? (
                  <Button disabled>{t("announcements.posting")}</Button>
                ) : (
                  <TwoTap
                    key={`${text}|${until}|${toTeam}`}
                    main
                    again={t(toTeam ? "announcements.postSureTeam" : "announcements.postSure")}
                    onConfirm={() => void post()}
                  >
                    {t(toTeam ? "announcements.postTeam" : "announcements.post")}
                  </TwoTap>
                )}
              </>
            ) : (
              <p className="fc-muted">{t("announcements.notYours")}</p>
            )}
            <h2 className="fc-h2">{t("announcements.shownNow")}</h2>
            {data.announcements.length === 0 ? <EmptyState>{t("announcements.none")}</EmptyState> : null}
            {data.announcements.map((a) => (
              <article key={a.id} className="sh-announce__one">
                <p>{a.text}</p>
                <p className="fc-line__sub">
                  {t("announcements.by", { name: a.byName, day: dayOf(a.at) })}
                  {" · "}
                  {a.until ? t("announcements.untilDay", { day: dateName(a.until) }) : t("announcements.untilRemoved")}
                  {a.team ? ` · ${t("announcements.forTeam")}` : ""}
                </p>
                {data.canWrite || (a.team && data.canTeam) ? (
                  <TwoTap again={t("announcements.removeSure")} onConfirm={() => void remove(a.id)}>
                    {t("announcements.remove")}
                  </TwoTap>
                ) : null}
              </article>
            ))}
          </>
        )}
        <Actions>
          <Button variant="secondary" onClick={() => go("roster")}>
            {t("announcements.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
