import { useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, RecordGate, ScreenHeader, SelectField, TextField, textsOf, useRecord } from "@foodcost/ui";
import { api, may } from "../api.ts";
import en from "../locales/en/stations.json";

const t = textsOf("admin", en);

interface Site {
  id: string;
  name: string;
}
interface Station {
  id: string;
  name: string;
  dishes: number;
}
interface Dish {
  id: string;
  name: string;
  category: string | null;
  stationId: string | null;
}
interface Loaded {
  stations: Station[];
  dishes: Dish[];
}
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("stations.failed"));

/**
 * The kitchen stations of a site and the station that makes each dish there (ADR 0029, amendment "stations"). A dish is given its
 * station one at a time, or a whole category at once. Managers change this like they change screens; others only read it.
 */
export function StationsScreen({ role, go }: { role: string; go: (path: string) => void }) {
  const sites = useRecord<Site[]>(() => api<Site[]>("/kitchen/sites"), "station-sites");
  const [chosen, setChosen] = useState<string | null>(null);
  return (
    <>
      <ScreenHeader kicker={t("stations.backOffice")} title={t("stations.title")} />
      <Body>
        <p className="fc-line__sub">{t("stations.intro")}</p>
        <RecordGate record={sites}>
          {(loaded) => {
            const list = loaded!;
            const siteId = chosen && list.some((s) => s.id === chosen) ? chosen : (list[0]?.id ?? "");
            return (
              <>
                {list.length > 1 ? (
                  <SelectField
                    label={t("stations.site")}
                    value={siteId}
                    onChange={setChosen}
                    options={list.map((s) => ({ value: s.id, label: s.name }))}
                  />
                ) : null}
                {siteId ? <SiteStations key={siteId} siteId={siteId} canWrite={may(role, "device", "write")} /> : null}
              </>
            );
          }}
        </RecordGate>
        <Actions>
          <Button variant="secondary" onClick={() => go("home")}>
            {t("stations.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}

function SiteStations({ siteId, canWrite }: { siteId: string; canWrite: boolean }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<Loaded>(
    () => api<Loaded>(`/kitchen/stations?siteId=${encodeURIComponent(siteId)}`),
    `stations-${siteId}-${reload}`,
  );
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  /** One change: sends it, says what happened and reads the list again. */
  async function change(send: () => Promise<string>) {
    setFailed(null);
    setMessage(null);
    try {
      setMessage(await send());
      setRenaming(null);
      setRemoving(null);
      setReload((n) => n + 1);
    } catch (e) {
      setFailed(said(e));
    }
  }
  async function add(e: FormEvent) {
    e.preventDefault();
    setNameError(null);
    setMessage(null);
    try {
      await api("/kitchen/stations", { method: "POST", body: { siteId, name } });
      setMessage(t("stations.added", { name: name.trim() }));
      setName("");
      setReload((n) => n + 1);
    } catch (err) {
      setNameError(said(err));
    }
  }

  return (
    <RecordGate record={record}>
      {(loaded) => {
        const { stations, dishes } = loaded!;
        const nameOf = (id: string | null) => stations.find((s) => s.id === id)?.name ?? "";
        const options = [{ value: "", label: t("stations.noStation") }, ...stations.map((s) => ({ value: s.id, label: s.name }))];
        const categories = [...new Set(dishes.map((d) => d.category ?? ""))].sort((a, b) =>
          a === "" ? 1 : b === "" ? -1 : a.localeCompare(b),
        );
        return (
          <>
            {message ? <Notice tone="info">{message}</Notice> : null}
            {failed ? <Notice tone="error">{failed}</Notice> : null}
            {canWrite ? null : <p className="fc-line__sub">{t("stations.readOnly")}</p>}
            {stations.length === 0 ? <p>{t("stations.none")}</p> : null}
            {stations.map((s) => (
              <div key={s.id} className="bo-screen">
                <Line label={s.name} sub={t("stations.dishes", { count: s.dishes })} value="" />
                {canWrite && renaming?.id === s.id ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void change(async () => {
                        await api(`/kitchen/stations/${s.id}`, { method: "PATCH", body: { name: renaming.name } });
                        return t("stations.renamed", { name: renaming.name.trim() });
                      });
                    }}
                  >
                    <TextField
                      label={t("stations.name")}
                      value={renaming.name}
                      onChange={(v) => setRenaming({ id: s.id, name: v })}
                      required
                    />
                    <Actions>
                      <Button type="submit">{t("stations.save")}</Button>
                      <Button variant="secondary" onClick={() => setRenaming(null)}>
                        {t("stations.cancel")}
                      </Button>
                    </Actions>
                  </form>
                ) : canWrite && removing === s.id ? (
                  <>
                    <p className="fc-line__sub">{t("stations.removeHint")}</p>
                    <Actions>
                      <Button
                        onClick={() =>
                          void change(async () => {
                            await api(`/kitchen/stations/${s.id}`, { method: "DELETE" });
                            return t("stations.removed", { name: s.name });
                          })
                        }
                      >
                        {t("stations.removeSure", { name: s.name })}
                      </Button>
                      <Button variant="secondary" onClick={() => setRemoving(null)}>
                        {t("stations.cancel")}
                      </Button>
                    </Actions>
                  </>
                ) : canWrite ? (
                  <Actions>
                    <Button
                      variant="secondary"
                      onClick={() => setRenaming({ id: s.id, name: s.name })}
                      label={t("stations.renameNamed", { name: s.name })}
                    >
                      {t("stations.rename")}
                    </Button>
                    <Button variant="secondary" onClick={() => setRemoving(s.id)} label={t("stations.removeNamed", { name: s.name })}>
                      {t("stations.remove")}
                    </Button>
                  </Actions>
                ) : null}
              </div>
            ))}
            {canWrite ? (
              <form onSubmit={(e) => void add(e)}>
                <TextField
                  label={t("stations.new")}
                  value={name}
                  onChange={setName}
                  hint={t("stations.newHint")}
                  error={nameError}
                  required
                />
                <Actions>
                  <Button type="submit">{t("stations.add")}</Button>
                </Actions>
              </form>
            ) : null}
            {stations.length > 0 ? (
              <section>
                <h2>{t("stations.dishesTitle")}</h2>
                <p className="fc-line__sub">{t("stations.dishesHint")}</p>
                {dishes.length === 0 ? <p>{t("stations.noDishes")}</p> : null}
                {categories.map((category) => {
                  const title = category || t("stations.noCategory");
                  return (
                    <section key={category}>
                      <h3>{title}</h3>
                      {canWrite ? (
                        <SelectField
                          label={category ? t("stations.whole", { category }) : t("stations.wholeNone")}
                          value="-"
                          onChange={(v) =>
                            void change(async () => {
                              const done = await api<{ changed: number }>("/kitchen/stations/category", {
                                method: "PUT",
                                body: { siteId, category, stationId: v || null },
                              });
                              return done.changed ? t("stations.categoryDone", { count: done.changed }) : t("stations.categoryNothing");
                            })
                          }
                          options={[{ value: "-", label: t("stations.wholeChoose") }, ...options]}
                        />
                      ) : null}
                      {dishes
                        .filter((d) => (d.category ?? "") === category)
                        .map((d) =>
                          canWrite ? (
                            <SelectField
                              key={d.id}
                              label={t("stations.stationOf", { name: d.name })}
                              value={d.stationId ?? ""}
                              onChange={(v) =>
                                void change(async () => {
                                  await api("/kitchen/stations/dish", {
                                    method: "PUT",
                                    body: { siteId, menuItemId: d.id, stationId: v || null },
                                  });
                                  return v
                                    ? t("stations.dishDone", { dish: d.name, station: nameOf(v) })
                                    : t("stations.dishNone", { dish: d.name });
                                })
                              }
                              options={options}
                            />
                          ) : (
                            <Line key={d.id} label={d.name} value={nameOf(d.stationId) || t("stations.noStation")} />
                          ),
                        )}
                    </section>
                  );
                })}
              </section>
            ) : null}
          </>
        );
      }}
    </RecordGate>
  );
}
