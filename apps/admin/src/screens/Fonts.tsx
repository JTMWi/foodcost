import { Body, Button, Actions, ScreenHeader, Line, textsOf, useRecord, RecordGate } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/fonts.json";

const t = textsOf("admin", en);

interface Font {
  id: string;
  name: string;
  mood: string;
}
const MOODS = (): [string, string][] => [
  ["serif", t("fonts.moodSerif")],
  ["sans", t("fonts.moodSans")],
  ["rounded", t("fonts.moodRounded")],
  ["slab", t("fonts.moodSlab")],
  ["display", t("fonts.moodDisplay")],
  ["script", t("fonts.moodScript")],
  ["condensed", t("fonts.moodCondensed")],
];

/** The fonts menus may use, with the licence text of each (the SIL Open Font License asks for it to travel with the fonts). */
export function FontsScreen({ go }: { go: (path: string) => void }) {
  const record = useRecord<Font[]>(() => api<{ fonts: Font[] }>("/kitchen/menus").then((r) => r.fonts), "fonts");
  return (
    <>
      <ScreenHeader kicker={t("fonts.backOffice")} title={t("fonts.title")} />
      <Body>
        <p className="fc-line__sub">{t("fonts.intro")}</p>
        <RecordGate record={record}>
          {(fonts) =>
            MOODS().map(([mood, label]) => (
              <section key={mood} aria-label={label}>
                <h3>{label}</h3>
                {(fonts ?? [])
                  .filter((f) => f.mood === mood)
                  .map((f) => (
                    <Line
                      key={f.id}
                      label={f.name}
                      value={
                        <a
                          href={`/screen/fonts/${f.id}/LICENSE.txt`}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={t("fonts.licenceFor", { name: f.name })}
                        >
                          {t("fonts.licence")}
                        </a>
                      }
                    />
                  ))}
              </section>
            ))
          }
        </RecordGate>
        <Actions>
          <Button variant="secondary" onClick={() => go("menus")}>
            {t("fonts.back")}
          </Button>
        </Actions>
      </Body>
    </>
  );
}
