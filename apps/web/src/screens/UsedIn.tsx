import { useEffect, useState } from "react";
import { Button, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/usedIn.json";

const t = textsOf("web", en);

interface Step {
  kind: "recipe" | "dish";
  id: string;
  name: string;
}
interface Used {
  routes: { steps: Step[] }[];
  cut: boolean;
}
const SHOWN = 5;

/** On the ingredient form: each route from it to what is sold, one whole route per line (Cilantro → Chipotle dip → Nachos). */
export function UsedInBlock({ id, name, go }: { id: string; name: string; go: (path: string) => void }) {
  const [used, setUsed] = useState<Used | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    api<Used>(`/kitchen/ingredients/${id}/used-in`).then(setUsed, () => {});
  }, [id]);
  if (!used || used.routes.length === 0) return null;
  const rows = all ? used.routes : used.routes.slice(0, SHOWN);
  return (
    <>
      <h2 className="fc-h2">{t("usedIn.title")}</h2>
      <ul className="fc-route-list">
        {rows.map((r, i) => (
          <li key={i} aria-label={t("usedIn.route", { route: [name, ...r.steps.map((s) => s.name)].join(" → ") })}>
            <span>{name}</span>
            {r.steps.map((s) => {
              const path = s.kind === "dish" ? `menu/${s.id}` : `recipes/${s.id}`;
              return (
                <span key={s.kind + s.id}>
                  {" → "}
                  <a
                    href={`#${path}`}
                    onClick={(e) => {
                      e.preventDefault();
                      go(path);
                    }}
                  >
                    {s.name}
                  </a>
                </span>
              );
            })}
          </li>
        ))}
      </ul>
      {used.cut && all ? <p>{t("usedIn.cut", { count: used.routes.length })}</p> : null}
      {used.routes.length > SHOWN ? (
        <Button variant="secondary" onClick={() => setAll(!all)}>
          {all ? t("usedIn.fewer") : t("usedIn.more", { count: used.routes.length - SHOWN })}
        </Button>
      ) : null}
    </>
  );
}
