import { useMemo } from "react";
import { newId } from "./ids";
import { t } from "./texts";

/*
 * A movement of stock sent again after no answer must be counted once (hardening plan 2.3). The id that makes a
 * resend a no-op is made when the movement is first tried and kept while the same movement is tried again. It is
 * renewed after the server answered, and whenever what is sent changes (the same id with other numbers would be
 * taken for the first send and the new numbers dropped).
 */
export interface AttemptId {
  /** The id for sending `what`: the one used last time while `what` is the same, else a new one. */
  idFor(what: unknown): string;
  /** The server answered (saved or refused): the next movement gets a new id. */
  settled(): void;
}

export function useAttemptId(): AttemptId {
  return useMemo(() => {
    let kept: { what: string; id: string } | null = null;
    return {
      idFor(what) {
        const key = JSON.stringify(what);
        if (kept?.what !== key) kept = { what: key, id: newId() };
        return kept.id;
      },
      settled() {
        kept = null;
      },
    };
  }, []);
}

/** What to say when a movement was sent and no answer came back: it may or may not have been saved. */
export const couldNotTellIfSaved = (): string => t("record.couldNotTellIfSaved");
