import { useState } from "react";
import { EmptyState, Button, Line, TextField, textsOf } from "@foodcost/ui";
import { TwoTap } from "../form.tsx";
import type { Template } from "../roster.ts";
import en from "../locales/en/roster.json";

const t = textsOf("shifts", en);

export type TemplateView = "day" | "week" | "month";
/** The words of each kind, as whole sentences (a text is never put together from pieces). */
const KEPT = {
  day: {
    summary: "roster.templatesDay",
    none: "roster.noTemplatesYetDay",
    planFirst: "roster.planADayFirst",
    name: "roster.templateNameDay",
    save: "roster.saveAsTemplateDay",
    saved: "roster.templateSavedDay",
  },
  week: {
    summary: "roster.templates",
    none: "roster.noTemplatesYet",
    planFirst: "roster.planAWeekFirst",
    name: "roster.templateName",
    save: "roster.saveAsTemplate",
    saved: "roster.templateSaved",
  },
  month: {
    summary: "roster.templatesMonth",
    none: "roster.noTemplatesYetMonth",
    planFirst: "roster.planAMonthFirst",
    name: "roster.templateNameMonth",
    save: "roster.saveAsTemplateMonth",
    saved: "roster.templateSavedMonth",
  },
} as const;

export type TemplateSaved = (typeof KEPT)[TemplateView]["saved"];

/** The templates kept for a day, a week or a month: lay one over an empty span, delete one, or keep what is planned. */
export function TemplatesPanel({
  view,
  templates,
  spanIsEmpty,
  busy,
  onLay,
  onDelete,
  onSave,
}: {
  view: TemplateView;
  templates: Template[];
  spanIsEmpty: boolean;
  busy: boolean;
  onLay: (id: string) => void;
  onDelete: (tpl: Template) => void;
  onSave: (name: string, saved: TemplateSaved) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const words = KEPT[view];
  return (
    <details className="sh-filters sh-noprint">
      <summary>{t(words.summary)}</summary>
      {templates.length === 0 ? <EmptyState>{t(words.none)}</EmptyState> : null}
      {templates.map((tpl) => (
        <div key={tpl.id} className="sh-template">
          <Line label={tpl.name} value={t("roster.shifts", { count: tpl.shifts })} />
          <div className="fc-row">
            {spanIsEmpty ? (
              <Button variant="secondary" disabled={busy} onClick={() => onLay(tpl.id)}>
                {t("roster.useTemplate", { name: tpl.name })}
              </Button>
            ) : null}
            <TwoTap again={t("roster.yesDeleteTemplate", { name: tpl.name })} onConfirm={() => onDelete(tpl)}>
              {t("roster.deleteTemplate", { name: tpl.name })}
            </TwoTap>
          </div>
        </div>
      ))}
      {spanIsEmpty ? (
        templates.length > 0 ? null : (
          <p className="fc-muted">{t(words.planFirst)}</p>
        )
      ) : (
        <>
          <TextField label={t(words.name)} value={name} onChange={setName} />
          <Button
            variant="secondary"
            disabled={busy}
            onClick={() =>
              void onSave(name, words.saved).then((ok) => {
                if (ok) setName("");
              })
            }
          >
            {t(words.save)}
          </Button>
        </>
      )}
    </details>
  );
}
