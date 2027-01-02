import { useEffect, useState } from "react";
import {
  Actions,
  BackLink,
  Arranged,
  Button,
  EmptyState,
  FilterChips,
  Notice,
  ScreenHeader,
  TEMPLATE_KINDS,
  THEME_INFO,
  TextField,
  hasTemplatePages,
  isTemplateKind,
  isReadyTill,
  parseLook,
  readyTemplate,
  standardTemplate,
  templatesOf,
  textsOf,
  useAppearance,
  type Look,
  type Mode,
  type Template,
  type TemplateKind,
} from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/templates.json";
import { Fitted, STANDARD_LOOK } from "./LookSamples.tsx";
import { TemplateSample, lookPageOf } from "./TemplateSamples.tsx";
import { ArrangedPage } from "./template-page.tsx";
import { gridWidthOf } from "./region-move.ts";
import { readyId, standardId, type SavedTemplate } from "./TemplateEditor.tsx";

const t = textsOf("admin", en);

/** A look the business keeps under a name (`SavedLook` in `@foodcost/auth`). */
interface SavedLook extends Look {
  id: string;
  name: string;
  updatedAt: number;
}

/** A list of labels is a function, so the words are read when the screen is drawn. */
const kindWords = (): Record<TemplateKind, [string, string]> => ({
  backOffice: [t("templates.kindBackOffice"), t("templates.kindBackOfficeHint")],
  staff: [t("templates.kindStaff"), t("templates.kindStaffHint")],
  customer: [t("templates.kindCustomer"), t("templates.kindCustomerHint")],
  till: [t("templates.kindTill"), t("templates.kindTillHint")],
});
const templateWords = (): Record<string, [string, string]> => ({
  backOffice: [t("templates.boTemplate"), t("templates.boTemplateHint")],
  list: [t("templates.list"), t("templates.listHint")],
  form: [t("templates.form"), t("templates.formHint")],
  detail: [t("templates.detail"), t("templates.detailHint")],
  kitchenDisplay: [t("templates.kitchenDisplay"), t("templates.kitchenDisplayHint")],
  menuTv: [t("templates.menuTv"), t("templates.menuTvHint")],
  guestPage: [t("templates.guestPage"), t("templates.guestPageHint")],
  waitBoard: [t("templates.waitBoard"), t("templates.waitBoardHint")],
  tillGrid: [t("templates.tillGrid"), t("templates.tillGridHint")],
  tillTicketTop: [t("templates.tillTicketTop"), t("templates.tillTicketTopHint")],
  tillFocus: [t("templates.tillFocus"), t("templates.tillFocusHint")],
});

/**
 * Management > Templates (plan "Framework for making templates", first step: the gallery). Step 1 is the kind of screen; step
 * 2 the standard templates of that kind, each drawn as a live sample page in the business's own look, and the looks the
 * business saved. A template opens on the Look page, which is the editor for now; "Create new template" starts a blank look or
 * a copy of a saved one and opens it there. Owners and admins (`settings write`), behind the back office door.
 */
