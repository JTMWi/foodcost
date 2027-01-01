import { useEffect, useState } from "react";
import {
  Actions,
  BLOCKS,
  BLOCK_SLOTS,
  BackLink,
  MENU_LOCKS,
  Body,
  Button,
  FilterChips,
  Notice,
  SIDEBAR_FOLDS,
  SLOTS,
  ScreenHeader,
  TEMPLATE_PAGES,
  TextField,
  hasTemplatePages,
  isTemplateKind,
  isTemplatePage,
  menuPlacesOf,
  parseLook,
  parseTemplate,
  rememberTemplate,
  standardTemplate,
  templateProblems,
  textsOf,
  useAppearance,
  useLeaveWarning,
  type Arrangement,
  type BlockName,
  type Look,
  type MenuLock,
  type MenuPlaces,
  type Mode,
  type SidebarFold,
  type SlotName,
  type Template,
  type TemplateKind,
  type TemplatePage,
} from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import en from "../locales/en/templateEditor.json";
import { Fitted, STANDARD_LOOK, type Sample, type SampleWidth } from "./LookSamples.tsx";
import { movingWords, slotOf, type MenuName, type Moving } from "./look-move.tsx";
import { ArrangedPage, blockNames, pageNames, slotNames, type BlockMoving } from "./template-page.tsx";

const t = textsOf("admin", en);

/** A template the business keeps under a name (`SavedTemplate` in `@foodcost/auth`). */
export interface SavedTemplate extends Template {
  id: string;
  name: string;
  updatedAt: number;
}
/** The id the gallery opens the standard template of a kind under. */
export const standardId = (kind: TemplateKind): string => `standard-${kind}`;
const kindOfStandard = (id: string): TemplateKind | null => {
  const kind = id.startsWith("standard-") ? id.slice("standard-".length) : "";
  return isTemplateKind(kind) && hasTemplatePages(kind) ? kind : null;
};
const DEVICES: Record<TemplateKind, SampleWidth[]> = { backOffice: ["desk", "tablet"], staff: ["phone", "tablet"], customer: [], till: [] };
// A template saved before the lock existed has no `menus`: it is locked, as the server reads it.
const templateOf = (s: Template): Template => ({ kind: s.kind, sidebar: s.sidebar, menus: s.menus ?? "locked", pages: s.pages });
const samePlaces = (a: MenuPlaces, b: MenuPlaces) => a.tabMenu === b.tabMenu && a.actionMenu === b.actionMenu && a.sidebar === b.sidebar;
const same = (a: Template | null, b: Template | null) => JSON.stringify(a && templateOf(a)) === JSON.stringify(b && templateOf(b));

/**
 * The template editor (plan "Framework for making templates", second step: the editor's frame). Opened from the Templates
 * gallery on a saved template or on the standard one of a kind (`#template/<id>/<page>`). The middle is a sample page drawn from
 * the template at the width of a device; every block has a grip and can be put in another slot, the inserter adds one, the
 * outline orders them and takes one off, and the checks say what keeps the template from being saved. Save keeps it in the
 * library; "Use for the business" makes it the one everyone gets. Owners and admins (`settings write`), behind the back office door.
 */
