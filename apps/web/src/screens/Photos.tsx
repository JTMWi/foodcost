import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Button, Notice, textsOf } from "@foodcost/ui";
import { ApiError } from "../api.ts";
import en from "../locales/en/photos.json";

const t = textsOf("web", en);

/** Recipe photos and step photos (ported from the old app). */
export const MAX_PHOTOS = 12;
export const imageUrl = (id: string) => `/api/kitchen/images/${encodeURIComponent(id)}`;

/** Shrinks a phone photo to at most 1600 px on the long side as JPEG (about 200-500 KB), turned the right way up. */
async function shrink(file: File): Promise<Blob> {
  let bmp: ImageBitmap | null;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    try {
      bmp = await createImageBitmap(file);
    } catch {
      bmp = null;
    }
  }
  if (!bmp) {
    if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size < 4 * 1024 * 1024) return file;
    throw new Error(t("photos.thatPictureCouldnTBeRead"));
  }
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bmp.width * scale));
  canvas.height = Math.max(1, Math.round(bmp.height * scale));
  const cx = canvas.getContext("2d")!;
  cx.fillStyle = "#fff";
  cx.fillRect(0, 0, canvas.width, canvas.height);
  cx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  bmp.close();
  return new Promise((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(new Error(t("photos.thatPictureCouldnTBePrepared")))), "image/jpeg", 0.82),
  );
}

export async function uploadPicture(file: File): Promise<string> {
  const blob = await shrink(file);
  let res: Response;
  try {
    res = await fetch("/api/kitchen/images", {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": blob.type || "image/jpeg" },
      body: blob,
    });
  } catch {
    throw new ApiError(0, t("photos.canTReachTheServerCheck"));
  }
  const data = (await res.json().catch(() => ({}))) as { id?: string; error?: string };
  if (!res.ok || !data.id) throw new ApiError(res.status, data.error ?? t("photos.theUploadFailedTryAgain"));
  return data.id;
}

/** A button that opens the camera or photo library. The input stays focusable for keyboards. */
function PickFiles({
  label,
  multiple,
  onFiles,
  disabled,
}: {
  label: string;
  multiple?: boolean;
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}) {
  const change = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = "";
    if (files.length) onFiles(files);
  };
  return (
    <label className={`fc-button fc-button--secondary fc-file${disabled ? " fc-file--disabled" : ""}`}>
      {label}
      <input type="file" accept="image/*" multiple={multiple} onChange={change} disabled={disabled} />
    </label>
  );
}

