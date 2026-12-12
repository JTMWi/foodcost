import { useRef } from "react";
import { newId } from "./ids";

/**
 * The id that lets the server recognise something sent twice (a stock movement, a delivery), kept across tries.
 * A request can arrive while its answer is lost; the screen then says it failed and the person tries again. With
 * a new id per try the server would record it a second time. So the id belongs to what is being sent: `idFor`
 * gives the same id for the same content until `sent()` says the server answered, and a new one as soon as the
 * person changes anything (that is another movement).
 */

export function useSendOnce(): { idFor(what: unknown): string; sent(): void; waiting(): boolean } {
  const kept = useRef<{ key: string; id: string } | null>(null);
  return {
    idFor(what) {
      const key = JSON.stringify(what);
      if (kept.current?.key !== key) kept.current = { key, id: newId() };
      return kept.current.id;
    },
    sent() {
      kept.current = null;
    },
    /** Something was sent and the server has not answered for it yet. */
    waiting: () => kept.current !== null,
  };
}
