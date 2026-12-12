import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Actions, Button, Notice } from "./components";
import { t } from "./texts";

/*
 * An edit screen that loads a record first (hardening plan 2.2). The form is drawn only when the record has arrived:
 * a form that is live before its data is there can be saved empty over the real thing, and an answer that comes late
 * would overwrite what was typed. Three states: loading, failed (with the reason and a way to try again), ready.
 */
export type RecordState<T> =
  { status: "loading" } | { status: "failed"; message: string; retry: () => void } | { status: "ready"; value: T };

/**
 * `load` null means a new record: ready at once with `null`. `key` says which record this is; a different key starts
 * over, and an answer that arrives after the screen moved on (another key, or unmounted) is ignored.
 */
export function useRecord<T>(load: (() => Promise<T>) | null, key: string): RecordState<T | null> {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ key: string; attempt: number; result: RecordState<T | null> }>(() => ({
    key,
    attempt: 0,
    result: load ? { status: "loading" } : { status: "ready", value: null },
  }));
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  useEffect(() => {
    if (!load) {
      setState({ key, attempt, result: { status: "ready", value: null } });
      return;
    }
    let current = true;
    setState({ key, attempt, result: { status: "loading" } });
    load().then(
      (value) => current && setState({ key, attempt, result: { status: "ready", value } }),
      (e: unknown) =>
        current &&
        setState({ key, attempt, result: { status: "failed", message: e instanceof Error ? e.message : t("record.couldNotLoad"), retry } }),
    );
    return () => {
      current = false;
    };
    // `load` is a new function on every draw; the key and the attempt say when to load again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);
  // Between a change of key and the effect that starts over, the old answer must not be shown as the new record's.
  return state.key === key && state.attempt === attempt ? state.result : load ? { status: "loading" } : { status: "ready", value: null };
}

/** Draws `children` only when the record is ready; says what is going on, and offers Try again, until then. */
export function RecordGate<T>({ record, children }: { record: RecordState<T>; children: (value: T) => ReactNode }) {
  if (record.status === "ready") return <>{children(record.value)}</>;
  if (record.status === "failed")
    return (
      <>
        <Notice tone="error">{t("record.couldNotLoadBecause", { reason: record.message })}</Notice>
        <Actions>
          <Button onClick={record.retry}>{t("record.tryAgain")}</Button>
        </Actions>
      </>
    );
  return <p role="status">{t("record.loading")}</p>;
}
