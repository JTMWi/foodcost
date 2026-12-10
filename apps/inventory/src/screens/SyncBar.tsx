import { Notice, textsOf } from "@foodcost/ui";
import { dismissProblem, send, useOffline } from "../offline.ts";
import en from "../locales/en/syncBar.json";

const t = textsOf("inventory", en);

/** Says whether counts are waiting to be sent, and which ones the server refused. */
export function SyncBar() {
  const { queue, problems, online, sending } = useOffline();
  return (
    <>
      {queue.length ? (
        <div className="inv-sync" role="status">
          <span>
            {t("syncBar.countsKeptOnThisPhone", { count: queue.length })}{" "}
            {online ? (sending ? t("syncBar.sending") : t("syncBar.theyLlBeSentInA")) : t("syncBar.noSignalTheyLlBeSent")}
          </span>
          {!sending ? (
            <button type="button" className="inv-link" onClick={() => void send()}>
              {t("syncBar.sendNow")}
            </button>
          ) : null}
        </div>
      ) : !online ? (
        <div className="inv-sync" role="status">
          <span>{t("syncBar.noSignalYouCanKeepCounting")}</span>
        </div>
      ) : null}
      {problems.map((p) => (
        <Notice key={p.count.eventId} tone="error">
          {t("syncBar.notSaved", { label: p.count.label, error: p.error })}{" "}
          <button type="button" className="inv-link" onClick={() => dismissProblem(p.count.eventId)}>
            {t("syncBar.ok")}
          </button>
        </Notice>
      ))}
    </>
  );
}
