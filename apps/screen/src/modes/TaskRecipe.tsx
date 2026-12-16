import { useEffect, useState } from "react";
import { numberFormatter, textsOf, unitShort } from "@foodcost/ui";
import { ask } from "../api.ts";
import { allergenList } from "./Menu.tsx";
import en from "../locales/en/tasks.json";

const t = textsOf("screen", en);

interface Line {
  name: string;
  qty: number;
  unit: string;
  note: string | null;
  recipeId: string | null;
  servings: number | null;
  allergens: { status: string; contains: string[]; mayContain: string[] } | null;
}
interface Card {
  id: string;
  name: string;
  servings: number;
  writtenFor: number;
  makes: { qty: number; unit: string } | null;
  lines: Line[];
  steps: { n: number; text: string; handsOnMin: number | null; restMin: number | null; imageId: string | null }[];
  photo: string | null;
  allergens: { contains: string[]; mayContain: string[]; notChecked: number };
}
interface Answer {
  recipe: Card | null;
  part?: { from: number; to: number } | null;
  fromPlan?: boolean;
}

/** An amount as a kitchen reads it: at most three decimals, in the reader's own number style. */
const number = (n: number) => numberFormatter({ maximumFractionDigits: 3 }).format(n);
const amount = (qty: number, unit: string) =>
  unit === "serving" ? t("tasks.servings", { count: qty, n: number(qty) }) : `${number(qty)} ${unitShort(unit)}`;

/**
 * The recipe inside a task: what to take and how much for the batch, allergens, a picture. A line that is a recipe itself opens the
 * same way, as deep as it goes, with a way back at every level. Never a cost: the server sends none (ADR 0013).
 */
export function TaskRecipe({ taskId }: { taskId: string }) {
  const [top, setTop] = useState<Answer | null>(null);
  const [failed, setFailed] = useState(false);
  // The recipes opened inside the task's own, in the order they were opened.
  const [inside, setInside] = useState<Card[]>([]);

  useEffect(() => {
    let stop = false;
    setTop(null);
    setInside([]);
    setFailed(false);
    ask<Answer>(`/tasks/${taskId}/recipe`).then(
      (a) => {
        if (!stop) setTop(a);
      },
      () => {
        if (!stop) setFailed(true);
      },
    );
    return () => {
      stop = true;
    };
  }, [taskId]);

  async function open(line: Line) {
    if (!line.recipeId) return;
    setFailed(false);
    const query = new URLSearchParams({ recipe: line.recipeId, ...(line.servings != null ? { servings: String(line.servings) } : {}) });
    try {
      const a = await ask<Answer>(`/tasks/${taskId}/recipe?${query.toString()}`);
      if (a.recipe) setInside((list) => [...list, a.recipe!]);
    } catch {
      setFailed(true);
    }
  }

  if (failed && !top) return <p className="sc-small">{t("tasks.recipeFailed")}</p>;
  if (!top?.recipe) return null;
  const card = inside.at(-1) ?? top.recipe;
  const parent = inside.length >= 2 ? inside.at(-2)! : inside.length === 1 ? top.recipe : null;
  const image = (id: string) => `/api/screen/tasks/${taskId}/recipe-image/${id}`;
  return (
    <section className="sc-recipe" aria-label={t("tasks.recipe")}>
      {parent ? (
        <p>
          <button type="button" className="sc-button sc-button--quiet" onClick={() => setInside((list) => list.slice(0, -1))}>
            {t("tasks.backTo", { name: parent.name })}
          </button>
        </p>
      ) : null}
      <h3>{t("tasks.recipeFor", { name: card.name, count: card.servings, n: number(card.servings) })}</h3>
      <p className="sc-small">
        {[
          inside.length === 0 ? (top.fromPlan ? t("tasks.fromPlan") : t("tasks.asWritten")) : "",
          inside.length === 0 && top.part
            ? top.part.from === top.part.to
              ? t("tasks.partOfOne", { from: top.part.from })
              : t("tasks.partOf", { from: top.part.from, to: top.part.to })
            : "",
          card.makes ? t("tasks.makes", { amount: amount(card.makes.qty, card.makes.unit) }) : "",
        ]
          .filter(Boolean)
          .join(" ")}
      </p>
      {failed ? (
        <p className="sc-small" role="alert">
          {t("tasks.failed")}
        </p>
      ) : null}
      <div className="sc-recipe-body">
        <div>
          <h4>{t("tasks.ingredients")}</h4>
          {card.lines.length === 0 ? <p className="sc-small">{t("tasks.noIngredients")}</p> : null}
          <ul className="sc-list sc-list--tight">
            {card.lines.map((line, i) => (
              <li key={i}>
                <span>
                  {line.recipeId ? (
                    <button
                      type="button"
                      className="sc-link"
                      aria-label={t("tasks.openRecipe", { name: line.name })}
                      onClick={() => void open(line)}
                    >
                      {line.name}
                    </button>
                  ) : (
                    line.name
                  )}
                  {line.note ? <span className="sc-small"> · {line.note}</span> : null}
                  {line.allergens && line.allergens.contains.length > 0 ? (
                    <span className="sc-small"> · {allergenList(line.allergens.contains)}</span>
                  ) : null}
                </span>
                <span className="sc-amount">{amount(line.qty, line.unit)}</span>
              </li>
            ))}
          </ul>
          {card.allergens.contains.length > 0 ? (
            <p className="sc-text">{t("tasks.contains", { list: allergenList(card.allergens.contains) })}</p>
          ) : null}
          {card.allergens.mayContain.length > 0 ? (
            <p className="sc-small">{t("tasks.mayContain", { list: allergenList(card.allergens.mayContain) })}</p>
          ) : null}
          {card.allergens.notChecked > 0 ? <p className="sc-small">{t("tasks.notChecked", { count: card.allergens.notChecked })}</p> : null}
        </div>
        {card.photo ? (
          <img className="sc-recipe-photo" src={image(card.photo)} alt={t("tasks.recipePicture", { name: card.name })} />
        ) : null}
      </div>
      {/* The task's own steps are ticked below the recipe; a recipe opened inside it shows how it is made here. */}
      {inside.length > 0 && card.steps.length > 0 ? (
        <>
          <h4>{t("tasks.recipeSteps")}</h4>
          <ol className="sc-recipe-steps">
            {card.steps.map((step) => (
              <li key={step.n}>
                <span>{step.text}</span>
                {step.handsOnMin != null || step.restMin != null ? (
                  <span className="sc-small">
                    {" "}
                    {[
                      step.handsOnMin != null ? t("tasks.handsOn", { count: step.handsOnMin }) : "",
                      step.restMin != null ? t("tasks.rest", { count: step.restMin }) : "",
                    ]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                ) : null}
                {step.imageId ? <img src={image(step.imageId)} alt={t("tasks.stepPicture", { n: step.n, name: card.name })} /> : null}
              </li>
            ))}
          </ol>
        </>
      ) : null}
    </section>
  );
}
