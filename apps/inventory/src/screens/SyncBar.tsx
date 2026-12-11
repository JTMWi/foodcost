import { Notice } from "@foodcost/ui";
import { dismissProblem, send, useOffline } from "../offline.ts";

/** Says whether counts are waiting to be sent, and which ones the server refused. */
export function SyncBar() {
  const { queue, problems, online, sending } = useOffline();
  return (
    <>
      {queue.length ? (
        <div className="inv-sync" role="status">
          <span>
            {queue.length === 1 ? "1 count" : `${queue.length} counts`} kept on this phone.{" "}
            {online ? (sending ? "Sending…" : "They'll be sent in a moment.") : "No signal: they'll be sent when it's back."}
          </span>
          {!sending ? (
            <button type="button" className="inv-link" onClick={() => void send()}>
              Send now
            </button>
          ) : null}
        </div>
      ) : !online ? (
        <div className="inv-sync" role="status">
          <span>No signal. You can keep counting: counts stay on this phone until it's back.</span>
        </div>
      ) : null}
      {problems.map((p) => (
        <Notice key={p.count.eventId} tone="error">
          {p.count.label}: not saved. {p.error}{" "}
          <button type="button" className="inv-link" onClick={() => dismissProblem(p.count.eventId)}>
            OK
          </button>
        </Notice>
      ))}
    </>
  );
}
