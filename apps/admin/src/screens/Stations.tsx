import { useState, type FormEvent } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  useRecord,
} from "@foodcost/ui";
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
  course: string | null;
  plateMinutes: number | null;
  addons?: Addon[];
}
interface Addon {
  id?: string;
  name: string;
  ingredientId: string;
  qty: number;
  unit: string;
}
interface Course {
  id: string;
  name: string;
}
interface Loaded {
  stations: Station[];
  dishes: Dish[];
  courses?: Course[];
  ingredients?: { id: string; name: string }[];
  units?: string[];
  noticeMinutes?: number;
}
const said = (e: unknown) => (e instanceof Error && e.message ? e.message : t("stations.failed"));

/**
 * The kitchen stations of a site and the station that makes each dish there (ADR 0029, amendment "stations"). A dish is given its
 * station one at a time, or a whole category at once. Managers change this like they change screens; others only read it.
 */
export function StationsScreen({ role }: { role: string }) {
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

  async function setUpBar() {
    await change(async () => {
      const done = await api<{ stations: number; menuGroups: number; wasteReasons: number }>("/kitchen/stations/bar", {
        method: "POST",
        body: { siteId },
      });
      return done.stations || done.menuGroups || done.wasteReasons ? t("stations.barDone", { ...done }) : t("stations.barNothing");
    });
  }
  const usual = () => [t("stations.usual1"), t("stations.usual2"), t("stations.usual3"), t("stations.usual4"), t("stations.usual5")];
  async function addUsual() {
    await change(async () => {
      const done = await api<{ added: number }>("/kitchen/stations/defaults", { method: "POST", body: { siteId, names: usual() } });
      return done.added ? t("stations.usualAdded", { count: done.added }) : t("stations.usualNothing");
    });
  }

  return (
    <RecordGate record={record}>
      {(loaded) => {
        const { stations, dishes } = loaded!;
        const courses = loaded!.courses ?? [];
        const courseOptions = [{ value: "", label: t("stations.noCourse") }, ...courses.map((c) => ({ value: c.id, label: c.name }))];
        const courseName = (id: string | null) => courses.find((c) => c.id === id)?.name ?? "";
        const nameOf = (id: string | null) => stations.find((s) => s.id === id)?.name ?? "";
        const options = [{ value: "", label: t("stations.noStation") }, ...stations.map((s) => ({ value: s.id, label: s.name }))];
        const categories = [...new Set(dishes.map((d) => d.category ?? ""))].sort((a, b) =>
          a === "" ? 1 : b === "" ? -1 : a.localeCompare(b),
        );
        return (
          <>
            {message ? <Notice tone="info">{message}</Notice> : null}
            {failed ? (
              <Notice tone="error" toast>
                {failed}
              </Notice>
            ) : null}
            {canWrite ? null : <p className="fc-line__sub">{t("stations.readOnly")}</p>}
            {stations.length === 0 ? <EmptyState>{t("stations.none")}</EmptyState> : null}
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
            {canWrite ? (
              <section>
                <p className="fc-line__sub">{t("stations.usualHint", { names: usual().join(", ") })}</p>
                <Actions>
                  <Button variant="secondary" onClick={() => void addUsual()}>
                    {t("stations.usualAdd")}
                  </Button>
                </Actions>
                <p className="fc-line__sub">{t("stations.barHint")}</p>
                <Actions>
                  <Button variant="secondary" onClick={() => void setUpBar()}>
                    {t("stations.barSetUp")}
                  </Button>
                </Actions>
              </section>
            ) : null}
            {canWrite ? <CoursesForm key={`courses-${reload}`} courses={courses} change={change} /> : null}
            {canWrite ? (
              <NoticeForm key={`notice-${loaded!.noticeMinutes ?? 2}`} minutes={loaded!.noticeMinutes ?? 2} change={change} />
            ) : null}
            {
              <section>
                <h2>{t("stations.dishesTitle")}</h2>
                <p className="fc-line__sub">{t("stations.dishesHint")}</p>
                <p className="fc-line__sub">{t("stations.serviceHint")}</p>
                {dishes.length === 0 ? <EmptyState>{t("stations.noDishes")}</EmptyState> : null}
                {categories.map((category) => {
                  const title = category || t("stations.noCategory");
                  return (
                    <section key={category}>
                      <h3>{title}</h3>
                      {canWrite ? (
                        <SelectField
                          label={category ? t("stations.wholeCourse", { category }) : t("stations.wholeCourseNone")}
                          value="-"
                          onChange={(v) =>
                            void change(async () => {
                              const done = await api<{ changed: number }>("/kitchen/stations/category", {
                                method: "PUT",
                                body: { siteId, category, course: v || null },
                              });
                              return done.changed ? t("stations.categoryDone", { count: done.changed }) : t("stations.courseNothing");
                            })
                          }
                          options={[{ value: "-", label: t("stations.wholeCourseChoose") }, ...courseOptions]}
                        />
                      ) : null}
                      {canWrite && stations.length > 0 ? (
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
                            <div key={d.id} className="bo-screen">
                              <strong>{d.name}</strong>
                              {stations.length > 0 ? (
                                <SelectField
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
                              ) : null}
                              <SelectField
                                label={t("stations.courseOf", { name: d.name })}
                                value={d.course ?? ""}
                                onChange={(v) =>
                                  void change(async () => {
                                    await api("/kitchen/stations/dish", {
                                      method: "PUT",
                                      body: { siteId, menuItemId: d.id, course: v || null },
                                    });
                                    return v
                                      ? t("stations.courseDone", { dish: d.name, course: courseName(v) })
                                      : t("stations.courseGone", { dish: d.name });
                                  })
                                }
                                options={courseOptions}
                              />
                              <MinutesField
                                key={d.plateMinutes ?? "none"}
                                dish={d}
                                save={(plateMinutes) =>
                                  change(async () => {
                                    await api("/kitchen/stations/dish", {
                                      method: "PUT",
                                      body: { siteId, menuItemId: d.id, plateMinutes },
                                    });
                                    return plateMinutes
                                      ? t("stations.minutesDone", { dish: d.name, count: plateMinutes })
                                      : t("stations.minutesGone", { dish: d.name });
                                  })
                                }
                              />
                              <AddonsForm
                                key={`addons-${reload}`}
                                dish={d}
                                ingredients={loaded!.ingredients ?? []}
                                units={loaded!.units ?? []}
                                save={(addons) =>
                                  change(async () => {
                                    await api("/kitchen/stations/dish", { method: "PUT", body: { siteId, menuItemId: d.id, addons } });
                                    return t("stations.addonsSaved", { dish: d.name });
                                  })
                                }
                              />
                            </div>
                          ) : (
                            <Line
                              key={d.id}
                              label={d.name}
                              sub={[courseName(d.course), d.plateMinutes ? t("stations.minutes", { count: d.plateMinutes }) : ""]
                                .filter(Boolean)
                                .join(", ")}
                              value={nameOf(d.stationId) || t("stations.noStation")}
                            />
                          ),
                        )}
                    </section>
                  );
                })}
              </section>
            }
          </>
        );
      }}
    </RecordGate>
  );
}

