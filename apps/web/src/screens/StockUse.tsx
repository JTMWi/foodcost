import { useEffect, useState, type FormEvent } from "react";
import {
  Actions,
  Body,
  Button,
  FilterChips,
  Notice,
  ScreenHeader,
  SelectField,
  TextField,
  couldNotTellIfSaved,
  textsOf,
  useAttemptId,
} from "@foodcost/ui";
import { api, ApiError, setsUpStock } from "../api.ts";
import { parseNumber, qty, UNITS } from "../format.ts";
import en from "../locales/en/stockUse.json";

const t = textsOf("web", en);

type Kind = "made" | "sold" | "wasted";
type Target = "recipe" | "menu" | "ingredient";
interface Named {
  id: string;
  name: string;
}
interface Result {
  moves: { name: string; locationId: string; qty: number; unit: string }[];
  short: { name: string; qty: number; unit: string }[];
  /** What a made recipe put into its own stock, when it is kept there ready-made. */
  made?: { name: string; locationId: string; qty: number; unit: string };
  skipped: { name: string; reason: "not_tracked" | "units_differ" | "group_without_default" }[];
  problems: { recipeId: string; problem: string }[];
}

const SKIPPED = (): Record<Result["skipped"][number]["reason"], string> => ({
  not_tracked: t("stockUse.notKeptTrackOfHere"),
  units_differ: t("stockUse.theRecipeSUnitDoesnT"),
  group_without_default: t("stockUse.theGroupHasNoUsualIngredient"),
});

