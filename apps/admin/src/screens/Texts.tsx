import { useEffect, useMemo, useState } from "react";
import { Arranged, Button, FilterChips, Notice, ScreenHeader, TextField, languageName, mayDo, textsOf, type PagePart } from "@foodcost/ui";
import { api, errorText } from "../api.ts";
import { loadCatalogues, values, type Catalogues } from "../texts-source.ts";
import en from "../locales/en/texts.json";

const t = textsOf("admin", en);
type Overrides = Record<string, Record<string, Record<string, string>>>;
type Show = "all" | "missing" | "changed";
const PAGE = 60;
const NONE: Record<string, string> = {};

const csvCell = (s: string) => `"${s.replace(/"/g, '""')}"`;
function download(name: string, type: string, content: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** Back office, Texts: every text of every app in one list, edited in place and kept on top of the apps' own words (ADR 0036). */
export function TextsScreen({ role }: { role: string }) {
  const [cat, setCat] = useState<Catalogues | null>(null);
  const [over, setOver] = useState<Overrides>({});
  const [part, setPart] = useState("web");
  const [language, setLanguage] = useState("nl");
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [limit, setLimit] = useState(PAGE);
  const [note, setNote] = useState<{ key: string; text: string; bad: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const may = mayDo(role, "settings", "write", () => role === "owner" || role === "admin");

  useEffect(() => {
    void loadCatalogues().then(setCat, (e) => setError(errorText(e)));
    api<{ overrides: Overrides }>("/kitchen/texts").then(
      (r) => setOver(r.overrides),
      (e) => setError(errorText(e)),
    );
  }, []);

  const parts = useMemo(() => Object.keys(cat ?? {}).sort(), [cat]);
  const languages = useMemo(() => {
    const set = new Set<string>();
    for (const langs of Object.values(cat ?? {})) for (const l of Object.keys(langs)) if (l !== "en") set.add(l);
    return [...set].sort();
  }, [cat]);

  const english = cat?.[part]?.en ?? NONE;
  const mine = cat?.[part]?.[language] ?? NONE;
  const changed = over[part]?.[language] ?? NONE;
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.keys(english)
      .filter((key) => {
        const now = changed[key] ?? mine[key] ?? "";
        if (show === "missing" && (mine[key] || changed[key])) return false;
        if (show === "changed" && changed[key] === undefined) return false;
        return (
          !needle ||
          key.toLowerCase().includes(needle) ||
          english[key]!.toLowerCase().includes(needle) ||
          now.toLowerCase().includes(needle)
        );
      })
      .sort();
  }, [english, mine, changed, q, show]);

  async function save(key: string, text: string) {
    const before = changed[key] ?? mine[key] ?? "";
    if (text.trim() === before) return;
    // Same {{values}} as English, or the app would show a hole in the sentence.
    if (text.trim() && values(text) !== values(english[key]!)) {
      setNote({ key, text: t("texts.valuesDiffer", { values: values(english[key]!) || "—" }), bad: true });
      return;
    }
    // Back to the app's own words is the same as no change.
    const send = text.trim() === (mine[key] ?? "") ? "" : text;
    try {
      const r = await api<{ overrides: Overrides }>("/kitchen/texts", { method: "PUT", body: { part, language, key, text: send } });
      setOver(r.overrides);
      setNote({ key, text: t("texts.saved"), bad: false });
    } catch (e) {
      setNote({ key, text: errorText(e) || t("texts.notSaved"), bad: true });
    }
  }
  const putBack = (key: string) => save(key, mine[key] ?? "").then(() => undefined);

  const flat = Object.entries(over).flatMap(([p, langs]) =>
    Object.entries(langs).flatMap(([l, keys]) => Object.entries(keys).map(([key, text]) => ({ part: p, language: l, key, text }))),
  );

  // The page's pieces, by the block's name, so the business's template may place them (ADR 0050).
  const pieces: PagePart[] = [{ block: "helpLine", node: <p>{t("texts.intro")}</p> }];
  if (cat) {
    pieces.push(
      {
        block: "filterRow",
        node: (
          <>
            <FilterChips
              label={t("texts.app")}
              options={parts.map((p) => ({ value: p, label: p }))}
              value={part}
              onChange={(p) => {
                setPart(p);
                setLimit(PAGE);
              }}
            />
            <FilterChips
              label={t("texts.language")}
              options={languages.map((l) => ({ value: l, label: languageName(l) }))}
              value={language}
              onChange={(l) => {
                setLanguage(l);
                setLimit(PAGE);
              }}
            />
            <FilterChips
              label={t("texts.show")}
              options={[
                { value: "all" as Show, label: t("texts.showAll") },
                { value: "missing" as Show, label: t("texts.showMissing") },
                { value: "changed" as Show, label: t("texts.showChanged") },
              ]}
              value={show}
              onChange={(s) => {
                setShow(s);
                setLimit(PAGE);
              }}
            />
          </>
        ),
      },
      {
        block: "search",
        node: (
          <TextField
            label={t("texts.find")}
            type="search"
            value={q}
            onChange={(v) => {
              setQ(v);
              setLimit(PAGE);
            }}
          />
        ),
      },
    );
  }
  return (
    <>
      <ScreenHeader kicker={t("texts.backOffice")} title={t("texts.title")} />
      <Arranged kind="backOffice" page="list" parts={pieces}>
        {!may && <Notice>{t("texts.readOnly")}</Notice>}
        {error && <Notice tone="error">{error}</Notice>}
        {!cat ? (
          <p>{t("texts.loading")}</p>
        ) : (
          <>
            <p>{t("texts.count", { shown: Math.min(limit, rows.length), total: rows.length })}</p>
            {!cat[part]?.[language] && <p>{t("texts.noLanguages")}</p>}
            <ul className="bo-texts">
              {rows.slice(0, limit).map((key) => {
                const now = changed[key] ?? mine[key] ?? "";
                return (
                  <li key={`${part}.${language}.${key}`} className="bo-texts__row">
                    <code className="bo-texts__key">{key}</code>
                    <p className="bo-texts__en">
                      <span>{t("texts.english")}: </span>
                      {english[key]}
                    </p>
                    <textarea
                      className="bo-texts__edit"
                      aria-label={t("texts.edit", { key, language: languageName(language) })}
                      defaultValue={now}
                      key={`${now}`}
                      readOnly={!may}
                      rows={2}
                      onBlur={(e) => void save(key, e.target.value)}
                    />
                    {changed[key] !== undefined && <span className="fc-chip">{t("texts.changed")}</span>}
                    {!now && <span className="fc-chip">{t("texts.missing")}</span>}
                    {may && changed[key] !== undefined && (
                      <Button variant="secondary" label={t("texts.putBackNamed", { key })} onClick={() => void putBack(key)}>
                        {t("texts.putBack")}
                      </Button>
                    )}
                    {note?.key === key && <p role={note.bad ? "alert" : "status"}>{note.text}</p>}
                  </li>
                );
              })}
            </ul>
            {rows.length > limit && (
              <Button variant="secondary" onClick={() => setLimit(limit + PAGE)}>
                {t("texts.more")}
              </Button>
            )}
            <h2>{t("texts.exportTitle")}</h2>
            <p>{flat.length ? t("texts.exportHint") : t("texts.nothingToExport")}</p>
            {flat.length > 0 && (
              <>
                <Button variant="secondary" onClick={() => download("texts.json", "application/json", JSON.stringify(over, null, 2))}>
                  {t("texts.exportJson")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() =>
                    download(
                      "texts.csv",
                      "text/csv",
                      [
                        "part,language,key,english,text",
                        ...flat.map((r) => [r.part, r.language, r.key, cat[r.part]?.en?.[r.key] ?? "", r.text].map(csvCell).join(",")),
                      ].join("\n"),
                    )
                  }
                >
                  {t("texts.exportCsv")}
                </Button>
              </>
            )}
          </>
        )}
      </Arranged>
    </>
  );
}