/** Minutes from accepting the order to the plate, for one dish. Saved with its own button, which shows once the number was changed. */
function MinutesField({ dish, save }: { dish: Dish; save: (minutes: number | null) => Promise<void> }) {
  const was = dish.plateMinutes ? String(dish.plateMinutes) : "";
  const [text, setText] = useState(was);
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const n = Number(text.trim());
        if (text.trim() && (!Number.isInteger(n) || n < 1 || n > 240)) return setError(t("stations.minutesWrong"));
        setError(null);
        void save(text.trim() ? n : null);
      }}
    >
      <TextField label={t("stations.minutesOf", { name: dish.name })} value={text} onChange={setText} inputMode="numeric" error={error} />
      {text.trim() !== was ? (
        <Actions>
          <Button type="submit" label={t("stations.minutesSaveNamed", { name: dish.name })}>
            {t("stations.minutesSave")}
          </Button>
        </Actions>
      ) : null}
    </form>
  );
}

/**
 * What an order of one dish can get on top: a name, the ingredient it is and how much of it one portion gets. Marking the dish done on
 * a kitchen display takes that from the stock with the dish. Closed until asked for; one save for the whole list.
 */
function AddonsForm({
  dish,
  ingredients,
  units,
  save,
}: {
  dish: Dish;
  ingredients: { id: string; name: string }[];
  units: string[];
  save: (addons: Addon[]) => Promise<void>;
}) {
  const had = dish.addons ?? [];
  const [list, setList] = useState<(Omit<Addon, "qty"> & { qty: string })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (!list)
    return (
      <>
        <p className="fc-line__sub">
          {had.length ? t("stations.addonsOf", { names: had.map((a) => a.name).join(", ") }) : t("stations.addonsNone")}
        </p>
        <Actions>
          <Button
            variant="secondary"
            label={t("stations.addonsChangeNamed", { name: dish.name })}
            onClick={() => setList(had.map((a) => ({ ...a, qty: String(a.qty) })))}
          >
            {t("stations.addonsChange")}
          </Button>
        </Actions>
      </>
    );
  const set = (i: number, patch: Partial<(typeof list)[number]>) => setList(list.map((a, n) => (n === i ? { ...a, ...patch } : a)));
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        const out: Addon[] = [];
        for (const a of list) {
          const qty = Number(a.qty.trim().replace(",", "."));
          if (!a.name.trim() || !a.ingredientId || !a.unit || !Number.isFinite(qty) || qty <= 0) return setError(t("stations.addonWrong"));
          out.push({ ...(a.id ? { id: a.id } : {}), name: a.name.trim(), ingredientId: a.ingredientId, qty, unit: a.unit });
        }
        setError(null);
        void save(out);
      }}
    >
      <p className="fc-line__sub">{t("stations.addonsHint")}</p>
      {list.map((a, i) => (
        <div key={a.id ?? `new-${i}`} className="bo-screen">
          <TextField label={t("stations.addonName", { number: i + 1 })} value={a.name} onChange={(v) => set(i, { name: v })} />
          <SelectField
            label={t("stations.addonIngredient", { number: i + 1 })}
            value={a.ingredientId}
            onChange={(v) => set(i, { ingredientId: v })}
            options={[{ value: "", label: t("stations.addonChoose") }, ...ingredients.map((x) => ({ value: x.id, label: x.name }))]}
          />
          <TextField
            label={t("stations.addonQty", { number: i + 1 })}
            value={a.qty}
            onChange={(v) => set(i, { qty: v })}
            inputMode="decimal"
          />
          <SelectField
            label={t("stations.addonUnit", { number: i + 1 })}
            value={a.unit}
            onChange={(v) => set(i, { unit: v })}
            options={[{ value: "", label: t("stations.addonChoose") }, ...units.map((u) => ({ value: u, label: u }))]}
          />
          <Actions>
            <Button
              variant="secondary"
              label={t("stations.addonRemoveNamed", { number: i + 1 })}
              onClick={() => setList(list.filter((_, n) => n !== i))}
            >
              {t("stations.addonRemove")}
            </Button>
          </Actions>
        </div>
      ))}
      {error ? <Notice tone="error">{error}</Notice> : null}
      <Actions>
        <Button variant="secondary" onClick={() => setList([...list, { name: "", ingredientId: "", qty: "", unit: "" }])}>
          {t("stations.addonAdd")}
        </Button>
        <Button type="submit" label={t("stations.addonsSaveNamed", { name: dish.name })}>
          {t("stations.addonsSave")}
        </Button>
        <Button variant="secondary" onClick={() => setList(null)}>
          {t("stations.cancel")}
        </Button>
      </Actions>
    </form>
  );
}

