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
  unitShort,
  wasteName,
} from "@foodcost/ui";
import { api, ApiError, setsUpStock } from "../api.ts";
import { parseNumber, qty, unitOptions } from "../format.ts";
import { PutAwayField, placesOf, type PlacesView } from "../put-away.tsx";
import { UsageNotice, type UsageResult as Result } from "../usage-notice.tsx";
import en from "../locales/en/stockUse.json";

const t = textsOf("web", en);

type Kind = "made" | "sold" | "wasted";
type Target = "recipe" | "menu" | "ingredient";
interface Named {
  id: string;
  name: string;
}
/** Records food made, sold or thrown away; the server takes the ingredients off stock. */
export function StockUse({ role, go }: { role: string; go: (path: string) => void }) {
  const [kind, setKind] = useState<Kind>("made");
  const [target, setTarget] = useState<Target>("recipe");
  const [lists, setLists] = useState<{ recipe: Named[]; menu: Named[]; ingredient: Named[] }>({ recipe: [], menu: [], ingredient: [] });
  const [locations, setLocations] = useState<Named[]>([]);
  const [stock, setStock] = useState<PlacesView | null>(null);
  /** Where a prepped recipe goes; "" until the person chooses: its first place. */
  const [place, setPlace] = useState("");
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
    api<PlacesView & { locations: Named[] }>("/kitchen/stock").then(
      (v) => {
        setLocations(v.locations);
        setStock(v);
      },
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
    setPlace("");
    setErrors({});
  };
  const pickTarget = (picked: Target) => {
    setTarget(picked);
    setChosen("");
  };
  const list = lists[target];
  const pickChosen = (id: string) => {
    setChosen(id);
    setPlace("");
  };
  // A prepped recipe that is kept in stock goes to a place, like a delivery: offered when the site has more than one.
  const places = kind === "made" && chosen ? placesOf(stock, chosen) : null;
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
        locationId: places ? place || places.first : undefined,
        reason: kind === "wasted" ? reason : undefined,
        note: note || undefined,
      };
      const r = await api<Result>("/kitchen/stock/used", { method: "POST", body: { ...sent, eventId: attempt.idFor(sent) } });
      attempt.settled();
      const name = list.find((x) => x.id === chosen)?.name ?? "";
      setResult({
        what: t(kind === "made" ? "stockUse.madeDone" : kind === "sold" ? "stockUse.soldDone" : "stockUse.threwAway", {
          amount: `${qty(n)}${target === "ingredient" ? ` ${unitShort(unit)}` : ""}`,
          name,
        }),
        r,
      });
      setChosen("");
      setPlace("");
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
        {result ? <UsageNotice what={result.what} r={result.r} where={where} /> : null}
        <form onSubmit={submit} noValidate>
          {errors.form ? (
            <Notice tone="error" toast>
              {errors.form}
            </Notice>
          ) : null}
          <FilterChips label={t("stockUse.whatHappened")} value={kind} onChange={pickKind} options={kinds} />
          <p className="fc-lead">{t("stockUse.recordEachDishOneWayAs")}</p>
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
            onChange={pickChosen}
            error={errors.recipeId ?? errors.menuItemId ?? errors.ingredientId ?? errors.target}
            options={[{ value: "", label: t("stockUse.choose") }, ...list.map((x) => ({ value: x.id, label: x.name }))]}
          />
          {target === "ingredient" ? (
            <div className="fc-row">
              <TextField label={amountLabel} value={amount} onChange={setAmount} inputMode="decimal" error={errors.qty} />
              <SelectField label={t("stockUse.unit")} value={unit} onChange={setUnit} error={errors.unit} options={unitOptions()} />
            </div>
          ) : (
            <TextField label={amountLabel} value={amount} onChange={setAmount} inputMode="decimal" error={errors.qty} />
          )}
          <PutAwayField places={places} value={place} onChange={setPlace} error={errors.locationId} />
          {kind === "wasted" ? (
            <>
              <FilterChips
                label={t("stockUse.why")}
                value={reason}
                onChange={setReason}
                options={reasons.map((r) => ({ value: r, label: wasteName(r) }))}
              />
              {errors.reason ? <Notice tone="error">{errors.reason}</Notice> : null}
              <TextField label={t("stockUse.noteOptional")} value={note} onChange={setNote} />
            </>
          ) : (
            <TextField label={t("stockUse.noteOptional")} value={note} onChange={setNote} />
          )}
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
