import { useEffect, useState } from "react";
import { EmptyState, Actions, Body, Button, Notice, ScreenHeader, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api, problemOf, type Position, type Site } from "../api.ts";
import { weekdayName } from "../days.ts";
import { loadSite, saveSite } from "../roster.ts";
import en from "../locales/en/needs.json";

const t = textsOf("shifts", en);

interface Need {
  positionId: string;
  weekday: number;
  count: number;
}
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

/** How many people a site needs in each position on each weekday. The roster marks the days that have fewer. */
export function NeedsForm({ go }: { go: (path: string) => void }) {
  const [base, setBase] = useState<{ sites: Site[]; positions: Position[] } | null>(null);
  const [siteId, setSiteId] = useState(loadSite);
  const [typed, setTyped] = useState<Record<string, string> | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([api<Site[]>("/kitchen/sites"), api<Position[]>("/kitchen/positions")]).then(
      ([sites, positions]) => {
        setBase({ sites, positions });
        setSiteId((kept) => (sites.some((s) => s.id === kept) ? kept : (sites[0]?.id ?? "")));
      },
      (e: unknown) => setProblem(problemOf(e).message),
    );
  }, []);
  useEffect(() => {
    if (!base || !siteId) return;
    setTyped(null);
    api<{ needs: Need[] }>(`/kitchen/roster/needs?siteId=${encodeURIComponent(siteId)}`).then(
      ({ needs }) => setTyped(Object.fromEntries(needs.map((n) => [`${n.positionId}|${n.weekday}`, String(n.count)]))),
      (e: unknown) => setProblem(problemOf(e).message),
    );
  }, [base, siteId]);

  async function save() {
    if (!base || !typed) return;
    setBusy(true);
    setProblem(null);
    setSaved(false);
    // An empty field needs nobody; what isn't a number goes as typed, and the server says what is wrong with it.
    const needs = base.positions.flatMap((p) =>
      WEEKDAYS.flatMap((weekday) => {
        const text = (typed[`${p.id}|${weekday}`] ?? "").trim();
        if (text === "" || text === "0") return [];
        return [{ positionId: p.id, weekday, count: Number.isFinite(Number(text)) ? Number(text) : text }];
      }),
    );
    try {
      await api("/kitchen/roster/needs", { method: "PUT", body: { siteId, needs } });
      setSaved(true);
    } catch (e) {
      setProblem(problemOf(e).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ScreenHeader kicker={t("needs.roster")} title={t("needs.staffingNeeds")} />
      <Body>
        {problem ? (
          <Notice tone="error" toast>
            {problem}
          </Notice>
        ) : null}
        {saved ? <Notice>{t("needs.saved")}</Notice> : null}
        {!base ? (
          problem ? null : (
            <p>{t("needs.loading")}</p>
          )
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <p className="fc-lead">{t("needs.howManyPeople")}</p>
            {base.sites.length > 1 ? (
              <SelectField
                label={t("needs.site")}
                value={siteId}
                onChange={(id) => {
                  setSiteId(id);
                  saveSite(id);
                  setSaved(false);
                }}
                options={base.sites.map((s) => ({ value: s.id, label: s.name }))}
              />
            ) : null}
            {base.positions.length === 0 ? <EmptyState>{t("needs.addPositionsFirst")}</EmptyState> : null}
            {!typed ? (
              <p>{t("needs.loading")}</p>
            ) : (
              base.positions.map((p) => (
                <fieldset key={p.id} className="sh-needs">
                  <legend className="fc-h2">{p.name}</legend>
                  <div className="sh-needs__days">
                    {WEEKDAYS.map((weekday) => (
                      <TextField
                        key={weekday}
                        label={t("needs.positionOnDay", { position: p.name, day: weekdayName(weekday) })}
                        value={typed[`${p.id}|${weekday}`] ?? ""}
                        onChange={(v) => {
                          setTyped((all) => ({ ...all, [`${p.id}|${weekday}`]: v }));
                          setSaved(false);
                        }}
                        inputMode="numeric"
                      />
                    ))}
                  </div>
                </fieldset>
              ))
            )}
            <Actions>
              <Button type="submit" disabled={busy || !typed}>
                {t("needs.save")}
              </Button>
              <Button variant="secondary" onClick={() => go("roster")}>
                {t("needs.back")}
              </Button>
            </Actions>
          </form>
        )}
      </Body>
    </>
  );
}
