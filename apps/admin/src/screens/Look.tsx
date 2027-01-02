import { useEffect, useState, type ChangeEvent } from "react";
import {
  ACTION_MENU_PLACES,
  Actions,
  Arranged,
  Button,
  Check,
  DENSITIES,
  FilterChips,
  KITCHEN_CARD_PARTS,
  KITCHEN_COLUMNS,
  KITCHEN_FIRSTS,
  KITCHEN_LAYOUTS,
  KITCHEN_STANDARD,
  KITCHEN_TEXTS,
  LOOK_CONTROL_SIZES,
  LOOK_CORNERS,
  LOOK_FONT_NAMES,
  LOOK_FONTS,
  LOOK_KINDS,
  LOOK_PAGE_WIDTHS,
  LOOK_TEXT_SIZES,
  MENUS_STANDARD,
  Notice,
  SIDEBAR_PLACES,
  SIZES_STANDARD,
  ScreenHeader,
  TAB_MENU_PLACES,
  TextField,
  THEME_INFO,
  THEMES,
  contrastRatio,
  loadLookFont,
  parseLook,
  rememberLook,
  textsOf,
  useAppearance,
  useLeaveWarning,
  type KitchenCardPart,
  type KitchenColumns,
  type KitchenFirst,
  type KitchenLayout,
  type KitchenLook,
  type KitchenText,
  type Look,
  type MenuPlaces,
  type LookCorners,
  type LookFont,
  type LookKind,
  type LookPair,
  type LookSizes,
  type Mode,
} from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import { lookFile, lookFileName, readLookFile } from "../look-file.ts";
import en from "../locales/en/look.json";
import { LookSamples, STANDARD_LOOK, type SamplePage } from "./LookSamples.tsx";
import { menusOrNull } from "./look-move.tsx";

const t = textsOf("admin", en);

/** Text against its background, as the server checks it (`LOOK_MIN_CONTRAST` in `@foodcost/auth`). */
const MIN_CONTRAST = 4.5;
/** What "own colours" starts from, so the first colour pair is readable. */
const START_PAIR: Record<"band" | "button", LookPair> = {
  band: { color: "#2b4c3f", text: "#ffffff" },
  button: { color: "#2b4c3f", text: "#ffffff" },
};
const LOOK_KEYS: (keyof Look)[] = ["theme", "density", "font", "corners", "band", "button", "kitchen", "menus", "sizes"];
/** Only the look's values: a saved look also carries its id and name. */
const lookOf = (l: Look): Look => Object.fromEntries(LOOK_KEYS.map((k) => [k, l[k]])) as unknown as Look;
const same = (a: Look | null, b: Look | null) => JSON.stringify(a && lookOf(a)) === JSON.stringify(b && lookOf(b));
/** A list of labels is a function, so the words are read when the screen is drawn. */
const cornerNames = (): Record<LookCorners, string> => ({ square: t("look.square"), soft: t("look.soft"), round: t("look.round") });
const layoutNames = (): Record<KitchenLayout, string> => ({ cards: t("look.kdsCards"), list: t("look.kdsList") });
const firstNames = (): Record<KitchenFirst, string> => ({
  order: t("look.kdsOrder"),
  time: t("look.kdsTime"),
  dishes: t("look.kdsDishes"),
});
const textNames = (): Record<KitchenText, string> => ({
  normal: t("look.kdsNormal"),
  large: t("look.kdsLarge"),
  larger: t("look.kdsLarger"),
});
const kindNames = (): Record<LookKind, string> => ({
  backOffice: t("look.kindBackOffice"),
  staff: t("look.kindStaff"),
  kitchen: t("look.kindKitchen"),
  customer: t("look.kindCustomer"),
});
const kindButtons = (): Record<LookKind, string> => ({
  backOffice: t("look.useForBackOffice"),
  staff: t("look.useForStaff"),
  kitchen: t("look.useForKitchen"),
  customer: t("look.useForCustomer"),
});
const NO_KIND_IDS: Record<LookKind, string | null> = { backOffice: null, staff: null, kitchen: null, customer: null };
const partNames = (): Record<KitchenCardPart, string> => ({
  guests: t("look.kdsGuests"),
  note: t("look.kdsNote"),
  kind: t("look.kdsKind"),
  times: t("look.kdsTimes"),
  addons: t("look.kdsAddons"),
  others: t("look.kdsOthers"),
});

