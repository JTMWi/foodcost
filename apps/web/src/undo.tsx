import { useEffect, useState } from "react";
import { Button, textsOf } from "@foodcost/ui";
import { api, errorText } from "./api.ts";
import en from "./locales/en/undo.json";

const t = textsOf("web", en);

/**
 * "Deleted X. Undo": one bar above the bottom navigation, shown after a delete (or any save worth undoing).
 * Undo calls the change history, then opens `href` (usually the thing that came back).
 */
type Offer = { text: string; batchId: string; href: string | null };
let listener: ((o: Offer | null) => void) | null = null;

export function offerUndo(text: string, batchId: string, href: string | null = null) {
  listener?.({ text, batchId, href });
}

export function UndoBar() {
  const [offer, setOffer] = useState<Offer | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    listener = (o) => {
      setOffer(o);
      setDone(null);
    };
    return () => {
      listener = null;
    };
  }, []);
  // The offer stays for 20 seconds; after that, undo is still under You, Changes.
  useEffect(() => {
    if (!offer && !done) return;
    const timer = window.setTimeout(
      () => {
        setOffer(null);
        setDone(null);
      },
      offer ? 20000 : 6000,
    );
    return () => window.clearTimeout(timer);
  }, [offer, done]);

  if (!offer && !done) return null;
  const undo = async () => {
    if (!offer) return;
    setBusy(true);
    try {
      await api(`/kitchen/history/${offer.batchId}/undo`, { method: "POST" });
      setOffer(null);
      setDone(t("undo.undoneItSBackAsIt"));
      if (offer.href) {
        if (location.hash === `#${offer.href}`) window.dispatchEvent(new HashChangeEvent("hashchange"));
        else location.hash = offer.href;
      }
    } catch (err) {
      setOffer(null);
      setDone(t("undo.couldnTUndo", { err: errorText(err) }));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fc-undo" role="status">
      <span>{offer ? offer.text : done}</span>
      {offer ? (
        <Button variant="secondary" onClick={undo} disabled={busy}>
          {busy ? t("undo.undoing") : t("undo.undo")}
        </Button>
      ) : null}
      <button
        type="button"
        className="fc-undo__close"
        aria-label={t("undo.close")}
        onClick={() => {
          setOffer(null);
          setDone(null);
        }}
      >
        ×
      </button>
    </div>
  );
}

/** Two taps to delete: "Delete …", then "Yes, delete …" with a way back. */
export function DeleteButton({
  label,
  confirm,
  onDelete,
  disabled,
}: {
  label: string;
  confirm: string;
  onDelete: () => Promise<void>;
  disabled?: boolean;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!asking) {
    return (
      <div className="fc-delete">
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() => {
            setError(null);
            setAsking(true);
          }}
        >
          {label}
        </Button>
        {error ? (
          <p className="fc-field__error" role="alert">
            {error}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <div className="fc-delete fc-delete--asking">
      <Button
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onDelete();
          } catch (err) {
            setError(errorText(err));
            setAsking(false);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? t("undo.deleting") : confirm}
      </Button>
      <Button variant="secondary" onClick={() => setAsking(false)}>
        {t("undo.keepIt")}
      </Button>
    </div>
  );
}