/** Records food made, sold or thrown away; the server takes the ingredients off stock. */
export function StockUse({ role, go }: { role: string; go: (path: string) => void }) {
  const [kind, setKind] = useState<Kind>("made");
  const [target, setTarget] = useState<Target>("recipe");
  const [lists, setLists] = useState<{ recipe: Named[]; menu: Named[]; ingredient: Named[] }>({ recipe: [], menu: [], ingredient: [] });
  const [locations, setLocations] = useState<Named[]>([]);
  const [chosen, setChosen] = useState("");
  const [amount, setAmount] = useState("1");
  const [unit, setUnit] = useState("kg");
  const [note, setNote] = useState("");
  const [reasons, setReasons] = useState<string[]>([]);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const attempt = useAttemptId();
  const [result, setResult] = useState<{ what: string; r: Result } | null>(null);

  useEffect(() => {
    api<Named[]>("/kitchen/recipes").then(
      (recipe) => setLists((l) => ({ ...l, recipe })),
      () => {},
    );
    api<Named[]>("/kitchen/menu").then(
      (menu) => setLists((l) => ({ ...l, menu })),
      () => {},
    );
    api<Named[]>("/kitchen/ingredients").then(
      (ingredient) => setLists((l) => ({ ...l, ingredient })),
      () => {},
    );
    api<{ locations: Named[] }>("/kitchen/stock").then(
      (v) => setLocations(v.locations),
      () => {},
    );
    api<string[]>("/kitchen/stock/waste-reasons").then(setReasons, () => {});
  }, []);

  const kinds = [
    { value: "made" as const, label: t("stockUse.made") },
    ...(setsUpStock(role) ? [{ value: "sold" as const, label: t("stockUse.sold") }] : []),
    { value: "wasted" as const, label: t("stockUse.thrownAway") },
  ];
  const pickKind = (k: Kind) => {
    setKind(k);
    setTarget(k === "made" ? "recipe" : k === "sold" ? "menu" : "ingredient");
    setChosen("");
    setErrors({});
  };
  const pickTarget = (picked: Target) => {
    setTarget(picked);
    setChosen("");
  };
  const list = lists[target];
  const amountLabel = target === "recipe" ? t("stockUse.servings") : target === "menu" ? t("stockUse.portions") : t("stockUse.amount");

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n <= 0) return setErrors({ qty: t("stockUse.enterANumberAbove0") });
    if (kind === "wasted" && !reason) return setErrors({ reason: t("stockUse.chooseWhyItWasThrownAway") });
    const field = target === "recipe" ? "recipeId" : target === "menu" ? "menuItemId" : "ingredientId";
    setBusy(true);
    setErrors({});
    try {
      const sent = {
        kind,
        [field]: chosen,
        qty: n,
        unit: target === "ingredient" ? unit : undefined,
        reason: kind === "wasted" ? reason : undefined,
        note: note || undefined,
      };
      const r = await api<Result>("/kitchen/stock/used", { method: "POST", body: { ...sent, eventId: attempt.idFor(sent) } });
      attempt.settled();
      const name = list.find((x) => x.id === chosen)?.name ?? "";
      setResult({
        what: `${kind === "made" ? t("stockUse.made") : kind === "sold" ? t("stockUse.sold") : t("stockUse.threwAway")} ${qty(n)}${target === "ingredient" ? ` ${unit}` : ""} ${name}`,
        r,
      });
      setChosen("");
      setAmount("1");
      setNote("");
      setReason("");
    } catch (err) {
      // No answer: it may have been saved, and trying again is safe. Any answer ends this attempt's id.
      if (err instanceof ApiError && err.status === 0) return setErrors({ form: couldNotTellIfSaved() });
      attempt.settled();
      setErrors({
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : t("stockUse.somethingWentWrong"),
      });
    } finally {
      setBusy(false);
    }
  }

  const where = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
  return (
    <>
      <ScreenHeader kicker={t("stockUse.stock")} title={t("stockUse.takeStockOff")} />
      <Body>
        {result ? (
          <Notice>
            {result.what}.{" "}
            {result.r.moves.length
              ? t("stockUse.takenOff", {
                  join: result.r.moves.map((m) => `${qty(m.qty)} ${m.unit} ${m.name} (${where(m.locationId)})`).join(", "),
                })
              : t("stockUse.nothingCameOffStockNoneOf")}
            {result.r.made
              ? t("stockUse.putInStock", {
                  amount: `${qty(result.r.made.qty)} ${result.r.made.unit}`,
                  name: result.r.made.name,
                  where: where(result.r.made.locationId),
                })
              : ""}
            {result.r.short.length
              ? t("stockUse.notEnoughInStockForCount", { join: result.r.short.map((s) => `${qty(s.qty)} ${s.unit} ${s.name}`).join(", ") })
              : ""}
            {result.r.skipped
              .filter((s) => s.reason !== "not_tracked")
              .map((s) => t("stockUse.wasLeftOut", { name: s.name, SKIPPED: SKIPPED()[s.reason] }))
              .join("")}
            {result.r.problems.length ? t("stockUse.partOfTheRecipeCouldnT") : ""}
          </Notice>
        ) : null}
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <FilterChips label={t("stockUse.whatHappened")} value={kind} onChange={pickKind} options={kinds} />
          {kind === "wasted" ? (
            <FilterChips
              label={t("stockUse.whatWasIt")}
              value={target}
              onChange={pickTarget}
              options={[
                { value: "ingredient", label: t("stockUse.anIngredient") },
                { value: "recipe", label: t("stockUse.aRecipe") },
                { value: "menu", label: t("stockUse.aDish") },
              ]}
            />
          ) : null}
          <SelectField
            label={target === "recipe" ? t("stockUse.recipe") : target === "menu" ? t("stockUse.dish") : t("stockUse.ingredient")}
            value={chosen}
            onChange={setChosen}
            error={errors.recipeId ?? errors.menuItemId ?? errors.ingredientId ?? errors.target}
            options={[{ value: "", label: t("stockUse.choose") }, ...list.map((x) => ({ value: x.id, label: x.name }))]}
          />
          {target === "ingredient" ? (
            <div className="fc-row">
              <TextField label={amountLabel} value={amount} onChange={setAmount} inputMode="decimal" error={errors.qty} />
              <SelectField
                label={t("stockUse.unit")}
                value={unit}
                onChange={setUnit}
                error={errors.unit}
                options={UNITS.map((u) => ({ value: u, label: u }))}
              />
            </div>
          ) : (
            <TextField label={amountLabel} value={amount} onChange={setAmount} inputMode="decimal" error={errors.qty} />
          )}
          {kind === "wasted" ? (
            <>
              <FilterChips
                label={t("stockUse.why")}
                value={reason}
                onChange={setReason}
                options={reasons.map((r) => ({ value: r, label: r }))}
              />
              {errors.reason ? <Notice tone="error">{errors.reason}</Notice> : null}
              <TextField label={t("stockUse.noteOptional")} value={note} onChange={setNote} />
            </>
          ) : (
            <TextField label={t("stockUse.noteOptional")} value={note} onChange={setNote} />
          )}
          <p className="fc-lead">{t("stockUse.recordEachDishOneWayAs")}</p>
          <Actions>
            <Button type="submit" disabled={busy || !chosen}>
              {busy ? t("stockUse.saving") : t("stockUse.takeItOffStock")}
            </Button>
            <Button variant="secondary" onClick={() => go("stock")}>
              {t("stockUse.backToCounting")}
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
