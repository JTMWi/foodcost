import { useCallback, useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, Line, LinkLine, Notice, ScreenHeader, TextField, textsOf } from "@foodcost/ui";
import { api, changesPeople, problemOf, type Position } from "../api.ts";
import type { Company } from "../App.tsx";
import { Check, TwoTap } from "../form.tsx";
import en from "../locales/en/positions.json";

const t = textsOf("shifts", en);

/** The ten colours a position can have, by name, in the order of their numbers (1 to 10). */
const COLOUR_NAMES = () => [
  t("positions.red"),
  t("positions.orange"),
  t("positions.ochre"),
  t("positions.green"),
  t("positions.teal"),
  t("positions.blue"),
  t("positions.indigo"),
  t("positions.purple"),
  t("positions.pink"),
  t("positions.grey"),
];

/** The jobs a shift can be for. A business starts with none, and can take the usual five in one tap. */
export function PositionList({ company, go }: { company: Company; go: (path: string) => void }) {
  const [positions, setPositions] = useState<Position[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  // Null while the list is for opening a position; a set of ids while positions are being chosen for deletion.
  const [chosen, setChosen] = useState<Set<string> | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const edits = changesPeople(company.role);

  const load = useCallback(
    () =>
      api<Position[]>(`/kitchen/positions${archived ? "?archived=1" : ""}`).then(setPositions, (e: unknown) => setProblem(problemOf(e))),
    [archived],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function send(path: string, body: unknown) {
    setBusy(true);
    setProblem(null);
    try {
      await api(path, { method: "POST", body });
      setName("");
      await load();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }

  async function deleteChosen() {
    if (!chosen || chosen.size === 0) return;
    setBusy(true);
    setProblem(null);
    setSaid(null);
    try {
      const done = await api<{ deleted: string[]; archived: string[] }>("/kitchen/positions/delete", {
        method: "POST",
        body: { ids: [...chosen] },
      });
      setSaid(
        [
          done.deleted.length > 0 ? t("positions.deleted", { count: done.deleted.length }) : null,
          done.archived.length > 0
            ? t("positions.archivedInstead", { count: done.archived.length, names: done.archived.join(", ") })
            : null,
        ]
          .filter(Boolean)
          .join(" "),
      );
      setChosen(null);
      await load();
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }
  const choose = (id: string, on: boolean) =>
    setChosen((now) => {
      const next = new Set(now);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const active = positions?.filter((p) => !p.archived) ?? [];
  return (
    <>
      <ScreenHeader kicker={company.name} title={t("positions.positions")} />
      <Body>
        {problem && problem.field !== "name" ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {said ? <Notice toast>{said}</Notice> : null}
        {!positions ? (
          <p>{t("positions.loading")}</p>
        ) : (
          <>
            {positions.length === 0 ? (
              <EmptyState>{edits ? t("positions.noPositionsYetAddYourOwn") : t("positions.noPositionsYet")}</EmptyState>
            ) : null}
            {positions.map((p) => {
              const sub = p.archived ? t("positions.archived") : undefined;
              const value = t("positions.people", { count: p.people });
              if (chosen)
                return (
                  <Check
                    key={p.id}
                    label={p.name}
                    hint={[sub, value].filter(Boolean).join(" · ")}
                    checked={chosen.has(p.id)}
                    onChange={(on) => choose(p.id, on)}
                  />
                );
              return edits ? (
                <LinkLine
                  key={p.id}
                  href={`#positions/${p.id}`}
                  label={
                    <>
                      <span className={`sh-dot sh-pos--${p.color}`} aria-hidden="true" />
                      {p.name}
                    </>
                  }
                  sub={sub}
                  value={value}
                  onOpen={() => go(`positions/${p.id}`)}
                />
              ) : (
                <Line key={p.id} label={p.name} sub={sub} value={value} />
              );
            })}
            {edits && chosen ? (
              <>
                <p className="fc-muted">{t("positions.deleteHint")}</p>
                <Actions>
                  {chosen.size > 0 ? (
                    <TwoTap
                      key={chosen.size}
                      again={t("positions.yesDelete", { count: chosen.size })}
                      onConfirm={() => void deleteChosen()}
                    >
                      {t("positions.deleteChosen", { count: chosen.size })}
                    </TwoTap>
                  ) : null}
                  <Button variant="secondary" disabled={busy} onClick={() => setChosen(null)}>
                    {t("positions.cancel")}
                  </Button>
                </Actions>
              </>
            ) : null}
            {edits && !chosen && positions.length > 0 ? (
              <Actions>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setChosen(new Set());
                    setSaid(null);
                  }}
                >
                  {t("positions.selectToDelete")}
                </Button>
              </Actions>
            ) : null}
            {edits && !chosen ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void send("/kitchen/positions", { name });
                }}
              >
                <h2 className="fc-h2">{t("positions.addAPosition")}</h2>
                <TextField
                  label={t("positions.name")}
                  value={name}
                  onChange={setName}
                  error={problem?.field === "name" ? problem.message : null}
                  required
                />
                <Actions>
                  <Button type="submit" disabled={busy}>
                    {t("positions.add")}
                  </Button>
                  {active.length === 0 ? (
                    <Button variant="secondary" disabled={busy} onClick={() => void send("/kitchen/positions/usual", {})}>
                      {t("positions.addTheUsualFive")}
                    </Button>
                  ) : null}
                </Actions>
              </form>
            ) : null}
            <Check label={t("positions.showArchivedPositions")} checked={archived} onChange={setArchived} />
          </>
        )}
      </Body>
    </>
  );
}

/** Rename a position, or put it away: people keep it, new shifts can't use it. */
export function PositionForm({ id, go }: { id: string; go: (path: string) => void }) {
  const [position, setPosition] = useState<Position | null>(null);
  const [name, setName] = useState("");
  const [color, setColor] = useState(1);
  const [problem, setProblem] = useState<{ message: string; field: string | null } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<Position[]>("/kitchen/positions?archived=1").then(
      (all) => {
        const found = all.find((p) => p.id === id);
        if (!found) return setProblem({ message: t("positions.thatPositionIsntInTheList"), field: null });
        setPosition(found);
        setName(found.name);
        setColor(found.color);
      },
      (e: unknown) => setProblem(problemOf(e)),
    );
  }, [id]);

  async function save(body: { name?: string; archived?: boolean; color?: number }) {
    setBusy(true);
    setProblem(null);
    try {
      await api(`/kitchen/positions/${id}`, { method: "PATCH", body });
      go("positions");
    } catch (e) {
      setProblem(problemOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("positions.positions")} title={position?.name ?? t("positions.position")} />
      <Body>
        {problem && problem.field !== "name" ? (
          <Notice tone="error" toast>
            {problem.message}
          </Notice>
        ) : null}
        {position ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save({ name, color });
            }}
          >
            <TextField
              label={t("positions.name")}
              value={name}
              onChange={setName}
              error={problem?.field === "name" ? problem.message : null}
              required
            />
            <fieldset className="sh-swatches">
              <legend>{t("positions.colour")}</legend>
              {COLOUR_NAMES().map((colourName, i) => (
                <label key={colourName} className={`sh-swatch sh-pos--${i + 1}`}>
                  <input
                    type="radio"
                    name="position-colour"
                    aria-label={colourName}
                    checked={color === i + 1}
                    onChange={() => setColor(i + 1)}
                  />
                </label>
              ))}
            </fieldset>
            <p className="fc-muted">{t("positions.colourHint")}</p>
            <p className="fc-muted">
              {position.archived ? t("positions.thisPositionIsArchivedPeopleKeep") : t("positions.archivingKeepsItOnThePeople")}
            </p>
            <Actions>
              <Button type="submit" disabled={busy}>
                {t("positions.save")}
              </Button>
              <Button variant="secondary" disabled={busy} onClick={() => void save({ archived: !position.archived })}>
                {position.archived ? t("positions.bringBack") : t("positions.archive")}
              </Button>
              <Button variant="secondary" onClick={() => go("positions")}>
                {t("positions.back")}
              </Button>
            </Actions>
          </form>
        ) : !problem ? (
          <p>{t("positions.loading")}</p>
        ) : null}
      </Body>
    </>
  );
}
