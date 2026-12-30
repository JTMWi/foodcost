import { useCallback, useEffect, useState, type ChangeEvent } from "react";
import { EmptyState, Actions, Button, FilterChips, Line, Notice, TextField, textsOf } from "@foodcost/ui";
import { api, ApiError, errorText } from "../api.ts";
import en from "../locales/en/slides.json";

const t = textsOf("admin", en);

interface Slide {
  id: string;
  seconds: number;
  fit: "whole" | "fill";
  from: string | null;
  until: string | null;
}

/** Sends the chosen file as the body, as the server wants it (a size up front, no wrapping). */
async function sendFile(screenId: string, file: File): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api/kitchen/screens/${screenId}/slides`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, t("slides.cantReach"));
  }
  if (res.ok) return;
  const data = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
  throw new ApiError(res.status, data.error ?? (res.status === 413 ? t("slides.tooLarge") : t("slides.notSaved")), data.field ?? null);
}

/** The pictures a screen set to "Pictures" shows: add a PNG, JPG or PDF, say how long and between which days, put in order, remove. */
export function Slides({ screenId }: { screenId: string }) {
  const [slides, setSlides] = useState<Slide[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const base = `/kitchen/screens/${screenId}/slides`;

  const load = useCallback(async () => {
    try {
      setSlides((await api<{ slides: Slide[] }>(base)).slides);
    } catch (e) {
      setError(errorText(e));
    }
  }, [base]);
  useEffect(() => {
    void load();
  }, [load]);

  async function act(fn: () => Promise<void>) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const add = () =>
    file &&
    act(async () => {
      await sendFile(screenId, file);
      setFile(null);
      setFileKey((n) => n + 1);
    });

  return (
    <section aria-label={t("slides.title")}>
      <h3>{t("slides.title")}</h3>
      <p className="fc-line__sub">{t("slides.intro")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {slides === null ? <EmptyState>{t("slides.loading")}</EmptyState> : null}
      {slides?.length === 0 ? <EmptyState>{t("slides.none")}</EmptyState> : null}
      {slides?.map((s, i) => (
        <SlideRow
          key={s.id}
          slide={s}
          n={i + 1}
          first={i === 0}
          last={i === slides.length - 1}
          screenId={screenId}
          busy={busy}
          act={act}
          base={base}
        />
      ))}
      <div className="fc-field">
        <label htmlFor={`slide-file-${fileKey}`}>{t("slides.file")}</label>
        <input
          key={fileKey}
          id={`slide-file-${fileKey}`}
          type="file"
          accept=".png,.jpg,.jpeg,.pdf,image/png,image/jpeg,application/pdf"
          onChange={(e: ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)}
        />
        <span className="fc-field__hint">{t("slides.fileHint")}</span>
      </div>
      <Actions>
        <Button disabled={busy || !file} onClick={() => void add()}>
          {busy && file ? t("slides.adding") : t("slides.add")}
        </Button>
      </Actions>
    </section>
  );
}

function SlideRow({
  slide,
  n,
  first,
  last,
  screenId,
  busy,
  act,
  base,
}: {
  slide: Slide;
  n: number;
  first: boolean;
  last: boolean;
  screenId: string;
  busy: boolean;
  act: (fn: () => Promise<void>) => Promise<void>;
  base: string;
}) {
  const [seconds, setSeconds] = useState(String(slide.seconds));
  const [fit, setFit] = useState(slide.fit);
  const [from, setFrom] = useState(slide.from ?? "");
  const [until, setUntil] = useState(slide.until ?? "");
  const [removing, setRemoving] = useState(false);
  const name = t("slides.named", { n });
  return (
    <div className="bo-slide">
      <img className="bo-slide__thumb" src={`/api/kitchen/screens/${screenId}/slides/${slide.id}/picture`} alt={name} />
      <Line
        label={name}
        sub={slide.from || slide.until ? t("slides.days", { from: slide.from ?? "…", until: slide.until ?? "…" }) : t("slides.always")}
        value=""
      />
      <TextField label={t("slides.seconds", { n })} value={seconds} onChange={setSeconds} inputMode="numeric" />
      <FilterChips
        label={t("slides.fit", { n })}
        value={fit}
        onChange={setFit}
        options={[
          { value: "whole", label: t("slides.fitWhole") },
          { value: "fill", label: t("slides.fitFill") },
        ]}
      />
      <TextField label={t("slides.from", { n })} value={from} onChange={setFrom} hint={t("slides.dayHint")} />
      <TextField label={t("slides.until", { n })} value={until} onChange={setUntil} />
      <Actions>
        <Button
          variant="secondary"
          disabled={busy}
          label={t("slides.saveNamed", { n })}
          onClick={() =>
            void act(async () => {
              await api(`${base}/${slide.id}`, {
                method: "PATCH",
                body: { seconds: Number(seconds), fit, from: from.trim() || null, until: until.trim() || null },
              });
            })
          }
        >
          {t("slides.save")}
        </Button>
        <Button
          variant="secondary"
          disabled={busy || first}
          label={t("slides.earlierNamed", { n })}
          onClick={() => void act(async () => void (await api(`${base}/${slide.id}/move`, { method: "POST", body: { direction: "up" } })))}
        >
          {t("slides.earlier")}
        </Button>
        <Button
          variant="secondary"
          disabled={busy || last}
          label={t("slides.laterNamed", { n })}
          onClick={() =>
            void act(async () => void (await api(`${base}/${slide.id}/move`, { method: "POST", body: { direction: "down" } })))
          }
        >
          {t("slides.later")}
        </Button>
        {removing ? (
          <Button
            variant="secondary"
            disabled={busy}
            label={t("slides.reallyRemoveNamed", { n })}
            onClick={() => void act(async () => void (await api(`${base}/${slide.id}`, { method: "DELETE" })))}
          >
            {t("slides.reallyRemove")}
          </Button>
        ) : (
          <Button variant="secondary" disabled={busy} label={t("slides.removeNamed", { n })} onClick={() => setRemoving(true)}>
            {t("slides.remove")}
          </Button>
        )}
      </Actions>
    </div>
  );
}
