import { useState } from "react";
import { Actions, Button, copyText, Notice, textsOf } from "@foodcost/ui";
import en from "../locales/en/designerBrief.json";

const t = textsOf("admin", en);

/** The lines of the brief, in order: what a designer needs to know to make artwork that works as a picture menu. */
const LINES = () => [
  t("designerBrief.shape"),
  t("designerBrief.size"),
  t("designerBrief.file"),
  t("designerBrief.empty"),
  t("designerBrief.room"),
  t("designerBrief.calm"),
  t("designerBrief.names"),
  t("designerBrief.soldOut"),
  t("designerBrief.fonts"),
  t("designerBrief.edges"),
  t("designerBrief.season"),
];

/**
 * What to tell the designer of a picture menu (ADR 0029, amendment "picture menus", part 2): a page to read and to copy into a mail.
 * Words only; it sends nothing and asks the server nothing.
 */
export function DesignerBrief({ onBack, onFonts }: { onBack: () => void; onFonts: () => void }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const lines = LINES();
  async function copy() {
    const text = [t("designerBrief.title"), "", t("designerBrief.intro"), "", ...lines.map((l) => `- ${l}`)].join("\n");
    setCopied((await copyText(text)) ? "yes" : "no");
  }
  return (
    <section aria-label={t("designerBrief.title")}>
      <h3>{t("designerBrief.title")}</h3>
      <p>{t("designerBrief.intro")}</p>
      <ul>
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {copied === "yes" ? <Notice tone="info">{t("designerBrief.copied")}</Notice> : null}
      {copied === "no" ? <Notice tone="error">{t("designerBrief.notCopied")}</Notice> : null}
      <Actions>
        <Button onClick={() => void copy()}>{t("designerBrief.copy")}</Button>
        <Button variant="secondary" onClick={onFonts}>
          {t("designerBrief.fontsLink")}
        </Button>
        <Button variant="secondary" onClick={onBack}>
          {t("designerBrief.back")}
        </Button>
      </Actions>
    </section>
  );
}
