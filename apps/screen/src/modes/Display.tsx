import { useEffect, useState } from "react";
import { textsOf, dateLocale } from "@foodcost/ui";
import type { Config } from "../api.ts";
import { useAnswer, useClock } from "./poll.ts";
import en from "../locales/en/display.json";

const t = textsOf("screen", en);

interface Answer {
  siteName: string;
  hours: { day: string; text: string }[];
  timeZone: string;
}

/** The in-store display: slides that rotate (opening hours, a notice, today's special, an allergen reminder). */
export function Display({ config }: { config: Config }) {
  const { data } = useAnswer<Answer>("/display", 60_000);
  const o = config.config as { notice?: string; special?: string; showHours?: boolean; showAllergenReminder?: boolean; seconds?: number };
  const now = useClock();
  const slides: { id: string; title: string; body: string[] }[] = [];
  if (o.showHours !== false && data)
    slides.push({
      id: "hours",
      title: t("display.openingHours"),
      body: data.hours.map((h) => `${dayName(h.day)}: ${h.text || t("display.closed")}`),
    });
  if (o.notice) slides.push({ id: "notice", title: t("display.notice"), body: [o.notice] });
  if (o.special) slides.push({ id: "special", title: t("display.special"), body: [o.special] });
  if (o.showAllergenReminder) slides.push({ id: "allergens", title: t("display.allergens"), body: [t("display.askStaff")] });
  const [at, setAt] = useState(0);
  const seconds = Math.min(60, Math.max(5, o.seconds ?? 10));
  useEffect(() => {
    if (slides.length < 2) return;
    const id = setInterval(() => setAt((n) => n + 1), seconds * 1000);
    return () => clearInterval(id);
  }, [slides.length, seconds]);
  const slide = slides.length ? slides[at % slides.length]! : null;
  return (
    <main className="sc">
      <header className="sc-head">
        <h1>{config.siteName || config.name}</h1>
        <span className="sc-time">{now.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" })}</span>
      </header>
      {slide ? (
        <section key={slide.id} className="sc-slide">
          <h2>{slide.title}</h2>
          {slide.body.map((line) => (
            <p key={line} className="sc-big">
              {line}
            </p>
          ))}
        </section>
      ) : (
        <p className="sc-small">{t("display.nothingYet")}</p>
      )}
    </main>
  );
}

function dayName(day: string): string {
  const i = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"].indexOf(day);
  return new Intl.DateTimeFormat(dateLocale(), { weekday: "long" }).format(new Date(Date.UTC(2024, 0, 1 + Math.max(0, i))));
}
