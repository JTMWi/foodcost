import { useEffect, useState } from "react";
import { textsOf } from "@foodcost/ui";
import type { Config } from "../api.ts";
import { useAnswer } from "./poll.ts";
import en from "../locales/en/pictures.json";

const t = textsOf("screen", en);

interface Slide {
  id: string;
  seconds: number;
  fit: "whole" | "fill";
}

/**
 * Pictures (ADR 0029, phase 5): a menu, poster or notice an owner uploaded, shown full screen, several in turn. The server says which ones
 * show today; each picture is fetched from this same server by its id. The app does not know what is on a picture.
 */
export function Pictures({ config }: { config: Config }) {
  const { data } = useAnswer<{ slides: Slide[] }>("/slides", 60_000);
  const slides = data?.slides ?? [];
  const [at, setAt] = useState(0);
  const current = slides.length ? slides[at % slides.length]! : null;
  const key = current?.id ?? "";
  const count = slides.length;
  useEffect(() => {
    if (count < 2 || !current) return;
    const id = setTimeout(() => setAt((n) => n + 1), Math.min(60, Math.max(5, current.seconds)) * 1000);
    return () => clearTimeout(id);
    // The next change is set when the picture on show changes.
  }, [key, count, current, at]);
  return (
    <main className="sc sc--pictures" aria-label={config.name}>
      {current ? (
        <img
          key={current.id}
          className={`sc-picture sc-picture--${current.fit}`}
          src={`/api/screen/slides/${current.id}/picture`}
          alt={t("pictures.alt")}
        />
      ) : data ? (
        <p className="sc-small">{t("pictures.none")}</p>
      ) : null}
    </main>
  );
}