export function TemplatesScreen({
  kind,
  go,
  editorOn = true,
}: {
  kind?: string;
  go: (hash: string) => void;
  /** The part `templates` (ADR 0050, fifth step): off, the gallery still shows the standard templates, but nothing opens the editor. */
  editorOn?: boolean;
}) {
  const [live, setLive] = useState<Look | null | undefined>(undefined);
  const [looks, setLooks] = useState<SavedLook[] | undefined>(undefined);
  const [templates, setTemplates] = useState<SavedTemplate[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const { appearance } = useAppearance();
  const mode: Mode = appearance.mode === "dark" ? "dark" : "light";

  useEffect(() => {
    Promise.all([
      api<{ look: unknown }>("/kitchen/look"),
      api<{ looks: SavedLook[] }>("/kitchen/looks"),
      // The library belongs to the part: closed while it is off, so it is not asked for.
      editorOn ? api<{ templates: SavedTemplate[] }>("/kitchen/templates") : Promise.resolve({ templates: [] as SavedTemplate[] }),
    ]).then(
      ([a, b, c]) => {
        setLive(parseLook(a.look));
        setLooks(b.looks);
        setTemplates(c.templates);
      },
      (e) => setError(errorText(e)),
    );
  }, [editorOn]);

  const chosen = isTemplateKind(kind) ? kind : null;
  const words = kindWords();
  return (
    <>
      <ScreenHeader
        kicker={chosen ? t("templates.title") : t("templates.backOffice")}
        title={chosen ? words[chosen][0] : t("templates.title")}
      />
      <Arranged
        kind="backOffice"
        page="list"
        parts={chosen === null ? [{ block: "helpLine", node: <p className="fc-line__sub">{t("templates.intro")}</p> }] : []}
      >
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {chosen === null ? (
          <>
            <ul className="bo-cards">
              {TEMPLATE_KINDS.map((k) => (
                <li key={k}>
                  <a href={`#templates/${k}`} className="bo-card">
                    <strong>{words[k][0]}</strong>
                    <span className="fc-line__sub">{words[k][1]}</span>
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : live === undefined || looks === undefined || templates === undefined ? (
          <p className="fc-muted">{t("templates.loading")}</p>
        ) : hasTemplatePages(chosen) ? (
          <ArrangedKindPage
            kind={chosen}
            look={live ?? STANDARD_LOOK}
            isLive={live !== null}
            templates={templates}
            mode={mode}
            go={go}
            editorOn={editorOn}
          />
        ) : (
          <KindPage kind={chosen} look={live ?? STANDARD_LOOK} isLive={live !== null} looks={looks} mode={mode} go={go} />
        )}
      </Arranged>
    </>
  );
}

/**
 * Step 2 for a kind that has a template file (back office, staff screens): the standard template and the business's own, each drawn
 * from its data, opening in the template editor; "Create new template" starts from the standard one or a copy of a saved one.
 */
function ArrangedKindPage({
  kind,
  look,
  isLive,
  templates,
  mode,
  go,
  editorOn,
}: {
  kind: TemplateKind;
  look: Look;
  isLive: boolean;
  templates: SavedTemplate[];
  mode: Mode;
  go: (hash: string) => void;
  editorOn: boolean;
}) {
  const [creating, setCreating] = useState(false);
  // With the editor off, a live template of the business's own (made while it was on) can still be put back to the standard one.
  const [liveTemplate, setLiveTemplate] = useState<Template | null>(null);
  const [putBack, setPutBack] = useState<string | null>(null);
  useEffect(() => {
    if (editorOn) return;
    api<{ template: Template | null }>(`/kitchen/template?kind=${kind}`).then(
      (r) => setLiveTemplate(r.template),
      () => setLiveTemplate(null),
    );
  }, [editorOn, kind]);
  async function backToStandard() {
    setPutBack(null);
    try {
      await api(`/kitchen/template?kind=${kind}`, { method: "DELETE" });
      setLiveTemplate(null);
      setPutBack(t("templates.putBackDone"));
    } catch (e) {
      setPutBack(errorText(e));
    }
  }
  const names = templateWords();
  const own = templates.filter((s) => s.kind === kind);
  const standard = standardTemplate(kind);
  const cards = templatesOf(kind);
  const isTill = kind === "till";
  const isBoard = kind === "customer";
  // The till's order screen and the wait time screen have no sidebar and no blocks: only their regions.
  const regionsOnly = isTill || isBoard;
  const width = kind === "backOffice" || isTill || isBoard ? "desk" : "phone";
  const firstPage = isTill ? "order" : isBoard ? "board" : "list";
  /** The standard templates of the gallery that are pages of the template file open in the editor on that page; the rest on the Look page. */
  const pageOf = (id: string): "list" | "form" | "detail" | "order" | "board" | null =>
    id === "backOffice" || id === "list"
      ? "list"
      : id === "form" || id === "detail"
        ? id
        : isReadyTill(id)
          ? "order"
          : id === "waitBoard"
            ? "board"
            : null;
  /** The till's ready-made arrangements (sixth step) are templates of their own; the first is the standard one. */
  const arrangementOf = (id: string, page: "list" | "form" | "detail" | "order" | "board") =>
    isReadyTill(id) && id !== "tillGrid" ? readyTemplate(id).pages.order! : standard.pages[page]!;
  const editorId = (id: string) => (isReadyTill(id) && id !== "tillGrid" ? readyId(id) : standardId(kind));
  return (
    <>
      <BackLink href="#templates" label={t("templates.allKinds")} />
      <p className="fc-line__sub">{isLive ? t("templates.drawnInYourLook") : t("templates.drawnInStandard")}</p>
      {editorOn ? null : (
        <Notice tone="info">
          {t("templates.editorOff")} <a href="#apps">{t("templates.editorOffApps")}</a>
        </Notice>
      )}
      {!editorOn && liveTemplate ? (
        <Actions>
          <Button variant="secondary" onClick={() => void backToStandard()}>
            {t("templates.backToStandard")}
          </Button>
        </Actions>
      ) : null}
      {putBack ? <p className="fc-line__sub">{putBack}</p> : null}
      <ul className="bo-templates">
        {cards.map((s) => {
          const page = pageOf(s.id);
          return (
            <li key={s.id} className="bo-templates__card">
              <h2 className="fc-h2">{names[s.id]?.[0]}</h2>
              <p className="fc-line__sub">{names[s.id]?.[1]}</p>
              {page ? (
                <Fitted look={look} mode={mode} width={width} noSidebar={regionsOnly}>
                  <ArrangedPage page={page} arrangement={arrangementOf(s.id, page)} width={gridWidthOf(width)} />
                </Fitted>
              ) : (
                <TemplateSample id={s.id} look={look} mode={mode} />
              )}
              {editorOn || !page ? (
                <Actions>
                  <Button
                    variant="secondary"
                    onClick={() => go(page ? `template/${editorId(s.id)}/${page}` : `look/live/${lookPageOf(s.id)}`)}
                  >
                    {t("templates.openInEditor")}
                  </Button>
                </Actions>
              ) : null}
            </li>
          );
        })}
      </ul>
      {editorOn ? (
        <section aria-labelledby="templates-own">
          <h2 className="fc-h2" id="templates-own">
            {t("templates.yourTemplates")}
          </h2>
          {own.length === 0 ? (
            <EmptyState>{t("templates.noneArranged")}</EmptyState>
          ) : (
            <ul className="bo-templates">
              {own.map((s) => (
                <li key={s.id} className="bo-templates__card">
                  <h3 className="fc-h2">{s.name}</h3>
                  <Fitted look={look} mode={mode} width={width} fold={s.sidebar} noSidebar={regionsOnly}>
                    <ArrangedPage
                      page={firstPage}
                      arrangement={s.pages[firstPage] ?? standard.pages[firstPage]!}
                      width={gridWidthOf(width)}
                    />
                  </Fitted>
                  <Actions>
                    <Button variant="secondary" onClick={() => go(`template/${s.id}/${firstPage}`)}>
                      {t("templates.openInEditor")}
                    </Button>
                  </Actions>
                </li>
              ))}
            </ul>
          )}
          {creating ? (
            <NewArranged
              kind={kind}
              templates={own}
              onMade={(id) => go(`template/${id}/${firstPage}`)}
              onCancel={() => setCreating(false)}
            />
          ) : (
            <Actions>
              <Button onClick={() => setCreating(true)}>{t("templates.createNew")}</Button>
            </Actions>
          )}
        </section>
      ) : null}
    </>
  );
}

/** A new template of a kind with a template file: a name, and the standard arrangement or a copy of a saved one; saved and opened in the editor. */
function NewArranged({
  kind,
  templates,
  onMade,
  onCancel,
}: {
  kind: TemplateKind;
  templates: SavedTemplate[];
  onMade: (id: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState<string>("blank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function make() {
    setBusy(true);
    setError(null);
    try {
      const source = templates.find((s) => s.id === from);
      const template: Template = source
        ? {
            kind: source.kind,
            sidebar: source.sidebar,
            menus: source.menus ?? "locked",
            pages: source.pages,
            ...(source.css ? { css: source.css } : {}),
          }
        : standardTemplate(kind);
      const r = await api<{ template: SavedTemplate }>("/kitchen/templates", { method: "POST", body: { ...template, name } });
      onMade(r.template.id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <form
      className="bo-templates__new"
      onSubmit={(e) => {
        e.preventDefault();
        void make();
      }}
    >
      <h3 className="fc-h2">{t("templates.newTemplate")}</h3>
      <TextField label={t("templates.name")} value={name} required error={error} onChange={setName} />
      <FilterChips
        label={t("templates.startFrom")}
        value={from}
        onChange={setFrom}
        options={[
          { value: "blank", label: t("templates.standardArrangement") },
          ...templates.map((s) => ({ value: s.id, label: t("templates.copyOf", { name: s.name }) })),
        ]}
      />
      <Actions>
        <Button type="submit" disabled={busy}>
          {busy ? t("templates.making") : t("templates.make")}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {t("templates.cancel")}
        </Button>
      </Actions>
    </form>
  );
}

/** Step 2: the templates of one kind, the business's own looks, and the way to a new one. */
function KindPage({
  kind,
  look,
  isLive,
  looks,
  mode,
  go,
}: {
  kind: TemplateKind;
  /** The look the samples are drawn in: the business's live look, else the standard one. */
  look: Look;
  isLive: boolean;
  looks: SavedLook[];
  mode: Mode;
  go: (hash: string) => void;
}) {
  const [creating, setCreating] = useState(false);
  const names = templateWords();
  const templates = templatesOf(kind);
  const firstPage = lookPageOf(templates[0]!.id);
  return (
    <>
      <BackLink href="#templates" label={t("templates.allKinds")} />
      <p className="fc-line__sub">{isLive ? t("templates.drawnInYourLook") : t("templates.drawnInStandard")}</p>
      <ul className="bo-templates">
        {templates.map((s) => (
          <li key={s.id} className="bo-templates__card">
            <h2 className="fc-h2">{names[s.id]?.[0]}</h2>
            <p className="fc-line__sub">{names[s.id]?.[1]}</p>
            <TemplateSample id={s.id} look={look} mode={mode} />
            <Actions>
              <Button variant="secondary" onClick={() => go(`look/live/${lookPageOf(s.id)}`)}>
                {t("templates.openInEditor")}
              </Button>
            </Actions>
          </li>
        ))}
      </ul>
      <section aria-labelledby="templates-own">
        <h2 className="fc-h2" id="templates-own">
          {t("templates.yourTemplates")}
        </h2>
        {looks.length === 0 ? (
          <EmptyState>{t("templates.noneOfYourOwn")}</EmptyState>
        ) : (
          <ul className="bo-templates">
            {looks.map((l) => (
              <li key={l.id} className="bo-templates__card">
                <h3 className="fc-h2">{l.name}</h3>
                <p className="fc-line__sub">{THEME_INFO[l.theme].name}</p>
                <TemplateSample id={templates[0]!.id} look={l} mode={mode} />
                <Actions>
                  <Button variant="secondary" onClick={() => go(`look/${l.id}/${firstPage}`)}>
                    {t("templates.openInEditor")}
                  </Button>
                </Actions>
              </li>
            ))}
          </ul>
        )}
        {creating ? (
          <NewTemplate looks={looks} onMade={(id) => go(`look/${id}/${firstPage}`)} onCancel={() => setCreating(false)} />
        ) : (
          <Actions>
            <Button onClick={() => setCreating(true)}>{t("templates.createNew")}</Button>
          </Actions>
        )}
      </section>
    </>
  );
}

/** A new template: a name, and a blank start or a copy of a saved look; saved to the library and opened in the editor. */
function NewTemplate({ looks, onMade, onCancel }: { looks: SavedLook[]; onMade: (id: string) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [from, setFrom] = useState<string>("blank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lookOf = (l: SavedLook): Look => ({
    theme: l.theme,
    density: l.density,
    font: l.font,
    corners: l.corners,
    band: l.band,
    button: l.button,
    kitchen: l.kitchen,
    menus: l.menus,
    sizes: l.sizes,
  });
  async function make() {
    setBusy(true);
    setError(null);
    try {
      const source = looks.find((l) => l.id === from);
      const body = { ...(source ? lookOf(source) : STANDARD_LOOK), name };
      const r = await api<{ look: SavedLook }>("/kitchen/looks", { method: "POST", body });
      onMade(r.look.id);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <form
      className="bo-templates__new"
      onSubmit={(e) => {
        e.preventDefault();
        void make();
      }}
    >
      <h3 className="fc-h2">{t("templates.newTemplate")}</h3>
      <TextField label={t("templates.name")} value={name} required error={error} onChange={setName} />
      <FilterChips
        label={t("templates.startFrom")}
        value={from}
        onChange={setFrom}
        options={[
          { value: "blank", label: t("templates.blank") },
          ...looks.map((l) => ({ value: l.id, label: t("templates.copyOf", { name: l.name }) })),
        ]}
      />
      <Actions>
        <Button type="submit" disabled={busy}>
          {busy ? t("templates.making") : t("templates.make")}
        </Button>
        <Button variant="secondary" onClick={onCancel} disabled={busy}>
          {t("templates.cancel")}
        </Button>
      </Actions>
    </form>
  );
}
