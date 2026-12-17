import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Notice, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/kitchenNotices.json";

const t = textsOf("web", en);

interface KitchenNotice {
  id: string;
  kind: "wait" | "out" | "back" | "changed" | "removed" | "released";
  label: string;
  dish: string;
  minutes: number | null;
  mine: boolean;
  everyone: boolean;
}

const EVERY = 15_000;

/**
 * What the kitchen said about an order (extra wait, out of stock), shown above every screen of the app to someone who books orders:
 * the person who booked the order gets it at once, the others when it was not confirmed in time (the server decides). One tap
 * confirms it for everyone. The app asks every 15 seconds while it is open; nothing arrives while it is closed.
 */
export function KitchenNotices() {
  const [list, setList] = useState<KitchenNotice[]>([]);
  const known = useRef(new Set<string>());
  const load = useCallback(async () => {
    try {
      const got = (await api<{ notices: KitchenNotice[] }>("/kitchen/orders/notices")).notices;
      // A phone that can buzz does so for a message it had not shown yet.
      if (got.some((n) => !known.current.has(n.id)) && typeof navigator.vibrate === "function") navigator.vibrate(200);
      known.current = new Set(got.map((n) => n.id));
      setList(got);
    } catch {
      // No connection, or not allowed any more: the next ask says.
    }
  }, []);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), EVERY);
    const seen = () => {
      if (document.visibilityState === "visible") void load();
    };
    document.addEventListener("visibilitychange", seen);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [load]);

  async function confirm(id: string) {
    setList((now) => now.filter((n) => n.id !== id));
    try {
      await api(`/kitchen/orders/notices/${encodeURIComponent(id)}/seen`, { method: "POST" });
    } catch {
      void load();
    }
  }

  if (list.length === 0) return null;
  return (
    <section className="app-notices" aria-label={t("kitchenNotices.title")} aria-live="assertive">
      {list.map((n) => (
        <Notice key={n.id} tone={n.kind === "back" || n.kind === "released" ? "info" : "error"}>
          <span>
            {n.kind === "wait"
              ? t("kitchenNotices.wait", { count: n.minutes ?? 0, dish: n.dish, label: n.label })
              : n.kind === "out"
                ? t("kitchenNotices.out", { dish: n.dish, label: n.label })
                : n.kind === "changed"
                  ? t("kitchenNotices.changed", { dish: n.dish, label: n.label })
                  : n.kind === "removed"
                    ? t("kitchenNotices.removed", { dish: n.dish, label: n.label })
                    : n.kind === "released"
                      ? t("kitchenNotices.released", { dish: n.dish, label: n.label })
                      : t("kitchenNotices.back", { dish: n.dish, label: n.label })}{" "}
            {n.mine || n.everyone ? null : t("kitchenNotices.notYours")}
          </span>{" "}
          <Button
            variant="secondary"
            label={t("kitchenNotices.gotItNamed", { dish: n.dish, label: n.label })}
            onClick={() => void confirm(n.id)}
          >
            {t("kitchenNotices.gotIt")}
          </Button>
        </Notice>
      ))}
    </section>
  );
}
