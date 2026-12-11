import { useEffect, useState } from "react";
import { Actions, Body, Button, Notice, ScreenHeader } from "@foodcost/ui";
import { api, editsPrices, errorText } from "../api.ts";

interface Save {
  batchId: string;
  at: number;
  by: string | null;
  source: string;
  op: string;
  labels: string[];
  entities: string[];
  changes: number;
  undone: boolean;
  isUndo: boolean;
}

const when = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** "Recipe Bread", "Recipe Bread line" … : the labels say what kind of thing it is and its name. */
function what(s: Save): string {
  const first = s.labels[0] ?? "Something";
  const others = s.labels.length - 1;
  const verb = s.isUndo ? "Undid a change to" : s.op === "create" ? "Added" : s.op === "delete" ? "Deleted" : "Changed";
  return `${verb} ${first}${others > 0 ? ` and ${others} more` : ""}`;
}

const HOW: Record<string, string> = { import: "from an import", device: "from a device", system: "by the app" };

/** You > Changes: every save, newest first, with who made it, and undo for roles that may. */
export function ChangesScreen({ role }: { role: string }) {
  const [saves, setSaves] = useState<Save[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [limit, setLimit] = useState(50);
  const load = (n = limit) => api<Save[]>(`/kitchen/history/saves?limit=${n}`).then(setSaves, (e) => setError(errorText(e)));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once when the screen opens
  }, []);

  const undo = async (s: Save) => {
    setBusy(s.batchId);
    setError(null);
    setStatus(null);
    try {
      await api(`/kitchen/history/${s.batchId}/undo`, { method: "POST" });
      setStatus(`Undone: ${what(s).replace(/^\w+ /, "")}.`);
      await load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <ScreenHeader kicker="You" title="Changes" />
      <Body>
        <p className="fc-lead">
          Every save to recipes, prices, dishes and stock set-up, newest first. Undo puts things back as they were before that save. If
          something was changed again since, undo the newer change first.
        </p>
        {error ? <Notice tone="error">{error}</Notice> : null}
        {status ? <Notice>{status}</Notice> : null}
        {saves === null && !error ? <p>Loading…</p> : null}
        {saves?.length === 0 ? <p>Nothing saved yet.</p> : null}
        <ul className="fc-changes">
          {saves?.map((s) => (
            <li key={s.batchId} className={s.undone ? "fc-changes__undone" : undefined}>
              <div>
                <span className="fc-line__label">{what(s)}</span>
                <span className="fc-line__sub">
                  {[when(s.at), s.by ? `by ${s.by}` : null, HOW[s.source] ?? null, s.undone ? "undone" : null].filter(Boolean).join(" · ")}
                </span>
              </div>
              {editsPrices(role) && !s.undone && !s.isUndo ? (
                <Button variant="secondary" disabled={busy !== null} onClick={() => void undo(s)}>
                  {busy === s.batchId ? "Undoing…" : "Undo"}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
        {saves && saves.length >= limit && limit < 200 ? (
          <Actions>
            <Button
              variant="secondary"
              onClick={() => {
                const n = Math.min(limit + 50, 200);
                setLimit(n);
                void load(n);
              }}
            >
              Show older
            </Button>
          </Actions>
        ) : null}
      </Body>
    </>
  );
}
