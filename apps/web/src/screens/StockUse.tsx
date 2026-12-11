import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, FilterChips, Notice, ScreenHeader, SelectField, TextField, newId } from "@foodcost/ui";
import { api, ApiError, setsUpStock } from "../api.ts";
import { parseNumber, qty, UNITS } from "../format.ts";

type Kind = "made" | "sold" | "wasted";
type Target = "recipe" | "menu" | "ingredient";
interface Named {
  id: string;
  name: string;
}
interface Result {
  moves: { name: string; locationId: string; qty: number; unit: string }[];
  short: { name: string; qty: number; unit: string }[];
  skipped: { name: string; reason: "not_tracked" | "units_differ" | "group_without_default" }[];
  problems: { recipeId: string; problem: string }[];
}

const SKIPPED: Record<Result["skipped"][number]["reason"], string> = {
  not_tracked: "not kept track of here",
  units_differ: "the recipe's unit doesn't match the stock unit",
  group_without_default: "the group has no usual ingredient",
};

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
    { value: "made" as const, label: "Made" },
    ...(setsUpStock(role) ? [{ value: "sold" as const, label: "Sold" }] : []),
    { value: "wasted" as const, label: "Thrown away" },
  ];
  const pickKind = (k: Kind) => {
    setKind(k);
    setTarget(k === "made" ? "recipe" : k === "sold" ? "menu" : "ingredient");
    setChosen("");
    setErrors({});
  };
  const pickTarget = (t: Target) => {
    setTarget(t);
    setChosen("");
  };
  const list = lists[target];
  const amountLabel = target === "recipe" ? "Servings" : target === "menu" ? "Portions" : "Amount";

  async function submit(e: FormEvent) {
    e.preventDefault();
    const n = parseNumber(amount);
    if (n == null || n <= 0) return setErrors({ qty: "Enter a number above 0." });
    if (kind === "wasted" && !reason) return setErrors({ reason: "Choose why it was thrown away." });
    const field = target === "recipe" ? "recipeId" : target === "menu" ? "menuItemId" : "ingredientId";
    setBusy(true);
    setErrors({});
    try {
      const r = await api<Result>("/kitchen/stock/used", {
        method: "POST",
        body: {
          kind,
          [field]: chosen,
          qty: n,
          unit: target === "ingredient" ? unit : undefined,
          reason: kind === "wasted" ? reason : undefined,
          note: note || undefined,
          eventId: newId(),
        },
      });
      const name = list.find((x) => x.id === chosen)?.name ?? "";
      setResult({
        what: `${kind === "made" ? "Made" : kind === "sold" ? "Sold" : "Threw away"} ${qty(n)}${target === "ingredient" ? ` ${unit}` : ""} ${name}`,
        r,
      });
      setChosen("");
      setAmount("1");
      setNote("");
      setReason("");
    } catch (err) {
      setErrors({
        [err instanceof ApiError && err.field ? err.field : "form"]: err instanceof Error ? err.message : "Something went wrong.",
      });
    } finally {
      setBusy(false);
    }
  }

  const where = (id: string) => locations.find((l) => l.id === id)?.name ?? "";
  return (
    <>
      <ScreenHeader kicker="Stock" title="Take stock off" />
      <Body>
        {result ? (
          <Notice>
            {result.what}.{" "}
            {result.r.moves.length
              ? `Taken off: ${result.r.moves.map((m) => `${qty(m.qty)} ${m.unit} ${m.name} (${where(m.locationId)})`).join(", ")}.`
              : "Nothing came off stock: none of its ingredients are kept track of here."}
            {result.r.short.length
              ? ` Not enough in stock for ${result.r.short.map((s) => `${qty(s.qty)} ${s.unit} ${s.name}`).join(", ")}: count it again when you can.`
              : ""}
            {result.r.skipped
              .filter((s) => s.reason !== "not_tracked")
              .map((s) => ` ${s.name} was left out: ${SKIPPED[s.reason]}.`)
              .join("")}
            {result.r.problems.length
              ? " Part of the recipe couldn't be followed (a recipe inside it is missing, uses itself, has no servings or doesn't say how much it makes), so check it."
              : ""}
          </Notice>
        ) : null}
        <form onSubmit={submit} noValidate>
          {errors.form ? <Notice tone="error">{errors.form}</Notice> : null}
          <FilterChips label="What happened" value={kind} onChange={pickKind} options={kinds} />
          {kind === "wasted" ? (
            <FilterChips
              label="What was it"
              value={target}
              onChange={pickTarget}
              options={[
                { value: "ingredient", label: "An ingredient" },
                { value: "recipe", label: "A recipe" },
                { value: "menu", label: "A dish" },
              ]}
            />
          ) : null}
          <SelectField
            label={target === "recipe" ? "Recipe" : target === "menu" ? "Dish" : "Ingredient"}
            value={chosen}
            onChange={setChosen}
            error={errors.recipeId ?? errors.menuItemId ?? errors.ingredientId ?? errors.target}
            options={[{ value: "", label: "Choose…" }, ...list.map((x) => ({ value: x.id, label: x.name }))]}
          />
          {target === "ingredient" ? (
            <div className="fc-row">
              <TextField label={amountLabel} value={amount} onChange={setAmount} inputMode="decimal" error={errors.qty} />
              <SelectField
                label="Unit"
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
              <FilterChips label="Why" value={reason} onChange={setReason} options={reasons.map((r) => ({ value: r, label: r }))} />
              {errors.reason ? <Notice tone="error">{errors.reason}</Notice> : null}
              <TextField label="Note (optional)" value={note} onChange={setNote} />
            </>
          ) : (
            <TextField label="Note (optional)" value={note} onChange={setNote} />
          )}
          <p className="fc-lead">Record each dish one way: as made or as sold. Recording both takes its ingredients off twice.</p>
          <Actions>
            <Button type="submit" disabled={busy || !chosen}>
              {busy ? "Saving…" : "Take it off stock"}
            </Button>
            <Button variant="secondary" onClick={() => go("stock")}>
              Back to counting
            </Button>
          </Actions>
        </form>
      </Body>
    </>
  );
}
