import { useEffect, useState } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, SelectField, textsOf, ToggleChips } from "@foodcost/ui";
import {
  api,
  AUTHORITIES,
  problemOf,
  type Authority,
  type ManagerLink,
  type PeopleList as PeopleAnswer,
  type Person,
  type TeamView,
} from "../api.ts";
import en from "../locales/en/managers.json";

const t = textsOf("shifts", en);
const authorityName = (a: Authority): string =>
  ({ plan: t("managers.plan"), timeoff: t("managers.timeoff"), swaps: t("managers.swaps"), timesheets: t("managers.timesheets") })[a];
/** "Shifts and time off", or "everything" for a manager who decides all four. */
const whatText = (list: Authority[]) =>
  list.length === AUTHORITIES.length
    ? t("managers.allOfIt")
    : AUTHORITIES.filter((a) => list.includes(a))
        .map(authorityName)
        .join(", ");

type Row = { key: number; managerId: string; authorities: Authority[] };

/** On a person's page: their main manager and any other managers, each with what they decide (ADR 0036). */
export function PersonManagers({ personId }: { personId: string }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [main, setMain] = useState("");
  const [extra, setExtra] = useState<Row[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<PeopleAnswer>("/kitchen/people"), api<{ managers: Record<string, ManagerLink[]> }>("/kitchen/people/managers")]).then(
      ([all, links]) => {
        setPeople(all.people.filter((p) => p.id !== personId));
        const mine = links.managers[personId] ?? [];
        setMain(mine.find((m) => m.main)?.managerId ?? "");
        setExtra(mine.filter((m) => !m.main).map((m, i) => ({ key: i, managerId: m.managerId, authorities: m.authorities })));
      },
      (e: unknown) => setProblem(problemOf(e).message),
    );
  }, [personId]);

  if (!people) return problem ? <Notice tone="error">{problem}</Notice> : <p>{t("managers.loading")}</p>;
  const options = (taken: string[]) => [
    { value: "", label: t("managers.chooseSomeone") },
    ...people.filter((p) => !taken.includes(p.id)).map((p) => ({ value: p.id, label: p.name })),
  ];
  const change = (key: number, patch: Partial<Row>) => {
    setSaved(false);
    setExtra(extra.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  };

  async function save() {
    setBusy(true);
    setProblem(null);
    setSaved(false);
    try {
      await api(`/kitchen/people/${personId}/managers`, {
        method: "PUT",
        body: {
          main: main || null,
          extra: extra.filter((r) => r.managerId).map((r) => ({ managerId: r.managerId, authorities: r.authorities })),
        },
      });
      setSaved(true);
    } catch (e) {
      setProblem(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2 className="fc-h2">{t("managers.managers")}</h2>
      <p className="fc-muted">{t("managers.lead")}</p>
      {problem ? <Notice tone="error">{problem}</Notice> : null}
      {saved ? <Notice toast>{t("managers.saved")}</Notice> : null}
      <SelectField
        label={t("managers.main")}
        value={main}
        onChange={(v) => {
          setSaved(false);
          setMain(v);
        }}
        options={[
          { value: "", label: t("managers.nobody") },
          ...people.filter((p) => !extra.some((r) => r.managerId === p.id)).map((p) => ({ value: p.id, label: p.name })),
        ]}
      />
      {extra.map((r) => (
        <div key={r.key} className="sh-template">
          <SelectField
            label={t("managers.extra")}
            value={r.managerId}
            onChange={(v) => change(r.key, { managerId: v })}
            options={options([main, ...extra.filter((x) => x.key !== r.key).map((x) => x.managerId)])}
          />
          <ToggleChips
            label={t("managers.decides")}
            options={AUTHORITIES.map((a) => ({ value: a, label: authorityName(a) }))}
            value={r.authorities}
            onChange={(v) => change(r.key, { authorities: v as Authority[] })}
          />
          <Button variant="secondary" onClick={() => setExtra(extra.filter((x) => x.key !== r.key))}>
            {t("managers.remove")}
          </Button>
        </div>
      ))}
      <Actions>
        <Button type="submit" disabled={busy}>
          {t("managers.save")}
        </Button>
        <Button
          variant="secondary"
          disabled={!main || extra.length >= 5}
          onClick={() => {
            setSaved(false);
            setExtra([...extra, { key: Math.max(-1, ...extra.map((r) => r.key)) + 1, managerId: "", authorities: ["timeoff"] }]);
          }}
        >
          {t("managers.addAnother")}
        </Button>
      </Actions>
      {!main ? <p className="fc-muted">{t("managers.needMain")}</p> : null}
    </form>
  );
}

/** Who reports to whom: each person under their main manager, other managers named beside them. */
export function ManagerChart({ go }: { go: (path: string) => void }) {
  const [data, setData] = useState<{ people: Person[]; links: Record<string, ManagerLink[]> } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([api<PeopleAnswer>("/kitchen/people"), api<{ managers: Record<string, ManagerLink[]> }>("/kitchen/people/managers")]).then(
      ([all, links]) => setData({ people: all.people, links: links.managers }),
      (e: unknown) => setProblem(problemOf(e).message),
    );
  }, []);

  const header = <ScreenHeader kicker={t("managers.managers")} title={t("managers.chart")} />;
  if (!data)
    return (
      <>
        {header}
        <Body>{problem ? <Notice tone="error">{problem}</Notice> : <p>{t("managers.loading")}</p>}</Body>
      </>
    );
  const name = new Map(data.people.map((p) => [p.id, p.name]));
  const mainOf = (id: string) => data.links[id]?.find((m) => m.main)?.managerId;
  const known = (id: string | undefined): id is string => !!id && name.has(id);
  const below = (managerId: string) => data.people.filter((p) => mainOf(p.id) === managerId);
  const tops = data.people.filter((p) => !known(mainOf(p.id)));
  const any = Object.keys(data.links).length > 0;

  function branch(p: Person, depth: number, seen: string[]): React.ReactNode {
    const others = (data!.links[p.id] ?? []).filter((m) => !m.main && name.has(m.managerId));
    return (
      <li key={p.id}>
        <Line
          label={p.name}
          sub={
            others.map((m) => t("managers.alsoDecides", { name: name.get(m.managerId)!, what: whatText(m.authorities) })).join("; ") ||
            undefined
          }
          value=""
        />
        {depth < 12 && !seen.includes(p.id) && below(p.id).length > 0 ? (
          <ul className="sh-list">{below(p.id).map((c) => branch(c, depth + 1, [...seen, p.id]))}</ul>
        ) : null}
      </li>
    );
  }

  return (
    <>
      {header}
      <Body>
        <p className="fc-muted">{t("managers.chartLead")}</p>
        {!any ? <p>{t("managers.nobodyYet")}</p> : <ul className="sh-list">{tops.map((p) => branch(p, 0, []))}</ul>}
        <Actions>
          <Button variant="secondary" onClick={() => go("people")}>
            {t("managers.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

/** On My shifts: your own managers and your team. Nothing is drawn for a person with neither. */
export function MyTeamCard() {
  const [view, setView] = useState<TeamView | null>(null);
  useEffect(() => {
    api<TeamView>("/kitchen/my/team").then(setView, () => setView(null));
  }, []);
  if (!view || (view.managers.length === 0 && view.team.length === 0)) return null;
  return (
    <>
      {view.managers.length > 0 ? (
        <>
          <h2 className="fc-h2">{t("managers.yourManagers")}</h2>
          {view.managers.map((m) => (
            <Line key={m.id} label={m.name} sub={m.main ? undefined : whatText(m.authorities)} value="" />
          ))}
        </>
      ) : null}
      {view.team.length > 0 ? (
        <>
          <h2 className="fc-h2">{t("managers.yourTeam")}</h2>
          {view.team.map((p) => (
            <Line key={p.id} label={p.name} value="" />
          ))}
        </>
      ) : null}
    </>
  );
}
