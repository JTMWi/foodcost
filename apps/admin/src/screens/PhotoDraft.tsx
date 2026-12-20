import { useState, type ChangeEvent, type FormEvent } from "react";
import { Actions, Button, Notice, SelectField, TextField, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/photoDraft.json";
import { asPoints, said, type Point } from "./floor-shared.ts";
import { shrinkPhoto } from "./photo-shrink.ts";

const t = textsOf("admin", en);

export const PHOTOS_MIN = 3;
export const PHOTOS_MAX = 12;

/** How sure the reader said it was (each text written out, so `pnpm texts` can see it is used). */
function sureness(confidence: "low" | "medium" | "high"): string {
  switch (confidence) {
    case "low":
      return t("photoDraft.confidence_low");
    case "medium":
      return t("photoDraft.confidence_medium");
    case "high":
      return t("photoDraft.confidence_high");
  }
}

interface Reading {
  outline: { x: number; y: number }[];
  openings: { kind: "door" | "window"; wall: number; along: number; width: number }[];
  pieces?: unknown[];
  tables?: unknown[];
  confidence: "low" | "medium" | "high";
  notes: string;
}
interface Draft {
  walls: { points: Point[]; thickness: number }[];
  items: { kind: "door" | "window"; x: number; y: number; w: number; h: number; rotation: number }[];
  pieces: { kind: string; x: number; y: number; w: number; h: number; rotation: number }[];
  tables: { shape: "round" | "square" | "rect"; seats: number; x: number; y: number; w: number; h: number }[];
  lengths: number[];
  metresAcross: number;
  scaled: boolean;
}
interface Anchor {
  wall: number;
  metres: number;
}

/**
 * Draw the walls, doors and windows of a room from photos (plan doc "Kitchen floor plan from photos"). The photos are made small here,
 * sent once, and come back as a draft that is only drawn on this screen: nothing is on the plan until the person keeps it. `hasDrawing`
 * says the plan already has walls, doors or windows, which a kept draft then replaces only when the person ticks so.
 */
export function PhotoDraft({
  siteId,
  room,
  hasDrawing,
  onKept,
  shrink = shrinkPhoto,
}: {
  siteId: string;
  room: "dining" | "kitchen";
  hasDrawing: boolean;
  onKept: (message: string) => void;
  shrink?: (file: File) => Promise<string>;
}) {
  const [open, setOpen] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ reading: Reading; draft: Draft } | null>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [wall, setWall] = useState("0");
  const [metres, setMetres] = useState("");
  const [replace, setReplace] = useState(false);
  const [things, setThings] = useState(true);

  const close = () => {
    setOpen(false);
    setFiles([]);
    setFileKey((n) => n + 1);
    setResult(null);
    setAnchor(null);
    setProblem(null);
    setReplace(false);
    setThings(true);
    setMetres("");
    setWall("0");
  };

  async function send(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    if (files.length < PHOTOS_MIN) return setProblem(t("photoDraft.tooFew", { min: PHOTOS_MIN }));
    if (files.length > PHOTOS_MAX) return setProblem(t("photoDraft.tooMany", { max: PHOTOS_MAX }));
    setBusy(true);
    try {
      let photos: string[];
      try {
        photos = await Promise.all(files.map((f) => shrink(f)));
      } catch {
        throw new Error(t("photoDraft.cannotShrink"));
      }
      setResult(await api<{ reading: Reading; draft: Draft }>("/kitchen/floor/draft", { method: "POST", body: { siteId, room, photos } }));
      setAnchor(null);
    } catch (err) {
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  }

  async function scale(e: FormEvent) {
    e.preventDefault();
    if (!result) return;
    setProblem(null);
    const next: Anchor = { wall: Number(wall), metres: Number(String(metres).replace(",", ".")) };
    try {
      const out = await api<{ draft: Draft }>("/kitchen/floor/draft/fit", {
        method: "POST",
        body: { reading: result.reading, anchor: next },
      });
      setResult({ ...result, draft: out.draft });
      setAnchor(next);
    } catch (err) {
      setProblem(said(err));
    }
  }

  async function keep(e: FormEvent) {
    e.preventDefault();
    if (!result) return;
    setProblem(null);
    if (hasDrawing && !replace) return setProblem(t("photoDraft.replaceNeeded"));
    setBusy(true);
    try {
      const done = await api<{ walls: number; doors: number; windows: number; pieces: number; tables: number }>(
        "/kitchen/floor/draft/keep",
        {
          method: "POST",
          body: {
            siteId,
            room,
            reading: result.reading,
            anchor,
            ...(things && thingsCount > 0 ? { things: true } : {}),
            ...(hasDrawing ? { replace: true } : {}),
          },
        },
      );
      close();
      onKept(done.pieces + done.tables > 0 ? t("photoDraft.keptMore", done) : t("photoDraft.kept", done));
    } catch (err) {
      setProblem(said(err));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Actions>
        <Button variant="secondary" onClick={() => setOpen(true)}>
          {t("photoDraft.open")}
        </Button>
      </Actions>
    );
  }
  const draft = result?.draft ?? null;
  const thingsCount = draft ? draft.pieces.length + draft.tables.length : 0;
  return (
    <section className="bo-draft">
      <h2>{t("photoDraft.title")}</h2>
      {problem ? (
        <Notice tone="error" toast>
          {problem}
        </Notice>
      ) : null}
      {draft && result ? (
        <>
          <p className="fc-line__sub">{t("photoDraft.draftHint")}</p>
          <svg
            className="bo-draft__svg"
            viewBox="0 0 1000 1000"
            role="img"
            aria-label={t("photoDraft.preview", {
              walls: result.reading.outline.length,
              doors: draft.items.filter((i) => i.kind === "door").length,
              windows: draft.items.filter((i) => i.kind === "window").length,
            })}
          >
            {draft.walls.map((w, i) => (
              <polyline key={i} className="bo-draft__wall" points={asPoints(w.points)} strokeWidth={w.thickness} />
            ))}
            {draft.items.map((it, i) => (
              <rect
                key={i}
                className={`bo-draft__${it.kind}`}
                x={it.x}
                y={it.y}
                width={it.w}
                height={it.h}
                transform={`rotate(${it.rotation} ${it.x + it.w / 2} ${it.y + it.h / 2})`}
              />
            ))}
            {draft.pieces.map((p, i) => (
              <rect
                key={`p${i}`}
                className="bo-draft__piece"
                x={p.x}
                y={p.y}
                width={p.w}
                height={p.h}
                transform={`rotate(${p.rotation} ${p.x + p.w / 2} ${p.y + p.h / 2})`}
              />
            ))}
            {draft.tables.map((tb, i) =>
              tb.shape === "round" ? (
                <ellipse key={`t${i}`} className="bo-draft__table" cx={tb.x + tb.w / 2} cy={tb.y + tb.h / 2} rx={tb.w / 2} ry={tb.h / 2} />
              ) : (
                <rect key={`t${i}`} className="bo-draft__table" x={tb.x} y={tb.y} width={tb.w} height={tb.h} />
              ),
            )}
          </svg>
          {thingsCount > 0 ? (
            <p className="fc-line__sub">{t("photoDraft.things", { pieces: draft.pieces.length, tables: draft.tables.length })}</p>
          ) : null}
          <Notice tone="info">{sureness(result.reading.confidence)}</Notice>
          {result.reading.notes ? <p className="fc-line__sub">{t("photoDraft.notes", { notes: result.reading.notes })}</p> : null}

          <form className="bo-screen" onSubmit={(e) => void scale(e)}>
            <h3>{t("photoDraft.scaleTitle")}</h3>
            <p className="fc-line__sub">{t("photoDraft.scaleHint")}</p>
            <SelectField
              label={t("photoDraft.wall")}
              value={wall}
              onChange={setWall}
              options={draft.lengths.map((len, i) => ({ value: String(i), label: t("photoDraft.wallOption", { n: i + 1, metres: len }) }))}
            />
            <TextField label={t("photoDraft.metres")} type="number" inputMode="decimal" value={metres} onChange={setMetres} />
            <Actions>
              <Button variant="secondary" type="submit" disabled={!metres}>
                {t("photoDraft.setScale")}
              </Button>
            </Actions>
            <p className="fc-line__sub">
              {draft.scaled ? t("photoDraft.scaled", { metres: draft.metresAcross }) : t("photoDraft.unscaled")}
            </p>
          </form>

          <form className="bo-screen" onSubmit={(e) => void keep(e)}>
            {hasDrawing ? (
              <label className="fc-check">
                <input type="checkbox" checked={replace} onChange={(e: ChangeEvent<HTMLInputElement>) => setReplace(e.target.checked)} />{" "}
                {t("photoDraft.replace")}
              </label>
            ) : null}
            {thingsCount > 0 ? (
              <label className="fc-check">
                <input type="checkbox" checked={things} onChange={(e: ChangeEvent<HTMLInputElement>) => setThings(e.target.checked)} />{" "}
                {t("photoDraft.addThings")}
              </label>
            ) : null}
            <Actions>
              <Button type="submit" disabled={busy}>
                {busy ? t("photoDraft.keeping") : t("photoDraft.keep")}
              </Button>
              <Button variant="secondary" onClick={close}>
                {t("photoDraft.discard")}
              </Button>
            </Actions>
          </form>
        </>
      ) : (
        <form className="bo-screen" onSubmit={(e) => void send(e)}>
          <p className="fc-line__sub">{t("photoDraft.intro")}</p>
          <p className="fc-line__sub">{t("photoDraft.privacy")}</p>
          <div className="fc-field">
            <label htmlFor={`photo-draft-${fileKey}`}>{t("photoDraft.files")}</label>
            <input
              key={fileKey}
              id={`photo-draft-${fileKey}`}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp"
              onChange={(e: ChangeEvent<HTMLInputElement>) => setFiles(Array.from(e.target.files ?? []))}
            />
            <span className="fc-field__hint">{t("photoDraft.filesHint")}</span>
          </div>
          {files.length > 0 ? <p className="fc-line__sub">{t("photoDraft.count", { count: files.length })}</p> : null}
          <Actions>
            <Button type="submit" disabled={busy || files.length === 0}>
              {busy ? t("photoDraft.sending") : t("photoDraft.send")}
            </Button>
            <Button variant="secondary" onClick={close}>
              {t("photoDraft.close")}
            </Button>
          </Actions>
        </form>
      )}
    </section>
  );
}
