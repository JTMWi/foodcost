import { useCallback, useEffect, useState } from "react";
import { Actions, Arranged, Body, Button, Notice, ScreenHeader, SelectField, TextField, ToggleChips, textsOf } from "@foodcost/ui";
import { api, ApiError, type Apps } from "../api.ts";
import { areaShown, presetShown, roleShown } from "../hub.ts";
import en from "../locales/en/roles.json";

const t = textsOf("admin", en);

const SWITCH_WORDS = (): Record<string, string> => ({
  "recipe.read": t("roles.switch_recipeRead"),
  "recipe.write": t("roles.switch_recipeWrite"),
  "recipe.delete": t("roles.switch_recipeDelete"),
  "recipe.organize": t("roles.switch_recipeOrganize"),
  "cost.read": t("roles.switch_costRead"),
  "price.read": t("roles.switch_priceRead"),
  "price.write": t("roles.switch_priceWrite"),
  "menu.read": t("roles.switch_menuRead"),
  "menu.write": t("roles.switch_menuWrite"),
  "stock.read": t("roles.switch_stockRead"),
  "stock.count": t("roles.switch_stockCount"),
  "stock.setup": t("roles.switch_stockSetup"),
  "report.read": t("roles.switch_reportRead"),
  "staff.read": t("roles.switch_staffRead"),
  "staff.write": t("roles.switch_staffWrite"),
  "staff.arrange": t("roles.switch_staffArrange"),
  "device.read": t("roles.switch_deviceRead"),
  "device.write": t("roles.switch_deviceWrite"),
  "settings.read": t("roles.switch_settingsRead"),
  "settings.write": t("roles.switch_settingsWrite"),
  "hr.read": t("roles.switch_hrRead"),
  "hr.write": t("roles.switch_hrWrite"),
  "roster.read": t("roles.switch_rosterRead"),
  "roster.write": t("roles.switch_rosterWrite"),
  "roster.publish": t("roles.switch_rosterPublish"),
  "roster.override": t("roles.switch_rosterOverride"),
  "roster.compliance": t("roles.switch_rosterCompliance"),
  "task.read": t("roles.switch_taskRead"),
  "task.write": t("roles.switch_taskWrite"),
  "clock.use": t("roles.switch_clockUse"),
  "clock.correct": t("roles.switch_clockCorrect"),
  "roles.read": t("roles.switch_rolesRead"),
  "roles.write": t("roles.switch_rolesWrite"),
  "allergen.confirm": t("roles.switch_allergenConfirm"),
  "backoffice.enter": t("roles.switch_backofficeEnter"),
  "order.read": t("roles.switch_orderRead"),
  "order.sendback": t("roles.switch_orderSendback"),
  "order.book": t("roles.switch_orderBook"),
  "labour.read": t("roles.switch_labourRead"),
  "books.read": t("roles.switch_booksRead"),
  "books.write": t("roles.switch_booksWrite"),
  "books.close": t("roles.switch_booksClose"),
  "quote.read": t("roles.switch_quoteRead"),
  "quote.write": t("roles.switch_quoteWrite"),
  "quote.send": t("roles.switch_quoteSend"),
  "people.invite": t("roles.switch_teamInvite"),
  "request.read": t("roles.switch_requestRead"),
  "request.write": t("roles.switch_requestWrite"),
  "loyalty.read": t("roles.switch_loyaltyRead"),
  "loyalty.write": t("roles.switch_loyaltyWrite"),
  "loyalty.redeem": t("roles.switch_loyaltyRedeem"),
  "loyalty.adjust": t("roles.switch_loyaltyAdjust"),
  "floor.read": t("roles.switch_floorRead"),
  "floor.write": t("roles.switch_floorWrite"),
  "rental.read": t("roles.switch_rentalRead"),
  "rental.write": t("roles.switch_rentalWrite"),
  "rental.handover": t("roles.switch_rentalHandover"),
  "rental.price": t("roles.switch_rentalPrice"),
  "foodsafety.read": t("roles.switch_foodsafetyRead"),
  "foodsafety.write": t("roles.switch_foodsafetyWrite"),
  "foodsafety.setup": t("roles.switch_foodsafetySetup"),
  "mealplan.read": t("roles.switch_mealplanRead"),
  "mealplan.write": t("roles.switch_mealplanWrite"),
});
const PRESET_WORDS = (): Record<string, string> => ({
  admin: t("roles.preset_admin"),
  manager: t("roles.preset_manager"),
  chef: t("roles.preset_chef"),
  cook: t("roles.preset_cook"),
  kitchen_help: t("roles.preset_kitchenHelp"),
  front_of_house: t("roles.preset_frontOfHouse"),
  rental_staff: t("roles.preset_rentalStaff"),
  viewer: t("roles.preset_viewer"),
  see_costs: t("roles.preset_seeCosts"),
  change_prices: t("roles.preset_changePrices"),
  no_prices: t("roles.preset_noPrices"),
  count_stock: t("roles.preset_countStock"),
  set_up_stock: t("roles.preset_setUpStock"),
  plan_roster: t("roles.preset_planRoster"),
  publish_roster: t("roles.preset_publishRoster"),
  see_people: t("roles.preset_seePeople"),
  arrange_teams: t("roles.preset_arrangeTeams"),
  correct_clock: t("roles.preset_correctClock"),
  give_tasks: t("roles.preset_giveTasks"),
  see_compliance: t("roles.preset_seeCompliance"),
  see_labour_cost: t("roles.preset_seeLabourCost"),
  confirm_allergens: t("roles.preset_confirmAllergens"),
  enter_back_office: t("roles.preset_enterBackOffice"),
  handle_orders: t("roles.preset_handleOrders"),
  keep_books: t("roles.preset_keepBooks"),
  handle_quotes: t("roles.preset_handleQuotes"),
  invite_people: t("roles.preset_invitePeople"),
  handle_requests: t("roles.preset_handleRequests"),
  check_temperatures: t("roles.preset_checkTemperatures"),
  set_up_food_safety: t("roles.preset_setUpFoodSafety"),
  plan_meals: t("roles.preset_planMeals"),
  run_loyalty: t("roles.preset_runLoyalty"),
  take_loyalty: t("roles.preset_takeLoyalty"),
  edit_floor_plan: t("roles.preset_editFloorPlan"),
  handle_rentals: t("roles.preset_handleRentals"),
  set_rental_prices: t("roles.preset_setRentalPrices"),
});
const LEVEL_WORDS = (): Record<string, string> => ({
  staff: t("roles.level_staff"),
  cook: t("roles.level_cook"),
  chef: t("roles.level_chef"),
  manager: t("roles.level_manager"),
  owner: t("roles.level_owner"),
});
const BUILT_WORDS = (): Record<string, string> => ({
  owner: t("roles.built_owner"),
  admin: t("roles.built_admin"),
  manager: t("roles.built_manager"),
  chef: t("roles.built_chef"),
  cook: t("roles.built_cook"),
  kitchen_help: t("roles.built_kitchenHelp"),
  front_of_house: t("roles.built_frontOfHouse"),
  rental_staff: t("roles.built_rentalStaff"),
  viewer: t("roles.built_viewer"),
});
const AREA_WORDS = (): Record<string, string> => ({
  recipe: t("roles.area_recipes"),
  cost: t("roles.area_costsAndPrices"),
  price: t("roles.area_costsAndPrices"),
  menu: t("roles.area_menu"),
  stock: t("roles.area_stock"),
  report: t("roles.area_reports"),
  staff: t("roles.area_people"),
  device: t("roles.area_devices"),
  settings: t("roles.area_settings"),
  hr: t("roles.area_contractsAndPapers"),
  roster: t("roles.area_roster"),
  task: t("roles.area_tasks"),
  clock: t("roles.area_clock"),
  roles: t("roles.area_roles"),
});
const WORDS = <T extends string>(map: Record<string, string>, key: T) => map[key] ?? key;