/** A look the business keeps under a name (`SavedLook` in `@foodcost/auth`). */
interface SavedLook extends Look {
  id: string;
  name: string;
  updatedAt: number;
}

/**
 * Management > Look (ADR 0047): the business's looks. The library at the top is the looks kept under a name; the form edits
 * one of them (or a new one) and the samples beside it show whole pages in it. Save keeps it in the library; "Use for the
 * business" makes it the live look everyone gets. Owners and admins (`settings write`). A look file can be loaded into the
 * form and downloaded from it. The Templates gallery opens a saved look here by its id (`open`) on one of the sample pages (`page`).
 * A kind of screen (the back office, the staff screens, the kitchen displays, the customer screens) may follow a look of its own
 * instead ("Use for..." under the form, amendment of 2 January 2027); the list marks which look each kind follows.
 */
export function LookScreen({ open: openId, page }: { open?: string; page?: SamplePage }) {
  const [looks, setLooks] = useState<SavedLook[] | undefined>(undefined);
  const [live, setLive] = useState<Look | null>(null);
  /** The saved look the live one came from, when it still matches one. */
  const [liveId, setLiveId] = useState<string | null>(null);
  /** Per kind of screen, the saved look it follows of its own (null = it follows the business's look). */
  const [kindIds, setKindIds] = useState<Record<LookKind, string | null>>(NO_KIND_IDS);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<Look>(STANDARD_LOOK);
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const { appearance } = useAppearance();
  const [previewMode, setPreviewMode] = useState<Mode>(appearance.mode === "dark" ? "dark" : "light");
  const leave = useLeaveWarning();

  useEffect(() => {
    Promise.all([
      api<{ looks: SavedLook[] }>("/kitchen/looks"),
      api<{ look: unknown }>("/kitchen/look"),
      api<{ kinds: Record<LookKind, unknown> }>("/kitchen/look/kinds"),
    ]).then(
      ([a, b, c]) => {
        const liveLook = parseLook(b.look);
        const from = liveLook ? (a.looks.find((l) => same(l, liveLook)) ?? null) : null;
        setLooks(a.looks);
        setLive(liveLook);
        setLiveId(from?.id ?? null);
        const ids = { ...NO_KIND_IDS };
        for (const kind of LOOK_KINDS) {
          const own = parseLook(c.kinds[kind]);
          ids[kind] = own ? (a.looks.find((l) => same(l, own))?.id ?? null) : null;
        }
        setKindIds(ids);
        // Start on the look asked for, else the live look, else the first saved one, else a fresh one.
        const asked = openId ? a.looks.find((l) => l.id === openId) : undefined;
        const start = asked ?? from ?? a.looks[0] ?? null;
        if (start) open(start);
        else if (liveLook) {
          setDraft(liveLook);
          setName(t("look.liveName"));
        }
      },
      (e) => setError(errorText(e)),
    );
    // Opened again when the gallery sends another look here.
  }, [openId]);

  function open(l: SavedLook) {
    setEditingId(l.id);
    setName(l.name);
    setDraft(lookOf(l));
    loadLookFont(l.font);
    setDirty(false);
    setField(null);
  }
  function startNew(from: Look, newName: string) {
    setEditingId(null);
    setName(newName);
    setDraft(from);
    setDirty(true);
    setField(null);
    leave.onChange();
  }
  function change(patch: Partial<Look>) {
    leave.onChange();
    setNote(null);
    setDirty(true);
    setDraft((d) => ({ ...d, ...patch }));
  }
  const pairProblem = (pair: LookPair | null): string | null => {
    if (!pair) return null;
    const ratio = contrastRatio(pair.color, pair.text);
    return ratio < MIN_CONTRAST ? t("look.contrastLow", { ratio: ratio.toFixed(1), min: MIN_CONTRAST }) : null;
  };
  const faint = pairProblem(draft.band) || pairProblem(draft.button);

  async function attempt(work: () => Promise<void>) {
    setBusy(true);
    setError(null);
    setField(null);
    setNote(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiError) setField(e.field);
    } finally {
      setBusy(false);
    }
  }
  /** Keeps the draft in the library under its name and answers the saved look. */
  async function keep(as: { id: string | null; name: string }): Promise<SavedLook> {
    const sent = { ...draft, name: as.name };
    const r = as.id
      ? await api<{ look: SavedLook }>(`/kitchen/looks/${as.id}`, { method: "PUT", body: sent })
      : await api<{ look: SavedLook }>("/kitchen/looks", { method: "POST", body: sent });
    const saved = r.look;
    setLooks((list) => (as.id ? (list ?? []).map((l) => (l.id === as.id ? saved : l)) : [...(list ?? []), saved]));
    setEditingId(saved.id);
    setName(saved.name);
    setDirty(false);
    return saved;
  }
  /** Makes a look the live one for everyone. */
  async function goLive(saved: SavedLook) {
    const r = await api<{ look: unknown }>("/kitchen/look", { method: "PUT", body: lookOf(saved) });
    const look = parseLook(r.look);
    setLive(look);
    setLiveId(saved.id);
    // The page itself follows at once; everyone else at their next load.
    rememberLook(look);
  }

  /** Gives one kind of screen a saved look of its own. The back office is this page: it follows at once. */
  async function goLiveFor(kind: LookKind, saved: SavedLook) {
    const r = await api<{ look: unknown }>(`/kitchen/look/${kind}`, { method: "PUT", body: lookOf(saved) });
    setKindIds((ids) => ({ ...ids, [kind]: saved.id }));
    if (kind === "backOffice") rememberLook(parseLook(r.look));
  }
  /** The kind follows the business's look again. */
  const followBusiness = (kind: LookKind) =>
    attempt(async () => {
      await api(`/kitchen/look/${kind}`, { method: "DELETE" });
      setKindIds((ids) => ({ ...ids, [kind]: null }));
      if (kind === "backOffice") rememberLook(live);
      setNote(t("look.kindFollows", { kind: kindNames()[kind] }));
    });
  const giveTo = (kind: LookKind) =>
    attempt(async () => {
      const saved = await keep({ id: editingId, name });
      await goLiveFor(kind, saved);
      setNote(t("look.kindUses", { kind: kindNames()[kind] }));
    });

  const save = () =>
    attempt(async () => {
      const wasLive = editingId !== null && editingId === liveId;
      const kindsOfIt = editingId === null ? [] : LOOK_KINDS.filter((kind) => kindIds[kind] === editingId);
      const saved = await keep({ id: editingId, name });
      // A look a kind of screen follows goes out to that kind again, like the live one.
      for (const kind of kindsOfIt) await goLiveFor(kind, saved);
      if (wasLive) {
        await goLive(saved);
        setNote(t("look.savedLive"));
      } else if (kindsOfIt.length > 0) setNote(t("look.savedLive"));
      else setNote(t("look.savedToList"));
    });
  const saveCopy = () =>
    attempt(async () => {
      await keep({ id: null, name: t("look.copyName", { name }) });
      setNote(t("look.savedToList"));
    });
  const use = () =>
    attempt(async () => {
      const saved = await keep({ id: editingId, name });
      await goLive(saved);
      setNote(t("look.saved"));
    });
  const standard = () =>
    attempt(async () => {
      await api("/kitchen/look", { method: "DELETE" });
      setLive(null);
      setLiveId(null);
      rememberLook(null);
      setNote(t("look.standardAgain"));
    });
  const remove = (id: string) =>
    attempt(async () => {
      await api(`/kitchen/looks/${id}`, { method: "DELETE" });
      setConfirmDelete(null);
      const rest = (looks ?? []).filter((l) => l.id !== id);
      setLooks(rest);
      if (liveId === id) setLiveId(null);
      setKindIds((ids) => Object.fromEntries(LOOK_KINDS.map((kind) => [kind, ids[kind] === id ? null : ids[kind]])) as typeof ids);
      if (editingId === id) {
        const next = rest[0];
        if (next) open(next);
        else startNew(STANDARD_LOOK, "");
      }
      setNote(t("look.removed"));
    });

  function download() {
    const blob = new Blob([lookFile(draft, name)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = lookFileName(draft, name);
    a.click();
    URL.revokeObjectURL(url);
  }
  async function load(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const read = readLookFile(await file.text());
    setError(null);
    if (!read) {
      setError(t("look.notALookFile"));
      return;
    }
    // A loaded file is a new look for the list, never a change to the one open.
    startNew(read.look, read.name ?? t("look.loadedName"));
    loadLookFont(read.look.font);
    setNote(t("look.loaded"));
  }

  const editing = editingId ? (looks ?? []).find((l) => l.id === editingId) : undefined;
  const isLive = editingId !== null && editingId === liveId;
  const kindsUsingIt = editingId === null ? [] : LOOK_KINDS.filter((kind) => kindIds[kind] === editingId);

  return (
    <>
      <ScreenHeader kicker={t("look.backOffice")} title={t("look.title")} />
      <Arranged kind="backOffice" page="list" parts={[{ block: "helpLine", node: <p className="fc-line__sub">{t("look.intro")}</p> }]}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {note ? <Notice toast>{note}</Notice> : null}
        {looks === undefined ? (
          <p className="fc-muted">{t("look.loading")}</p>
        ) : (
          <div className="bo-lookpage">
            <div className="bo-lookpage__form">
              <section className="bo-lookpage__library" aria-labelledby="look-library">
                <h2 className="fc-h2" id="look-library">
                  {t("look.library")}
                </h2>
                {live === null ? <p className="fc-line__sub">{t("look.standardNow")}</p> : null}
                {live !== null && liveId === null ? <p className="fc-line__sub">{t("look.liveNotInList")}</p> : null}
                {looks.length === 0 ? <p className="fc-line__sub">{t("look.noneSaved")}</p> : null}
                <ul className="bo-lookpage__list">
                  {looks.map((l) => (
                    <li key={l.id} className="bo-lookpage__item">
                      <button
                        type="button"
                        className="bo-lookpage__name"
                        aria-pressed={l.id === editingId}
                        disabled={busy}
                        onClick={() => {
                          if (l.id === editingId) return;
                          if (dirty) {
                            setError(t("look.saveFirst"));
                            return;
                          }
                          setError(null);
                          setNote(null);
                          open(l);
                        }}
                      >
                        <span>{l.name}</span>
                        <span className="fc-line__sub">{THEME_INFO[l.theme].name}</span>
                      </button>
                      {l.id === liveId ? <span className="bo-lookpage__live">{t("look.live")}</span> : null}
                      {LOOK_KINDS.filter((kind) => kindIds[kind] === l.id).map((kind) => (
                        <span key={kind} className="bo-lookpage__live">
                          {kindNames()[kind]}
                        </span>
                      ))}
                      {confirmDelete === l.id ? (
                        <Button variant="secondary" disabled={busy} onClick={() => void remove(l.id)}>
                          {t("look.reallyDelete")}
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          disabled={busy}
                          onClick={() => {
                            setConfirmDelete(l.id);
                            window.setTimeout(() => setConfirmDelete((c) => (c === l.id ? null : c)), 4000);
                          }}
                        >
                          {t("look.delete")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
                <Actions>
                  <Button variant="secondary" disabled={busy} onClick={() => startNew(STANDARD_LOOK, "")}>
                    {t("look.newLook")}
                  </Button>
                  {dirty ? (
                    <Button
                      variant="secondary"
                      disabled={busy}
                      onClick={() => {
                        setError(null);
                        if (editing) open(editing);
                        else if (looks[0]) open(looks[0]);
                        else {
                          setDraft(STANDARD_LOOK);
                          setName("");
                          setDirty(false);
                        }
                      }}
                    >
                      {t("look.discard")}
                    </Button>
                  ) : null}
                </Actions>
              </section>
              <form
                {...leave}
                onSubmit={(e) => {
                  e.preventDefault();
                  void save();
                }}
              >
                <h2 className="fc-h2">{editing ? t("look.editing", { name: editing.name }) : t("look.newOne")}</h2>
                {isLive ? <p className="fc-line__sub">{t("look.editingLive")}</p> : null}
                {kindsUsingIt.length > 0 ? (
                  <p className="fc-line__sub">
                    {t("look.editingKinds", { kinds: kindsUsingIt.map((kind) => kindNames()[kind]).join(", ") })}
                  </p>
                ) : null}
                <TextField
                  label={t("look.name")}
                  value={name}
                  required
                  error={field === "name" ? error : null}
                  onChange={(v) => {
                    setName(v);
                    setDirty(true);
                    leave.onChange();
                  }}
                />
                <FilterChips
                  label={t("look.startingLook")}
                  value={draft.theme}
                  onChange={(theme) => change({ theme })}
                  options={THEMES.map((theme) => ({ value: theme, label: THEME_INFO[theme].name }))}
                />
                <p className="fc-line__sub">{THEME_INFO[draft.theme].description}</p>
                <FilterChips
                  label={t("look.spacing")}
                  value={draft.density}
                  onChange={(density) => change({ density })}
                  options={DENSITIES.map((d) => ({ value: d, label: d === "compact" ? t("look.compact") : t("look.comfortable") }))}
                />
                <PairChoice
                  id="band"
                  label={t("look.band")}
                  colourLabel={t("look.bandColour")}
                  textLabel={t("look.bandText")}
                  pair={draft.band}
                  problem={field === "band" || field === "bandText" ? error : pairProblem(draft.band)}
                  onChange={(band) => change({ band })}
                />
                <PairChoice
                  id="button"
                  label={t("look.button")}
                  colourLabel={t("look.buttonColour")}
                  textLabel={t("look.buttonText")}
                  pair={draft.button}
                  problem={field === "button" || field === "buttonText" ? error : pairProblem(draft.button)}
                  onChange={(button) => change({ button })}
                />
                <FilterChips<LookFont | "own">
                  label={t("look.font")}
                  value={draft.font ?? "own"}
                  onChange={(font) => {
                    const next = font === "own" ? null : font;
                    loadLookFont(next);
                    change({ font: next });
                  }}
                  options={[
                    { value: "own", label: t("look.looksOwn") },
                    ...LOOK_FONTS.map((f) => ({ value: f, label: LOOK_FONT_NAMES[f] })),
                  ]}
                />
                <FilterChips<LookCorners | "own">
                  label={t("look.corners")}
                  value={draft.corners ?? "own"}
                  onChange={(corners) => change({ corners: corners === "own" ? null : corners })}
                  options={[
                    { value: "own", label: t("look.looksOwn") },
                    ...LOOK_CORNERS.map((c) => ({ value: c, label: cornerNames()[c] })),
                  ]}
                />
                <SizesChoice sizes={draft.sizes} onChange={(sizes) => change({ sizes })} />
                <MenusChoice menus={draft.menus} onChange={(menus) => change({ menus })} />
                <KitchenChoice kitchen={draft.kitchen} onChange={(kitchen) => change({ kitchen })} />
                <div className="fc-field">
                  <label htmlFor="look-file">{t("look.importFile")}</label>
                  <input id="look-file" type="file" accept=".json,application/json" onChange={(e) => void load(e)} />
                  <span className="fc-field__hint">{t("look.importHint")}</span>
                </div>
                {dirty ? <p className="fc-line__sub">{t("look.unsaved")}</p> : null}
                <Actions>
                  <Button type="submit" disabled={busy || !!faint}>
                    {busy ? t("look.saving") : t("look.save")}
                  </Button>
                  {!isLive ? (
                    <Button variant="secondary" onClick={() => void use()} disabled={busy || !!faint}>
                      {t("look.use")}
                    </Button>
                  ) : null}
                  {editing ? (
                    <Button variant="secondary" onClick={() => void saveCopy()} disabled={busy || !!faint}>
                      {t("look.saveCopy")}
                    </Button>
                  ) : null}
                  <Button variant="secondary" onClick={download} disabled={busy}>
                    {t("look.download")}
                  </Button>
                  {live ? (
                    <Button variant="secondary" onClick={() => void standard()} disabled={busy}>
                      {t("look.backToStandard")}
                    </Button>
                  ) : null}
                </Actions>
                <fieldset className="bo-lookpage__kitchen">
                  <legend className="fc-h2">{t("look.kinds")}</legend>
                  <p className="fc-line__sub">{t("look.kindsIntro")}</p>
                  <div className="bo-lookpage__kinds">
                    {LOOK_KINDS.map((kind) => {
                      const followed = kindIds[kind] === null ? null : (looks.find((l) => l.id === kindIds[kind]) ?? null);
                      return (
                        <div key={kind} className="bo-lookpage__kind">
                          <span className="bo-lookpage__sizename">{kindNames()[kind]}</span>
                          <span className="fc-line__sub">
                            {followed ? t("look.kindFollowsLook", { name: followed.name }) : t("look.kindFollowsBusiness")}
                          </span>
                          {kindIds[kind] !== null && kindIds[kind] === editingId ? (
                            <Button variant="secondary" onClick={() => void followBusiness(kind)} disabled={busy}>
                              {t("look.stopUsingFor")}
                            </Button>
                          ) : (
                            <Button variant="secondary" onClick={() => void giveTo(kind)} disabled={busy || !!faint}>
                              {kindButtons()[kind]}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </fieldset>
              </form>
            </div>
            <div className="bo-lookpage__side">
              <FilterChips<Mode>
                label={t("look.previewMode")}
                value={previewMode}
                onChange={setPreviewMode}
                options={[
                  { value: "light", label: t("look.light") },
                  { value: "dark", label: t("look.dark") },
                ]}
              />
              <LookSamples look={draft} mode={previewMode} onMenus={(menus) => change({ menus })} startPage={page} />
            </div>
          </div>
        )}
      </Arranged>
    </>
  );
}

/**
 * Where the menus stand: the tab menu in the band or as a row under it, the action menu under the band or at the bottom of the
 * page, the sidebar at the left of a desk window or as the bottom bar. The same choices as dragging on the sample pages.
 */
function MenusChoice({ menus, onChange }: { menus: MenuPlaces | null; onChange: (menus: MenuPlaces | null) => void }) {
  const m = menus ?? MENUS_STANDARD;
  const set = (patch: Partial<MenuPlaces>) => onChange(menusOrNull({ ...m, ...patch }));
  const tabNames = (): Record<MenuPlaces["tabMenu"], string> => ({ band: t("look.tabMenuBand"), row: t("look.tabMenuRow") });
  const actionNames = (): Record<MenuPlaces["actionMenu"], string> => ({
    top: t("look.actionMenuTop"),
    bottom: t("look.actionMenuBottom"),
  });
  const sideNames = (): Record<MenuPlaces["sidebar"], string> => ({ left: t("look.sidebarLeft"), bottom: t("look.sidebarBottom") });
  return (
    <fieldset className="bo-lookpage__kitchen">
      <legend className="fc-h2">{t("look.menus")}</legend>
      <p className="fc-line__sub">{t("look.menusIntro")}</p>
      <FilterChips<MenuPlaces["tabMenu"]>
        label={t("look.tabMenu")}
        value={m.tabMenu}
        onChange={(tabMenu) => set({ tabMenu })}
        options={TAB_MENU_PLACES.map((p) => ({ value: p, label: tabNames()[p] }))}
      />
      <FilterChips<MenuPlaces["actionMenu"]>
        label={t("look.actionMenu")}
        value={m.actionMenu}
        onChange={(actionMenu) => set({ actionMenu })}
        options={ACTION_MENU_PLACES.map((p) => ({ value: p, label: actionNames()[p] }))}
      />
      <FilterChips<MenuPlaces["sidebar"]>
        label={t("look.sidebar")}
        value={m.sidebar}
        onChange={(sidebar) => set({ sidebar })}
        options={SIDEBAR_PLACES.map((p) => ({ value: p, label: sideNames()[p] }))}
      />
    </fieldset>
  );
}

/**
 * Sizes as named values: the text, the buttons and rows, and the width of a page at a desk. The standard three are kept as none,
 * so a look that chose nothing here changes nothing.
 */
function SizesChoice({ sizes, onChange }: { sizes: LookSizes | null; onChange: (sizes: LookSizes | null) => void }) {
  const z = sizes ?? SIZES_STANDARD;
  const set = (patch: Partial<LookSizes>) => {
    const next = { ...z, ...patch };
    const standard = next.text === "normal" && next.controls === "normal" && next.width === "normal";
    onChange(standard ? null : next);
  };
  const textNames = (): Record<LookSizes["text"], string> => ({
    normal: t("look.kdsNormal"),
    large: t("look.kdsLarge"),
    larger: t("look.kdsLarger"),
  });
  const controlNames = (): Record<LookSizes["controls"], string> => ({ normal: t("look.kdsNormal"), large: t("look.kdsLarge") });
  const widthNames = (): Record<LookSizes["width"], string> => ({ normal: t("look.kdsNormal"), wide: t("look.sizesWide") });
  return (
    <fieldset className="bo-lookpage__kitchen">
      <legend className="fc-h2">{t("look.sizes")}</legend>
      <p className="fc-line__sub">{t("look.sizesIntro")}</p>
      <SizeRow label={t("look.sizesText")}>
        <FilterChips<LookSizes["text"]>
          label={t("look.sizesText")}
          value={z.text}
          onChange={(text) => set({ text })}
          options={LOOK_TEXT_SIZES.map((v) => ({ value: v, label: textNames()[v] }))}
        />
      </SizeRow>
      <SizeRow label={t("look.sizesControls")}>
        <FilterChips<LookSizes["controls"]>
          label={t("look.sizesControls")}
          value={z.controls}
          onChange={(controls) => set({ controls })}
          options={LOOK_CONTROL_SIZES.map((v) => ({ value: v, label: controlNames()[v] }))}
        />
      </SizeRow>
      <SizeRow label={t("look.sizesWidth")}>
        <FilterChips<LookSizes["width"]>
          label={t("look.sizesWidth")}
          value={z.width}
          onChange={(width) => set({ width })}
          options={LOOK_PAGE_WIDTHS.map((v) => ({ value: v, label: widthNames()[v] }))}
        />
      </SizeRow>
    </fieldset>
  );
}

/** One row of the sizes: its name in front of the chips (the chips carry the same name for a screen reader). */
function SizeRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="bo-lookpage__sizerow">
      <span className="bo-lookpage__sizename" aria-hidden="true">
        {label}
      </span>
      {children}
    </div>
  );
}

/** A background and the text on it: the look's own, or a pair of the business's own with its contrast shown. */
function PairChoice({
  id,
  label,
  colourLabel,
  textLabel,
  pair,
  problem,
  onChange,
}: {
  id: "band" | "button";
  label: string;
  colourLabel: string;
  textLabel: string;
  pair: LookPair | null;
  problem: string | null;
  onChange: (pair: LookPair | null) => void;
}) {
  const ratio = pair ? contrastRatio(pair.color, pair.text) : null;
  return (
    <div className="bo-lookpage__pair">
      <FilterChips<"own" | "mine">
        label={label}
        value={pair ? "mine" : "own"}
        onChange={(v) => onChange(v === "own" ? null : (pair ?? START_PAIR[id]))}
        options={[
          { value: "own", label: t("look.looksOwn") },
          { value: "mine", label: t("look.ownColours") },
        ]}
      />
      {pair ? (
        <div className="bo-lookpage__colours">
          <div className="fc-field">
            <label htmlFor={`look-${id}-colour`}>{colourLabel}</label>
            <input
              id={`look-${id}-colour`}
              type="color"
              value={pair.color}
              onChange={(e) => onChange({ ...pair, color: e.target.value })}
            />
          </div>
          <div className="fc-field">
            <label htmlFor={`look-${id}-text`}>{textLabel}</label>
            <input
              id={`look-${id}-text`}
              type="color"
              value={pair.text}
              aria-invalid={problem ? true : undefined}
              aria-describedby={`look-${id}-note`}
              onChange={(e) => onChange({ ...pair, text: e.target.value })}
            />
          </div>
          <span id={`look-${id}-note`} className={problem ? "fc-field__error" : "fc-field__hint"}>
            {problem ?? t("look.contrast", { ratio: ratio!.toFixed(1) })}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/**
 * How a kitchen display draws its orders: cards or a list, how many across, what a card shows first, the text size and which details
 * a card shows (a tick box per detail; unticked = hidden on the display). The
 * standard choices are kept as none, so a look that chose nothing here changes nothing on a display.
 */
function KitchenChoice({ kitchen, onChange }: { kitchen: KitchenLook | null; onChange: (kitchen: KitchenLook | null) => void }) {
  const k = kitchen ?? KITCHEN_STANDARD;
  const set = (patch: Partial<KitchenLook>) => {
    const next = { ...k, ...patch };
    const standard =
      next.layout === "cards" && next.columns === null && next.first === "order" && next.text === "normal" && next.hide.length === 0;
    onChange(standard ? null : next);
  };
  const show = (part: KitchenCardPart, on: boolean) =>
    set({ hide: KITCHEN_CARD_PARTS.filter((p) => (p === part ? !on : k.hide.includes(p))) });
  return (
    <fieldset className="bo-lookpage__kitchen">
      <legend className="fc-h2">{t("look.kds")}</legend>
      <p className="fc-line__sub">{t("look.kdsIntro")}</p>
      <FilterChips<KitchenLayout>
        label={t("look.kdsLayout")}
        value={k.layout}
        onChange={(layout) => set({ layout })}
        options={KITCHEN_LAYOUTS.map((l) => ({ value: l, label: layoutNames()[l] }))}
      />
      {k.layout === "cards" ? (
        <FilterChips<"fit" | `${KitchenColumns}`>
          label={t("look.kdsColumns")}
          value={k.columns ? `${k.columns}` : "fit"}
          onChange={(v) => set({ columns: v === "fit" ? null : (Number(v) as KitchenColumns) })}
          options={[{ value: "fit", label: t("look.kdsFit") }, ...KITCHEN_COLUMNS.map((n) => ({ value: `${n}` as const, label: `${n}` }))]}
        />
      ) : null}
      <FilterChips<KitchenFirst>
        label={t("look.kdsFirst")}
        value={k.first}
        onChange={(first) => set({ first })}
        options={KITCHEN_FIRSTS.map((f) => ({ value: f, label: firstNames()[f] }))}
      />
      <FilterChips<KitchenText>
        label={t("look.kdsText")}
        value={k.text}
        onChange={(text) => set({ text })}
        options={KITCHEN_TEXTS.map((x) => ({ value: x, label: textNames()[x] }))}
      />
      <fieldset className="bo-lookpage__parts">
        <legend>{t("look.kdsShows")}</legend>
        {KITCHEN_CARD_PARTS.map((part) => (
          <Check key={part} label={partNames()[part]} checked={!k.hide.includes(part)} onChange={(on) => show(part, on)} />
        ))}
      </fieldset>
    </fieldset>
  );
}
