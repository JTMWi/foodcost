import { Notice, textsOf, unitShort } from "@foodcost/ui";
import { qty } from "./format.ts";
import en from "./locales/en/stockUse.json";

const t = textsOf("web", en);

/** What `POST /kitchen/stock/used` answers. */
export interface UsageResult {
  moves: { name: string; locationId: string; qty: number; unit: string }[];
  short: { name: string; qty: number; unit: string }[];
  /** What a made recipe put into its own stock, when it is kept there ready-made. */
  made?: { name: string; locationId: string; qty: number; unit: string };
  skipped: { name: string; reason: "not_tracked" | "units_differ" | "group_without_default" }[];
  problems: { recipeId: string; problem: string }[];
}

const SKIPPED = (): Record<UsageResult["skipped"][number]["reason"], string> => ({
  not_tracked: t("stockUse.notKeptTrackOfHere"),
  units_differ: t("stockUse.theRecipeSUnitDoesnT"),
  group_without_default: t("stockUse.theGroupHasNoUsualIngredient"),
});

/** Says what a recorded use took off stock, what was put in, and what could not come off. */
export function UsageNotice({ what, r, where }: { what: string; r: UsageResult; where: (locationId: string) => string }) {
  return (
    <Notice>
      {[
        `${what}.`,
        r.moves.length
          ? t("stockUse.takenOff", {
              join: r.moves.map((m) => `${qty(m.qty)} ${unitShort(m.unit)} ${m.name} (${where(m.locationId)})`).join(", "),
            })
          : t("stockUse.nothingCameOffStockNoneOf"),
        r.made
          ? t("stockUse.putInStock", {
              amount: `${qty(r.made.qty)} ${unitShort(r.made.unit)}`,
              name: r.made.name,
              where: where(r.made.locationId),
            })
          : "",
        r.short.length
          ? t("stockUse.notEnoughInStockForCount", {
              join: r.short.map((s) => `${qty(s.qty)} ${unitShort(s.unit)} ${s.name}`).join(", "),
            })
          : "",
        ...r.skipped
          .filter((s) => s.reason !== "not_tracked")
          .map((s) => t("stockUse.wasLeftOut", { name: s.name, SKIPPED: SKIPPED()[s.reason] })),
        r.problems.length ? t("stockUse.partOfTheRecipeCouldnT") : "",
      ]
        .filter(Boolean)
        .join(" ")}
    </Notice>
  );
}