interface Role {
  key: string;
  name: string | null;
  builtIn: boolean;
  locked: boolean;
  saved: boolean;
  switches: string[];
  taskLevel: string;
  preset: string | null;
  presetSwitches: string[] | null;
  changed: { on: string[]; off: string[] } | null;
  plan: Plan;
  holders: number;
  invited: number;
}
interface Plan {
  all: boolean;
  positions: string[];
  sites: string[];
  team?: boolean;
}
interface Named {
  id: string;
  name: string;
}
interface Preset {
  key: string;
  whole: boolean;
  on: string[];
  off: string[];
}
interface RolesAnswer {
  roles: Role[];
  presets: Preset[];
  switches: string[];
  levels: string[];
  you: { switches: string[]; taskLevel: string };
}

const roleName = (r: Role) => r.name ?? WORDS(BUILT_WORDS(), r.key);

/** What a preset does to a list of switches: its "on" ones go on, its "off" ones go off, all others stay. */
export function applyPreset(current: readonly string[], p: Pick<Preset, "on" | "off">): string[] {
  const set = new Set(current);
  for (const s of p.on) set.add(s);
  for (const s of p.off) set.delete(s);
  return [...set];
}

/** Owners: make roles, change what they allow, and see who holds them. Admins see them. */
export function RolesScreen({ company, canWrite }: { company: string; canWrite: boolean }) {
  const [data, setData] = useState<RolesAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [switches, setSwitches] = useState<string[]>([]);
  const [level, setLevel] = useState("staff");
  const [preset, setPreset] = useState<string | null>(null);
  const [before, setBefore] = useState<{ preset: string; switches: string[] } | null>(null);
  const [plan, setPlan] = useState<Plan>({ all: false, positions: [], sites: [] });
  const [lists, setLists] = useState<{ positions: Named[]; sites: Named[] }>({ positions: [], sites: [] });
  const [sure, setSure] = useState<"delete" | "reset" | null>(null);
  /** The parts the business uses: the switches of a part that is off are left out of the form (the role keeps them). */
  const [apps, setApps] = useState<Apps | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<RolesAnswer>("/kitchen/roles"));
      // The positions and sites a role may plan for; where they can't be read the section stays empty.
      const [positions, sites] = await Promise.all([
        api<Named[]>("/kitchen/positions").catch(() => []),
        api<Named[]>("/kitchen/sites").catch(() => []),
      ]);
      setLists({ positions, sites });
      setApps(await api<Apps>("/kitchen/apps").catch(() => null));
    } catch (e) {
      setError(e instanceof Error ? e.message : "");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (!data)
    return (
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : (
          <p>{t("roles.loading")}</p>
        )}
      </Body>
    );
  const role = open && open !== "new" ? data.roles.find((r) => r.key === open) : null;
  const editing = open != null && (open === "new" || (role != null && !role.locked));
  // A role that is held, invited or saved stays listed even where the part it is for is off (nothing is taken from anyone).
  const listed = data.roles.filter((r) => roleShown(r.key, apps) || r.holders > 0 || r.invited > 0 || r.saved || r.key === open);
  const shownPresets = data.presets.filter((p) => presetShown(p, apps));
  const wholePresets = shownPresets.filter((p) => p.whole);
  const smallPresets = shownPresets.filter((p) => !p.whole);
  const mine = new Set(data.you.switches);

  function start(r: Role | null) {
    setOpen(r ? r.key : "new");
    setName(r?.name ?? "");
    setSwitches(r?.switches ?? []);
    setLevel(r?.taskLevel ?? "staff");
    setPreset(r?.preset ?? null);
    setPlan(r?.plan ?? { all: false, positions: [], sites: [] });
    setBefore(null);
    setSure(null);
    setFieldErrors({});
    setError(null);
    setNote(null);
  }
  function choose(p: Preset) {
    setBefore({ preset: p.key, switches });
    setSwitches(applyPreset(switches, p));
    if (p.whole) setPreset(p.key);
  }
  /** What differs from the preset the role started from. */
  const base = preset ? data.presets.find((p) => p.key === preset) : null;
  const diff = base
    ? {
        on: switches.filter((s) => !base.on.includes(s)),
        off: base.on.filter((s) => !switches.includes(s)),
      }
    : null;
  const list = (xs: string[]) => xs.map((s) => WORDS(SWITCH_WORDS(), s).toLowerCase()).join(", ");

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setFieldErrors({});
    try {
      setNote(await fn());
      await load();
    } catch (e) {
      if (e instanceof ApiError && e.field) setFieldErrors({ [e.field]: e.message });
      else setError(e instanceof Error ? e.message : t("roles.needsName"));
    } finally {
      setBusy(false);
    }
  }
  const body = () => ({
    name: role?.builtIn ? undefined : name,
    switches,
    preset: role?.builtIn ? undefined : preset,
    taskLevel: level,
    plan,
  });
  const save = () =>
    run(async () => {
      await api<{ key: string }>(open === "new" ? "/kitchen/roles" : `/kitchen/roles/${open}`, {
        method: open === "new" ? "POST" : "PUT",
        body: body(),
      });
      setOpen(null);
      return t("roles.saved2", { name: role ? roleName(role) : name });
    });
  const remove = () =>
    run(async () => {
      const out = await api<{ reset: boolean }>(`/kitchen/roles/${open}`, { method: "DELETE" });
      const label = role ? roleName(role) : name;
      setOpen(null);
      setSure(null);
      return t(out.reset ? "roles.reset" : "roles.deleted", { name: label });
    });

  const groups: [string, string[]][] = [];
  let partsOff = false;
  for (const s of data.switches) {
    const area = s.split(".")[0]!;
    if (!areaShown(area, apps)) {
      partsOff = true;
      continue;
    }
    const groupName = ["cost", "price"].includes(area) ? "cost" : area;
    const found = groups.find((g) => g[0] === groupName);
    if (found) found[1].push(s);
    else groups.push([groupName, [s]]);
  }

  const panel = (
    <>
      {open && !editing && role ? (
        <div className="team-panel">
          <p className="fc-line__sub">{t("roles.locked")}</p>
          <ul>
            {role.switches.map((s) => (
              <li key={s}>{WORDS(SWITCH_WORDS(), s)}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {editing ? (
        <div className="team-panel">
          {role?.builtIn ? (
            <h2 className="fc-h2">{roleName(role)}</h2>
          ) : (
            <TextField label={t("roles.name")} value={name} onChange={setName} error={fieldErrors.name} required />
          )}
          <SelectField
            label={t("roles.level")}
            value={level}
            onChange={setLevel}
            error={fieldErrors.taskLevel}
            options={data.levels.map((l) => ({ value: l, label: WORDS(LEVEL_WORDS(), l) }))}
          />
          <p className="fc-line__sub">{t("roles.levelHint")}</p>
          {open === "new" ? (
            <SelectField
              label={t("roles.startFrom")}
              value={preset ?? ""}
              onChange={(k) => {
                const p = wholePresets.find((x) => x.key === k);
                if (p) choose(p);
              }}
              options={[{ value: "", label: "" }, ...wholePresets.map((p) => ({ value: p.key, label: WORDS(PRESET_WORDS(), p.key) }))]}
            />
          ) : null}
          <p className="fc-line__sub">{t("roles.startFromHint")}</p>
          <div className="fc-chips" role="group" aria-label={t("roles.addOn")}>
            {smallPresets.map((p) => (
              <button key={p.key} type="button" className="fc-chip" onClick={() => choose(p)}>
                {WORDS(PRESET_WORDS(), p.key)}
              </button>
            ))}
          </div>
          {before ? (
            <Button
              variant="secondary"
              onClick={() => {
                setSwitches(before.switches);
                setBefore(null);
              }}
            >
              {t("roles.undoPreset", { name: WORDS(PRESET_WORDS(), before.preset) })}
            </Button>
          ) : null}
          {groups.map(([area, list2]) => (
            <ToggleChips
              key={area}
              label={WORDS(AREA_WORDS(), area)}
              options={list2.map((s) => ({ value: s, label: WORDS(SWITCH_WORDS(), s), disabled: !mine.has(s) && !switches.includes(s) }))}
              value={switches.filter((s) => list2.includes(s))}
              onChange={(v) => setSwitches([...switches.filter((s) => !list2.includes(s)), ...v])}
            />
          ))}
          {partsOff ? <p className="fc-line__sub">{t("roles.partsOff")}</p> : null}
          {switches.includes("roster.write") && areaShown("roster", apps) ? (
            <>
              <h3 className="fc-h3">{t("roles.plansHeading")}</h3>
              <ToggleChips
                label={t("roles.plansWho")}
                options={[
                  { value: "all", label: t("roles.plansEveryone") },
                  { value: "team", label: t("roles.plansTeam") },
                ]}
                value={[...(plan.all ? ["all"] : []), ...(plan.team ? ["team"] : [])]}
                onChange={(v) => setPlan({ ...plan, all: v.includes("all"), team: v.includes("team") })}
              />
              {plan.all ? null : (
                <>
                  <ToggleChips
                    label={t("roles.plansPositions")}
                    options={lists.positions.map((p) => ({ value: p.id, label: p.name }))}
                    value={plan.positions}
                    onChange={(v) => setPlan({ ...plan, positions: v })}
                  />
                  <p className="fc-line__sub">{plan.positions.length ? t("roles.plansPositionsHint") : t("roles.plansNobody")}</p>
                  <ToggleChips
                    label={t("roles.plansSites")}
                    options={lists.sites.map((p) => ({ value: p.id, label: p.name }))}
                    value={plan.sites}
                    onChange={(v) => setPlan({ ...plan, sites: v })}
                  />
                  <p className="fc-line__sub">{t("roles.plansSitesHint")}</p>
                </>
              )}
              {fieldErrors.plan ? <Notice tone="error">{fieldErrors.plan}</Notice> : null}
            </>
          ) : null}
          {fieldErrors.switches ? <Notice tone="error">{fieldErrors.switches}</Notice> : null}
          {diff && (diff.on.length || diff.off.length) ? (
            <p className="fc-line__sub">
              {t("roles.differences", {
                preset: WORDS(PRESET_WORDS(), preset ?? ""),
                on: diff.on.length,
                off: diff.off.length,
              })}{" "}
              {diff.on.length ? t("roles.differencesOn", { list: list(diff.on) }) : ""}{" "}
              {diff.off.length ? t("roles.differencesOff", { list: list(diff.off) }) : ""}
            </p>
          ) : null}
          <Actions>
            <Button disabled={busy} onClick={save}>
              {busy ? t("roles.saving") : t("roles.save")}
            </Button>
            {open !== "new" && role && (role.builtIn ? role.saved : true) ? (
              sure ? (
                <Button variant="secondary" disabled={busy} onClick={remove}>
                  {sure === "reset" ? t("roles.resetSure", { name: roleName(role) }) : t("roles.deleteSure", { name: roleName(role) })}
                </Button>
              ) : (
                <Button variant="secondary" onClick={() => setSure(role.builtIn ? "reset" : "delete")}>
                  {role.builtIn ? t("roles.resetToReadyMade") : t("roles.delete")}
                </Button>
              )
            ) : null}
            <Button variant="secondary" onClick={() => setOpen(null)}>
              {t("roles.cancel")}
            </Button>
          </Actions>
        </div>
      ) : null}
    </>
  );

  return (
    <>
      <ScreenHeader kicker={company} title={t("roles.title")} />
      <Arranged kind="backOffice" page="list" parts={[{ block: "helpLine", node: <p className="fc-line__sub">{t("roles.intro")}</p> }]}>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {note ? <Notice toast>{note}</Notice> : null}
        <SelectField
          label={t("roles.pick")}
          value={open && open !== "new" ? open : ""}
          onChange={(key) => {
            const r = data.roles.find((x) => x.key === key);
            if (r) start(r);
            else setOpen(null);
          }}
          options={[
            { value: "", label: t("roles.pickNone") },
            ...listed.map((r) => ({
              value: r.key,
              label:
                r.changed && (r.changed.on.length || r.changed.off.length) ? t("roles.pickModified", { name: roleName(r) }) : roleName(r),
            })),
          ]}
        />
        {role && open !== "new" ? (
          <p className="fc-line__sub">
            {[
              role.holders ? t("roles.holders", { count: role.holders }) : t("roles.nobody"),
              role.invited ? t("roles.invited", { count: role.invited }) : "",
              role.saved && !role.locked ? t("roles.saved") : "",
            ]
              .filter(Boolean)
              .join(", ")}
          </p>
        ) : null}
        {open && open !== "new" ? panel : null}
        {canWrite && open !== "new" ? (
          <Actions>
            <Button onClick={() => start(null)}>{t("roles.newRole")}</Button>
          </Actions>
        ) : null}

        {open === "new" ? panel : null}
      </Arranged>
    </>
  );
}
