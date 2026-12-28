import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Actions,
  Body,
  Button,
  DENSITIES,
  FilterChips,
  Line,
  LOOK_CORNERS,
  LOOK_FONT_NAMES,
  LOOK_FONTS,
  Notice,
  ScreenHeader,
  THEME_INFO,
  THEMES,
  applyLook,
  contrastRatio,
  loadLookFont,
  parseLook,
  rememberLook,
  textsOf,
  useAppearance,
  useLeaveWarning,
  type Look,
  type LookCorners,
  type LookFont,
  type LookPair,
  type Mode,
} from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import { lookFile, readLookFile } from "../look-file.ts";
import en from "../locales/en/look.json";

const t = textsOf("admin", en);

/** Text against its background, as the server checks it (`LOOK_MIN_CONTRAST` in `@foodcost/auth`). */
const MIN_CONTRAST = 4.5;
const FRESH: Look = { theme: "ticket", density: "comfortable", font: null, corners: null, band: null, button: null };
/** What "own colours" starts from, so the first colour pair is readable. */
const START_PAIR: Record<"band" | "button", LookPair> = {
  band: { color: "#2b4c3f", text: "#ffffff" },
  button: { color: "#2b4c3f", text: "#ffffff" },
};
const same = (a: Look | null, b: Look | null) => JSON.stringify(a) === JSON.stringify(b);
/** A list of labels is a function, so the words are read when the screen is drawn. */
const cornerNames = (): Record<LookCorners, string> => ({ square: t("look.square"), soft: t("look.soft"), round: t("look.round") });

/**
 * Management > Look (ADR 0047): the business's look for everyone, with a live preview. Owners and admins (`settings write`).
 * Nothing is saved until Save; a look file can be loaded into the form and downloaded from it.
 */
export function LookScreen() {
  const [saved, setSaved] = useState<Look | null | undefined>(undefined);
  const [draft, setDraft] = useState<Look>(FRESH);
  const [error, setError] = useState<string | null>(null);
  const [field, setField] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { appearance } = useAppearance();
  const [previewMode, setPreviewMode] = useState<Mode>(appearance.mode === "dark" ? "dark" : "light");
  const leave = useLeaveWarning();

  useEffect(() => {
    api<{ look: unknown }>("/kitchen/look").then(
      (a) => {
        const look = parseLook(a.look);
        setSaved(look);
        setDraft(look ?? FRESH);
      },
      (e) => setError(errorText(e)),
    );
  }, []);

  function change(patch: Partial<Look>) {
    leave.onChange();
    setNote(null);
    setDraft((d) => ({ ...d, ...patch }));
  }
  const pairProblem = (pair: LookPair | null): string | null => {
    if (!pair) return null;
    const ratio = contrastRatio(pair.color, pair.text);
    return ratio < MIN_CONTRAST ? t("look.contrastLow", { ratio: ratio.toFixed(1), min: MIN_CONTRAST }) : null;
  };
  const faint = pairProblem(draft.band) || pairProblem(draft.button);
  const dirty = saved !== undefined && !same(draft, saved);

  async function save() {
    setBusy(true);
    setError(null);
    setField(null);
    setNote(null);
    try {
      const r = await api<{ look: unknown }>("/kitchen/look", { method: "PUT", body: draft });
      const look = parseLook(r.look);
      setSaved(look);
      if (look) setDraft(look);
      // The page itself follows at once; everyone else at their next load.
      rememberLook(look);
      setNote(t("look.saved"));
    } catch (e) {
      setError(errorText(e));
      if (e instanceof ApiError) setField(e.field);
    } finally {
      setBusy(false);
    }
  }
  async function standard() {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await api("/kitchen/look", { method: "DELETE" });
      setSaved(null);
      setDraft(FRESH);
      rememberLook(null);
      setNote(t("look.standardAgain"));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const blob = new Blob([lookFile(draft)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `look-${draft.theme}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }
  async function load(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    const look = readLookFile(await file.text());
    setError(null);
    if (!look) {
      setError(t("look.notALookFile"));
      return;
    }
    change(look);
    setNote(t("look.loaded"));
  }

  return (
    <>
      <ScreenHeader kicker={t("look.backOffice")} title={t("look.title")} />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {note ? <Notice toast>{note}</Notice> : null}
        <p className="fc-line__sub">{t("look.intro")}</p>
        {saved === undefined ? (
          <p className="fc-muted">{t("look.loading")}</p>
        ) : (
          <div className="bo-look">
            <form
              className="bo-look__form"
              onSubmit={(e) => {
                e.preventDefault();
                void save();
              }}
            >
              {saved === null ? <p className="fc-line__sub">{t("look.standardNow")}</p> : null}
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
                options={[{ value: "own", label: t("look.looksOwn") }, ...LOOK_FONTS.map((f) => ({ value: f, label: LOOK_FONT_NAMES[f] }))]}
              />
              <FilterChips<LookCorners | "own">
                label={t("look.corners")}
                value={draft.corners ?? "own"}
                onChange={(corners) => change({ corners: corners === "own" ? null : corners })}
                options={[{ value: "own", label: t("look.looksOwn") }, ...LOOK_CORNERS.map((c) => ({ value: c, label: cornerNames()[c] }))]}
              />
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
                <Button variant="secondary" onClick={download} disabled={busy}>
                  {t("look.download")}
                </Button>
                {saved ? (
                  <Button variant="secondary" onClick={() => void standard()} disabled={busy}>
                    {t("look.backToStandard")}
                  </Button>
                ) : null}
              </Actions>
            </form>
            <div className="bo-look__side">
              <FilterChips<Mode>
                label={t("look.previewMode")}
                value={previewMode}
                onChange={setPreviewMode}
                options={[
                  { value: "light", label: t("look.light") },
                  { value: "dark", label: t("look.dark") },
                ]}
              />
              <Preview look={draft} mode={previewMode} />
            </div>
          </div>
        )}
      </Body>
    </>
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
    <div className="bo-look__pair">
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
        <div className="bo-look__colours">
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

/** Sample pieces of a page in the look being made: the same parts as every screen, in a box that carries the look's values. */
function Preview({ look, mode }: { look: Look; mode: Mode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) applyLook(box.current, look, mode);
  }, [look, mode]);
  return (
    <div
      ref={box}
      className="bo-look__preview"
      data-fc-theme={look.theme}
      data-fc-mode={mode}
      data-fc-density={look.density}
      aria-label={t("look.preview")}
      role="img"
    >
      <div className="fc-header">
        <div className="fc-header__kicker">{t("look.previewKicker")}</div>
        <h1 className="fc-header__title">{t("look.previewTitle")}</h1>
      </div>
      <div className="fc-body bo-look__previewBody">
        <div className="fc-chips">
          <span className="fc-chip" aria-pressed="true">
            {t("look.previewAll")}
          </span>
          <span className="fc-chip">{t("look.previewFood")}</span>
          <span className="fc-chip">{t("look.previewNonfood")}</span>
        </div>
        <Line status="good" label={t("look.previewLine1")} value="€3.24" />
        <Line status="good" label={t("look.previewLine2")} value="€1.36" />
        <Line status="bad" label={t("look.previewLine3")} value="€1.18" />
        <div className="fc-field">
          <label>{t("look.previewField")}</label>
          <input type="text" readOnly value={t("look.previewFieldValue")} tabIndex={-1} />
        </div>
        <div className="fc-actions">
          <span className="fc-button">{t("look.previewButton")}</span>
          <span className="fc-button fc-button--secondary">{t("look.previewSecondary")}</span>
        </div>
      </div>
    </div>
  );
}
