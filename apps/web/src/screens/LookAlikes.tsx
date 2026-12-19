import { useEffect, useMemo, useState } from "react";
import { Body, Button, ScreenHeader, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import { lookAlikes } from "../lookalikes.ts";
import type { Ingredient } from "./Prices.tsx";
import en from "../locales/en/lookAlikes.json";

const t = textsOf("web", en);

/** Ingredients that may be the same thing written twice. A place to look and open each one; nothing here changes anything. */
export function LookAlikes({ go }: { go: (path: string) => void }) {
  const [items, setItems] = useState<Ingredient[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api<Ingredient[]>("/kitchen/ingredients").then(setItems, (e: Error) => setError(e.message));
  }, []);
  const groups = useMemo(() => lookAlikes(items ?? []), [items]);
  return (
    <>
      <ScreenHeader
        kicker={items ? t("lookAlikes.groups", { count: groups.length }) : t("lookAlikes.loading")}
        title={t("lookAlikes.lookAlikes")}
        tools={
          <Button variant="secondary" onClick={() => go("prices")}>
            {t("lookAlikes.back")}
          </Button>
        }
      />
      <Body>
        <p className="fc-muted">{t("lookAlikes.explain")}</p>
        {error ? <p role="alert">{error}</p> : null}
        {items && groups.length === 0 ? <p>{t("lookAlikes.none")}</p> : null}
        {groups.map((g) => (
          <div key={g[0]!.id} className="fc-card">
            {g.map((i) => (
              <a key={i.id} className="fc-linkline" href={`#prices/${i.id}`}>
                <span>{i.name}</span>
                <span className="fc-muted">{i.vendorName ?? ""}</span>
              </a>
            ))}
          </div>
        ))}
      </Body>
    </>
  );
}
