import { useEffect, useState } from "react";
import {
  Actions,
  BackLink,
  Body,
  Button,
  EmptyState,
  FilterChips,
  Notice,
  ScreenHeader,
  TEMPLATE_KINDS,
  THEME_INFO,
  TextField,
  isTemplateKind,
  parseLook,
  templatesOf,
  textsOf,
  useAppearance,
  type Look,
  type Mode,
  type TemplateKind,
} from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import en from "../locales/en/templates.json";
import { STANDARD_LOOK } from "./LookSamples.tsx";
import { TemplateSample, lookPageOf } from "./TemplateSamples.tsx";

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
export function TemplatesScreen({ kind, go }: { kind?: string; go: (hash: string) => void }) {
  const [live, setLive] = useState<Look | null | undefined>(undefined);
  const [looks, setLooks] = useState<SavedLook[] | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const { appearance } = useAppearance();
  const mode: Mode = appearance.mode === "dark" ? "dark" : "light";

  useEffect(() => {
    Promise.all([api<{ look: unknown }>("/kitchen/look"), api<{ looks: SavedLook[] }>("/kitchen/looks")]).then(
      ([a, b]) => {
        setLive(parseLook(a.look));
        setLooks(b.looks);
      },
      (e) => setError(errorText(e)),
    );
  }, []);

  const chosen = isTemplateKind(kind) ? kind : null;
  const words = kindWords();
  return (
    <>
      <ScreenHeader
        kicker={chosen ? t("templates.title") : t("templates.backOffice")}
        title={chosen ? words[chosen][0] : t("templates.title")}
      />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {chosen === null ? (
          <>
            <p className="fc-line__sub">{t("templates.intro")}</p>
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
        ) : live === undefined || looks === undefined ? (
          <p className="fc-muted">{t("templates.loading")}</p>
        ) : (
          <KindPage kind={chosen} look={live ?? STANDARD_LOOK} isLive={live !== null} looks={looks} mode={mode} go={go} />
        )}
      </Body>
    </>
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