/** How long the person who booked an order has to confirm a message from the kitchen before the others who book orders get it. */
function NoticeForm({ minutes, change }: { minutes: number; change: (send: () => Promise<string>) => Promise<void> }) {
  const [text, setText] = useState(String(minutes));
  const [error, setError] = useState<string | null>(null);
  return (
    <section>
      <h2>{t("stations.noticeTitle")}</h2>
      <p className="fc-line__sub">{t("stations.noticeHint")}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const n = Number(text.trim());
          if (!Number.isInteger(n) || n < 1 || n > 30) return setError(t("stations.noticeWrong"));
          setError(null);
          void change(async () => {
            await api("/kitchen/stations/notice", { method: "PUT", body: { minutes: n } });
            return t("stations.noticeSaved", { count: n });
          });
        }}
      >
        <TextField label={t("stations.noticeMinutes")} value={text} onChange={setText} inputMode="numeric" error={error} />
        {text.trim() !== String(minutes) ? (
          <Actions>
            <Button type="submit">{t("stations.noticeSave")}</Button>
          </Actions>
        ) : null}
      </form>
    </section>
  );
}

/** The business's list of courses, in the order they are served: rename, take out, add, move up. One save for the whole list. */
function CoursesForm({ courses, change }: { courses: Course[]; change: (send: () => Promise<string>) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ id?: string; name: string }[]>(courses);
  if (!open)
    return (
      <section>
        <h2>{t("stations.coursesTitle")}</h2>
        <p className="fc-line__sub">{courses.map((c) => c.name).join(", ") || t("stations.coursesNone")}</p>
        <Actions>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            {t("stations.coursesChange")}
          </Button>
        </Actions>
      </section>
    );
  const set = (i: number, name: string) => setList(list.map((c, n) => (n === i ? { ...c, name } : c)));
  return (
    <section>
      <h2>{t("stations.coursesTitle")}</h2>
      <p className="fc-line__sub">{t("stations.coursesHint")}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void change(async () => {
            await api("/kitchen/stations/courses", { method: "PUT", body: { courses: list.filter((c) => c.name.trim()) } });
            return t("stations.coursesSaved");
          });
        }}
      >
        {list.map((c, i) => (
          <div key={c.id ?? `new-${i}`} className="bo-screen">
            <TextField label={t("stations.courseNumber", { number: i + 1 })} value={c.name} onChange={(v) => set(i, v)} />
            <Actions>
              {i > 0 ? (
                <Button
                  variant="secondary"
                  label={t("stations.courseUpNamed", { name: c.name })}
                  onClick={() => setList(list.map((x, n) => (n === i - 1 ? c : n === i ? list[i - 1]! : x)))}
                >
                  {t("stations.courseUp")}
                </Button>
              ) : null}
              <Button
                variant="secondary"
                label={t("stations.courseOutNamed", { name: c.name })}
                onClick={() => setList(list.filter((_, n) => n !== i))}
              >
                {t("stations.courseOut")}
              </Button>
            </Actions>
          </div>
        ))}
        <Actions>
          <Button variant="secondary" onClick={() => setList([...list, { name: "" }])}>
            {t("stations.courseAdd")}
          </Button>
          <Button type="submit">{t("stations.coursesSave")}</Button>
          <Button variant="secondary" onClick={() => (setList(courses), setOpen(false))}>
            {t("stations.cancel")}
          </Button>
        </Actions>
      </form>
    </section>
  );
}