/** Photos of a recipe: the first is the main photo. */
export function PhotoEditor({
  photos,
  onChange,
  of = "recipe",
}: {
  photos: string[];
  onChange: (ids: string[]) => void;
  /** What the pictures belong to: only the words differ. */
  of?: "recipe" | "dish";
}) {
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(photos);
  latest.current = photos;

  async function add(files: File[]) {
    const room = MAX_PHOTOS - latest.current.length;
    if (room <= 0)
      return setStatus({
        text:
          of === "dish"
            ? t("photos.aDishCanHaveUpTo", { MAXPHOTOS: MAX_PHOTOS })
            : t("photos.aRecipeCanHaveUpTo", { MAXPHOTOS: MAX_PHOTOS }),
        bad: true,
      });
    const todo = files.slice(0, room);
    setBusy(true);
    let done = 0;
    try {
      for (const f of todo) {
        setStatus({ text: t("photos.uploadingOf", { value: done + 1, length: todo.length }) });
        const id = await uploadPicture(f);
        latest.current = [...latest.current, id];
        onChange(latest.current);
        done++;
      }
      setStatus(
        files.length > room
          ? {
              text:
                of === "dish"
                  ? t("photos.addedOnlyPhotosFitOnADish", { done, MAXPHOTOS: MAX_PHOTOS })
                  : t("photos.addedOnlyPhotosFitOnA", { done, MAXPHOTOS: MAX_PHOTOS }),
              bad: true,
            }
          : {
              text:
                of === "dish"
                  ? t("photos.addedPhotoSaveTheDishTo", { count: done })
                  : t("photos.addedPhotoSaveTheRecipeTo", { count: done }),
            },
      );
    } catch (e) {
      setStatus({ text: done ? t("photos.addedThen", { done, error: (e as Error).message }) : (e as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fc-photos">
      {photos.length ? (
        <ul className="fc-photos__grid">
          {photos.map((id, i) => (
            <li key={id} className="fc-photos__item">
              <img src={imageUrl(id)} alt={i === 0 ? t("photos.mainPhoto") : t("photos.photo", { value: i + 1 })} loading="lazy" />
              {i === 0 ? (
                <span className="fc-photos__badge">{t("photos.mainPhoto")}</span>
              ) : (
                <button type="button" className="fc-photos__btn" onClick={() => onChange([id, ...photos.filter((x) => x !== id)])}>
                  {t("photos.makeMain")}
                </button>
              )}
              <button
                type="button"
                className="fc-photos__btn"
                onClick={() => onChange(photos.filter((x) => x !== id))}
                aria-label={t("photos.removePhoto", { value: i + 1 })}
              >
                {t("photos.remove")}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="fc-muted">{t("photos.noPhotosYet")}</p>
      )}
      {status ? (
        <Notice tone={status.bad ? "error" : "info"} toast>
          {status.text}
        </Notice>
      ) : null}
      <PickFiles
        label={busy ? t("photos.uploading") : t("photos.addPhotos")}
        multiple
        onFiles={add}
        disabled={busy || photos.length >= MAX_PHOTOS}
      />
    </div>
  );
}

/** `handsOn` and `rest` are minutes as typed (text), empty when not said. */
export type StepDraft = { key: string; text: string; imageId?: string; handsOn: string; rest: string };
let stepKey = 0;
export const newStep = (text = "", imageId?: string, handsOn?: number, rest?: number): StepDraft => ({
  key: String(++stepKey),
  text,
  ...(imageId ? { imageId } : {}),
  handsOn: handsOn ? String(handsOn) : "",
  rest: rest ? String(rest) : "",
});

/** The method: one box per step, each with an optional photo. */
export function StepsEditor({ steps, onChange }: { steps: StepDraft[]; onChange: (steps: StepDraft[]) => void }) {
  const [status, setStatus] = useState<{ text: string; bad?: boolean } | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const latest = useRef(steps);
  latest.current = steps;
  const set = (key: string, patch: Partial<StepDraft>) => onChange(latest.current.map((s) => (s.key === key ? { ...s, ...patch } : s)));
  const move = (i: number, by: number) => {
    const next = [...steps];
    [next[i], next[i + by]] = [next[i + by]!, next[i]!];
    onChange(next);
  };

  async function photo(key: string, file: File) {
    setBusyKey(key);
    setStatus({ text: t("photos.uploading") });
    try {
      const id = await uploadPicture(file);
      set(key, { imageId: id });
      setStatus(null);
    } catch (e) {
      setStatus({ text: (e as Error).message, bad: true });
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="fc-steps">
      {steps.length ? null : <p className="fc-muted">{t("photos.noStepsYet")}</p>}
      <ol className="fc-steps__list">
        {steps.map((s, i) => (
          <li key={s.key} className="fc-steps__item">
            <div className="fc-field">
              <label htmlFor={`step-${s.key}`}>{t("photos.step", { value: i + 1 })}</label>
              <textarea id={`step-${s.key}`} rows={2} value={s.text} onChange={(e) => set(s.key, { text: e.target.value })} />
            </div>
            <div className="fc-field">
              <label htmlFor={`step-hands-${s.key}`}>{t("photos.handsOnMinutes", { value: i + 1 })}</label>
              <input
                id={`step-hands-${s.key}`}
                inputMode="numeric"
                value={s.handsOn}
                onChange={(e) => set(s.key, { handsOn: e.target.value.replace(/\D/g, "") })}
              />
            </div>
            <div className="fc-field">
              <label htmlFor={`step-rest-${s.key}`}>{t("photos.restMinutes", { value: i + 1 })}</label>
              <input
                id={`step-rest-${s.key}`}
                inputMode="numeric"
                value={s.rest}
                onChange={(e) => set(s.key, { rest: e.target.value.replace(/\D/g, "") })}
              />
            </div>
            {s.imageId ? (
              <div className="fc-steps__photo">
                <img src={imageUrl(s.imageId)} alt={t("photos.photoForStep", { value: i + 1 })} loading="lazy" />
                <button type="button" className="fc-photos__btn" onClick={() => set(s.key, { imageId: undefined })}>
                  {t("photos.removePhoto2")}
                </button>
              </div>
            ) : (
              <PickFiles
                label={busyKey === s.key ? t("photos.uploading") : t("photos.addAPhoto")}
                onFiles={(f) => void photo(s.key, f[0]!)}
                disabled={busyKey != null}
              />
            )}
            <div className="fc-steps__tools">
              <button
                type="button"
                className="fc-photos__btn"
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={t("photos.moveStepUp", { value: i + 1 })}
              >
                {t("photos.up")}
              </button>
              <button
                type="button"
                className="fc-photos__btn"
                onClick={() => move(i, 1)}
                disabled={i === steps.length - 1}
                aria-label={t("photos.moveStepDown", { value: i + 1 })}
              >
                {t("photos.down")}
              </button>
              <button
                type="button"
                className="fc-photos__btn"
                onClick={() => onChange(steps.filter((x) => x.key !== s.key))}
                aria-label={t("photos.removeStep", { value: i + 1 })}
              >
                {t("photos.remove")}
              </button>
            </div>
          </li>
        ))}
      </ol>
      {status ? (
        <Notice tone={status.bad ? "error" : "info"} toast>
          {status.text}
        </Notice>
      ) : null}
      <Button variant="secondary" onClick={() => onChange([...steps, newStep()])}>
        {t("photos.addAStep")}
      </Button>
    </div>
  );
}

/** Opens a picture full screen; arrows and swipes are left to the browser, buttons go back and forth. */
export function PhotoViewer({ ids, start, onClose }: { ids: string[]; start: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [i, setI] = useState(start);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowLeft") setI((x) => (x + ids.length - 1) % ids.length);
      if (e.key === "ArrowRight") setI((x) => (x + 1) % ids.length);
    };
    d.addEventListener("keydown", key);
    return () => d.removeEventListener("keydown", key);
  }, [ids.length]);
  return (
    <dialog
      ref={ref}
      className="fc-viewer"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close();
      }}
      aria-label={t("photos.photo2")}
    >
      <img src={imageUrl(ids[i]!)} alt={ids.length > 1 ? t("photos.photoOf", { value: i + 1, length: ids.length }) : t("photos.photo2")} />
      <div className="fc-viewer__bar">
        {ids.length > 1 ? (
          <button type="button" className="fc-photos__btn" onClick={() => setI((x) => (x + ids.length - 1) % ids.length)}>
            {t("photos.previous")}
          </button>
        ) : null}
        <button type="button" className="fc-photos__btn" onClick={() => ref.current?.close()}>
          {t("photos.close")}
        </button>
        {ids.length > 1 ? (
          <button type="button" className="fc-photos__btn" onClick={() => setI((x) => (x + 1) % ids.length)}>
            {t("photos.next")}
          </button>
        ) : null}
      </div>
    </dialog>
  );
}

/** The main photo large, the others as small pictures; tap one to see it full screen. */
export function PhotoGallery({ ids }: { ids: string[] }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!ids.length) return null;
  return (
    <div className="fc-gallery">
      <button type="button" className="fc-gallery__main" onClick={() => setOpen(0)} aria-label={t("photos.seeTheMainPhotoFullScreen")}>
        <img src={imageUrl(ids[0]!)} alt={t("photos.mainPhoto")} />
      </button>
      {ids.length > 1 ? (
        <div className="fc-gallery__more">
          {ids.slice(1).map((id, k) => (
            <button key={id} type="button" onClick={() => setOpen(k + 1)} aria-label={t("photos.seePhotoFullScreen", { value: k + 2 })}>
              <img src={imageUrl(id)} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      ) : null}
      {open != null ? <PhotoViewer ids={ids} start={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}

/** A step's photo in the method, opening full screen. */
export function StepPhoto({ id, step }: { id: string; step: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className="fc-steps__view"
        onClick={() => setOpen(true)}
        aria-label={t("photos.seeThePhotoForStepFull", { step })}
      >
        <img src={imageUrl(id)} alt="" loading="lazy" />
      </button>
      {open ? <PhotoViewer ids={[id]} start={0} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