export function TemplateEditor({ id, page: startPage, go }: { id: string; page?: string; go: (hash: string) => void }) {
  const [list, setList] = useState<SavedTemplate[] | undefined>(undefined);
  const [live, setLive] = useState<Template | null>(null);
  const [look, setLook] = useState<Look>(STANDARD_LOOK);
  const [kind, setKind] = useState<TemplateKind>("backOffice");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<Template>(standardTemplate("backOffice"));
  const [history, setHistory] = useState<Template[]>([]);
  const [page, setPage] = useState<TemplatePage>("list");
  const [width, setWidth] = useState<SampleWidth>("desk");
  const [picked, setPicked] = useState<BlockName | null>(null);
  const [over, setOver] = useState<SlotName | null>(null);
  const [menuPicked, setMenuPicked] = useState<MenuName | null>(null);
  const [menuOver, setMenuOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [gone, setGone] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { appearance } = useAppearance();
  const mode: Mode = appearance.mode === "dark" ? "dark" : "light";
  const leave = useLeaveWarning();

  useEffect(() => {
    const standardKind = kindOfStandard(id);
    Promise.all([api<{ templates: SavedTemplate[] }>("/kitchen/templates"), api<{ look: unknown }>("/kitchen/look")]).then(
      async ([a, b]) => {
        setLook(parseLook(b.look) ?? STANDARD_LOOK);
        setList(a.templates);
        const saved = standardKind ? undefined : a.templates.find((s) => s.id === id);
        const k = standardKind ?? saved?.kind;
        if (!k) {
          setGone(true);
          return;
        }
        const liveNow = parseTemplate((await api<{ template: unknown }>(`/kitchen/template?kind=${k}`)).template);
        setLive(liveNow);
        setKind(k);
        setWidth(DEVICES[k][0] ?? "phone");
        setPage(isTemplatePage(k, startPage) ? startPage : (TEMPLATE_PAGES[k][0] ?? "list"));
        if (saved) {
          setEditingId(saved.id);
          setName(saved.name);
          setDraft(templateOf(saved));
        } else {
          setEditingId(null);
          setName("");
          setDraft(standardTemplate(k));
        }
        setHistory([]);
        setDirty(false);
      },
      (e) => setError(errorText(e)),
    );
    // Opened again when the gallery sends another template here.
  }, [id, startPage]);

  const isStandard = editingId === null;
  const arrangement: Arrangement = draft.pages[page] ?? standardTemplate(kind).pages[page]!;
  const problems = templateProblems(draft);
  const names = blockNames();
  const slots = slotNames();
  const pages = pageNames();
  const isLive = live !== null && same(live, draft) && !dirty;

  function change(next: Template) {
    leave.onChange();
    setNote(null);
    setDirty(true);
    setHistory((h) => [...h.slice(-29), draft]);
    setDraft(next);
  }
  function changePage(edit: (a: Arrangement) => Arrangement) {
    change({ ...draft, pages: { ...draft.pages, [page]: edit(arrangement) } });
  }
  const without = (a: Arrangement, block: BlockName): Arrangement => ({
    ...a,
    ...(Object.fromEntries(SLOTS.map((s) => [s, a[s].filter((b) => b !== block)])) as Record<SlotName, BlockName[]>),
  });
  /** Puts a block at the end of a slot (in the body, before the content so the page's own rows stay last). */
  function putIn(block: BlockName, slot: SlotName) {
    changePage((a) => {
      const rest = without(a, block);
      const list = rest[slot];
      const at = slot === "body" && block !== "content" ? list.indexOf("content") : -1;
      return { ...rest, [slot]: at < 0 ? [...list, block] : [...list.slice(0, at), block, ...list.slice(at)] };
    });
  }
  function shift(block: BlockName, by: -1 | 1) {
    changePage((a) => {
      const slot = SLOTS.find((s) => a[s].includes(block));
      if (!slot) return a;
      const list = [...a[slot]];
      const i = list.indexOf(block);
      const j = i + by;
      if (j < 0 || j >= list.length) return a;
      [list[i], list[j]] = [list[j]!, list[i]!];
      return { ...a, [slot]: list };
    });
  }
  const moving: BlockMoving = {
    block: picked,
    over,
    pick: (b) => {
      setPicked(b);
      setOver(null);
    },
    overSlot: setOver,
    drop: (slot) => {
      if (slot && picked && BLOCK_SLOTS[picked].includes(slot)) putIn(picked, slot);
      setPicked(null);
      setOver(null);
    },
  };
  // The menus' own grips, only while the template leaves them free: a move is this page's own places (none = as the Look page).
  const lookPlaces = menuPlacesOf(look);
  const pagePlaces = arrangement.menus ?? lookPlaces;
  const menuMoving: Moving = {
    menu: menuPicked,
    over: menuOver,
    pick: (m) => {
      setMenuPicked(m);
      setMenuOver(null);
    },
    overSlot: setMenuOver,
    drop: (key) => {
      const slot = slotOf(key);
      if (slot && slot.menu === menuPicked) {
        const next = { ...pagePlaces, [slot.menu]: slot.place } as MenuPlaces;
        changePage((a) => ({ ...a, menus: samePlaces(next, lookPlaces) ? null : next }));
      }
      setMenuPicked(null);
      setMenuOver(null);
    },
  };
  const sample: Sample | undefined = draft.menus === "free" ? { places: pagePlaces, width, moving: menuMoving } : undefined;
  const undo = () => {
    const last = history.at(-1);
    if (!last) return;
    setHistory((h) => h.slice(0, -1));
    setDraft(last);
    setDirty(true);
    setNote(null);
  };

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
  /** Keeps the draft in the library under its name and answers the saved template. */
  async function keep(as: { id: string | null; name: string }): Promise<SavedTemplate> {
    if (problems.length) throw new Error(t("templateEditor.fixFirst"));
    const sent = { ...templateOf(draft), name: as.name };
    const r = as.id
      ? await api<{ template: SavedTemplate }>(`/kitchen/templates/${as.id}`, { method: "PUT", body: sent })
      : await api<{ template: SavedTemplate }>("/kitchen/templates", { method: "POST", body: sent });
    const saved = r.template;
    setList((l) => (as.id ? (l ?? []).map((s) => (s.id === as.id ? saved : s)) : [...(l ?? []), saved]));
    setEditingId(saved.id);
    setName(saved.name);
    setDirty(false);
    if (!as.id) go(`template/${saved.id}/${page}`);
    return saved;
  }
  /** Makes a template the one everyone gets, and lays what it says on this page at once. */
  async function goLive(template: Template) {
    const r = await api<{ template: unknown }>("/kitchen/template", { method: "PUT", body: templateOf(template) });
    const now = parseTemplate(r.template);
    setLive(now);
    if (kind) rememberTemplate(kind, now, "backOffice");
  }
  const save = () =>
    attempt(async () => {
      const wasLive = live !== null && editingId !== null && same(live, (list ?? []).find((s) => s.id === editingId) ?? null);
      const saved = await keep({ id: editingId, name });
      if (wasLive) {
        await goLive(saved);
        setNote(t("templateEditor.savedLive"));
      } else setNote(t("templateEditor.savedToList"));
    });
  const saveCopy = () =>
    attempt(async () => {
      await keep({ id: null, name: isStandard ? name : t("templateEditor.copyName", { name }) });
      setNote(t("templateEditor.savedToList"));
    });
  const use = () =>
    attempt(async () => {
      const saved = await keep({ id: editingId, name });
      await goLive(saved);
      setNote(t("templateEditor.used"));
    });
  const standardAgain = () =>
    attempt(async () => {
      await api(`/kitchen/template?kind=${kind}`, { method: "DELETE" });
      setLive(null);
      if (kind) rememberTemplate(kind, null, "backOffice");
      setNote(t("templateEditor.standardAgain"));
    });
  const remove = () =>
    attempt(async () => {
      if (!editingId) return;
      await api(`/kitchen/templates/${editingId}`, { method: "DELETE" });
      setConfirmDelete(false);
      setNote(t("templateEditor.removed"));
      go(`templates/${kind}`);
    });

  const problemWords = () =>
    problems.map((p) => {
      const v = { page: pages[p.page], block: p.block ? names[p.block] : "", slot: p.slot ? slots[p.slot] : "" };
      return p.problem === "noContent"
        ? t("templateEditor.problemNoContent", v)
        : p.problem === "contentTwice"
          ? t("templateEditor.problemContentTwice", v)
          : p.problem === "contentOutsideBody"
            ? t("templateEditor.problemContentOutsideBody", v)
            : p.problem === "twice"
              ? t("templateEditor.problemTwice", v)
              : t("templateEditor.problemNotAllowed", v);
    });
  const onPage = new Set(SLOTS.flatMap((s) => arrangement[s]));
  const addable = BLOCKS.filter((b) => b !== "content" && !onPage.has(b));
  const lockNames: Record<MenuLock, string> = {
    locked: t("templateEditor.menusSame"),
    free: t("templateEditor.menusFree"),
  };
  const foldNames: Record<SidebarFold, string> = {
    open: t("templateEditor.sidebarOpen"),
    folded: t("templateEditor.sidebarFolded"),
    auto: t("templateEditor.sidebarAuto"),
  };
  const deviceNames: Partial<Record<SampleWidth, string>> = {
    phone: t("templateEditor.phone"),
    tablet: t("templateEditor.tablet"),
    desk: t("templateEditor.desk"),
  };

  return (
    <>
      <ScreenHeader
        kicker={t("templateEditor.kicker")}
        title={isStandard ? t("templateEditor.standardName") : name || t("templateEditor.standardName")}
        actionMenu={
          list === undefined || gone ? undefined : isStandard ? (
            <Button onClick={() => void saveCopy()} disabled={busy}>
              {busy ? t("templateEditor.saving") : t("templateEditor.saveCopy")}
            </Button>
          ) : (
            <>
              <Button onClick={() => void save()} disabled={busy}>
                {busy ? t("templateEditor.saving") : t("templateEditor.save")}
              </Button>
              <Button variant="secondary" onClick={() => void use()} disabled={busy || isLive}>
                {t("templateEditor.use")}
              </Button>
            </>
          )
        }
      />
      <Body>
        <BackLink href={`#templates/${kind}`} label={t("templateEditor.backToKind")} />
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {note ? <Notice toast>{note}</Notice> : null}
        {gone ? (
          <Notice tone="error">{t("templateEditor.gone")}</Notice>
        ) : list === undefined ? (
          <p className="fc-muted">{t("templateEditor.loading")}</p>
        ) : (
          <form
            className="bo-lookpage bo-editor"
            {...leave}
            onSubmit={(e) => {
              e.preventDefault();
              void (isStandard ? saveCopy() : save());
            }}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              if (picked) moving.drop(null);
              if (menuPicked) menuMoving.drop(null);
            }}
          >
            <div className="bo-lookpage__form">
              {isStandard ? <p className="fc-line__sub">{t("templateEditor.standardIntro")}</p> : null}
              {isLive ? <p className="fc-line__sub">{t("templateEditor.live")}</p> : null}
              {dirty ? <p className="fc-line__sub">{t("templateEditor.unsaved")}</p> : null}
              <TextField
                label={t("templateEditor.name")}
                value={name}
                required
                error={field === "name" ? error : null}
                onChange={(v) => {
                  setName(v);
                  setDirty(true);
                  leave.onChange();
                }}
              />
              <FilterChips<SidebarFold>
                label={t("templateEditor.sidebar")}
                value={draft.sidebar}
                onChange={(sidebar) => change({ ...draft, sidebar })}
                options={SIDEBAR_FOLDS.map((f) => ({ value: f, label: foldNames[f] }))}
              />
              <p className="fc-field__hint">{t("templateEditor.sidebarHint")}</p>
              <FilterChips<MenuLock>
                label={t("templateEditor.menus")}
                value={draft.menus}
                onChange={(menus) => {
                  menuMoving.drop(null);
                  change({ ...draft, menus });
                }}
                options={MENU_LOCKS.map((m) => ({ value: m, label: lockNames[m] }))}
              />
              {draft.menus === "locked" ? (
                <p className="fc-field__hint">{t("templateEditor.menusLocked")}</p>
              ) : (
                <>
                  <p className="fc-field__hint">{t("templateEditor.menusFreeHint")}</p>
                  {arrangement.menus ? (
                    <p className="fc-line__sub">
                      {t("templateEditor.menusOwn", { page: pages[page] })}{" "}
                      <button type="button" className="fc-chip" onClick={() => changePage((a) => ({ ...a, menus: null }))}>
                        {t("templateEditor.menusAsLook")}
                      </button>
                    </p>
                  ) : null}
                </>
              )}
              <section aria-labelledby="editor-add">
                <h2 className="fc-h2" id="editor-add">
                  {t("templateEditor.addBlock")}
                </h2>
                {addable.length === 0 ? (
                  <p className="fc-line__sub">{t("templateEditor.allAdded")}</p>
                ) : (
                  <div className="fc-chips">
                    {addable.map((b) => (
                      <button
                        key={b}
                        type="button"
                        className="fc-chip"
                        onClick={() => putIn(b, BLOCK_SLOTS[b].includes("body") ? "body" : BLOCK_SLOTS[b][0]!)}
                      >
                        {t("templateEditor.add", { block: names[b] })}
                      </button>
                    ))}
                  </div>
                )}
              </section>
              <section aria-labelledby="editor-outline">
                <h2 className="fc-h2" id="editor-outline">
                  {t("templateEditor.outline")}
                </h2>
                {SLOTS.map((slot) => (
                  <div key={slot} className="bo-editor__slot">
                    <h3 className="bo-editor__slotName">{slots[slot]}</h3>
                    {arrangement[slot].length === 0 ? (
                      <p className="fc-line__sub">{t("templateEditor.slotEmpty")}</p>
                    ) : (
                      <ul className="bo-editor__blocks">
                        {arrangement[slot].map((b, i) => (
                          <li key={b} className="bo-editor__block">
                            <span>{names[b]}</span>
                            <span className="bo-editor__tools">
                              <button
                                type="button"
                                className="fc-chip"
                                aria-label={t("templateEditor.up", { block: names[b] })}
                                disabled={i === 0}
                                onClick={() => shift(b, -1)}
                              >
                                ↑
                              </button>
                              <button
                                type="button"
                                className="fc-chip"
                                aria-label={t("templateEditor.down", { block: names[b] })}
                                disabled={i === arrangement[slot].length - 1}
                                onClick={() => shift(b, 1)}
                              >
                                ↓
                              </button>
                              {b === "content" ? null : (
                                <button
                                  type="button"
                                  className="fc-chip"
                                  aria-label={t("templateEditor.remove", { block: names[b] })}
                                  onClick={() => changePage((a) => without(a, b))}
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </section>
              <section aria-labelledby="editor-checks">
                <h2 className="fc-h2" id="editor-checks">
                  {t("templateEditor.checks")}
                </h2>
                {problems.length === 0 ? (
                  <p className="fc-line__sub">{t("templateEditor.allFine")}</p>
                ) : (
                  <ul className="bo-editor__problems">
                    {problemWords().map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
              </section>
              <Actions>
                <Button variant="secondary" onClick={undo} disabled={history.length === 0 || busy}>
                  {t("templateEditor.undo")}
                </Button>
                {live !== null ? (
                  <Button variant="secondary" onClick={() => void standardAgain()} disabled={busy}>
                    {t("templateEditor.backToStandard")}
                  </Button>
                ) : null}
                {isStandard ? null : confirmDelete ? (
                  <Button variant="secondary" disabled={busy} onClick={() => void remove()}>
                    {t("templateEditor.reallyDelete")}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={() => {
                      setConfirmDelete(true);
                      window.setTimeout(() => setConfirmDelete(false), 4000);
                    }}
                  >
                    {t("templateEditor.delete")}
                  </Button>
                )}
              </Actions>
            </div>
            <div className="bo-lookpage__side bo-lookpage__samples">
              <FilterChips<TemplatePage>
                label={t("templateEditor.page")}
                value={page}
                onChange={(p) => {
                  setPage(p);
                  moving.drop(null);
                  menuMoving.drop(null);
                }}
                options={TEMPLATE_PAGES[kind].map((p) => ({ value: p, label: pages[p] }))}
              />
              <FilterChips<SampleWidth>
                label={t("templateEditor.device")}
                value={width}
                onChange={setWidth}
                options={DEVICES[kind].map((d) => ({ value: d, label: deviceNames[d] ?? d }))}
              />
              <Fitted
                look={look}
                mode={mode}
                width={width}
                fold={draft.sidebar}
                menus={sample ? arrangement.menus : null}
                sample={sample}
                live
              >
                <ArrangedPage page={page} arrangement={arrangement} editing={{ moving, ...(sample ? { sample } : {}) }} />
              </Fitted>
              <p role="status" className="fc-line__sub">
                {picked ? t("templateEditor.moving", { block: names[picked] }) : menuPicked ? movingWords()[menuPicked] : ""}
              </p>
              <p className="fc-line__sub">{t("templateEditor.sampleOnly")}</p>
            </div>
          </form>
        )}
      </Body>
    </>
  );
}
