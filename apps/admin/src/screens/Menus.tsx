import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import {
  EmptyState,
  Actions,
  Body,
  Button,
  FilterChips,
  Line,
  Notice,
  RecordGate,
  ScreenHeader,
  SelectField,
  TextField,
  textsOf,
  ToggleChips,
  useRecord,
} from "@foodcost/ui";
import { useDragRows } from "@foodcost/ui/drag-rows";
import { BuiltMenuView, type BuiltMenuData } from "@foodcost/ui/menu-display";
import { api, ApiError, errorText, may } from "../api.ts";
import { DesignerBrief } from "./DesignerBrief.tsx";
import { PictureMenuScreen, type PictureLayout, type PictureMenu } from "./PictureMenu.tsx";
import { Schedules, type Schedule } from "./Schedules.tsx";
import en from "../locales/en/menus.json";

const t = textsOf("admin", en);

export interface Look {
  style: "list" | "cards" | "board";
  theme: "light" | "dark" | "contrast";
  brand: string | null;
  headingFont: string | null;
  bodyFont: string | null;
  title: string;
  textSize: 1 | 2 | 3;
  showPrices: boolean;
  showAllergens: boolean;
  showLogo: boolean;
  priceColumns?: Menu["channel"][];
  priceHeaders?: "words" | "icons";
}
export interface Menu {
  id: string;
  name: string;
  channel: "dine_in" | "takeaway" | "delivery";
  categories: string[];
  look: Look;
  /** `picture`: the owner's artwork with boxes on it (its own editor). Absent on an older answer: a built menu. */
  kind?: "built" | "picture";
  picture?: { imageId: string; width: number; height: number } | null;
  layout?: PictureLayout;
  /** A built menu's own dishes in order; null or absent = every live dish of its categories. */
  dishIds?: string[] | null;
}
const isPicture = (m: Menu): m is Menu & PictureMenu => m.kind === "picture";
interface Font {
  id: string;
  name: string;
  mood: string;
  /** True for a font the business added by name; the others come with the server. */
  added?: boolean;
}
interface Loaded {
  menus: Menu[];
  schedules: Schedule[];
  logo: string | null;
  categories: string[];
  fonts: Font[];
  /** Per picture menu, how many of its boxes name a dish that is no longer shown. */
  gone?: Record<string, number>;
}

const MOOD = (mood: string) =>
  ({
    serif: t("menus.moodSerif"),
    sans: t("menus.moodSans"),
    rounded: t("menus.moodRounded"),
    slab: t("menus.moodSlab"),
    display: t("menus.moodDisplay"),
    script: t("menus.moodScript"),
    condensed: t("menus.moodCondensed"),
  })[mood] ?? mood;
const styleName = (s: string) => ({ list: t("menus.styleList"), cards: t("menus.styleCards"), board: t("menus.styleBoard") })[s] ?? s;
const themeName = (s: string) => ({ light: t("menus.themeLight"), dark: t("menus.themeDark"), contrast: t("menus.themeContrast") })[s] ?? s;

/** Sends a logo as the body, as the server wants it (a size up front, no wrapping). */
async function sendLogo(file: File): Promise<void> {
  let res: Response;
  try {
    res = await fetch("/api/kitchen/menu-logo", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, t("menus.cantReach"));
  }
  if (res.ok) return;
  const data = (await res.json().catch(() => ({}))) as { error?: string; field?: string };
  throw new ApiError(res.status, data.error ?? t("menus.notSaved"), data.field ?? null);
}

/** Built menus (ADR 0029, phase 6): menus with a look, the logo, and schedules. Managers may too; the server checks again. */
export function MenusScreen({ role, open }: { role: string; open?: string | undefined }) {
  const [reload, setReload] = useState(0);
  const record = useRecord<Loaded>(() => api<Loaded>("/kitchen/menus"), `menus-${reload}`);
  const [editing, setEditing] = useState<string | "new" | "new-picture" | "brief" | null>(open ?? null);
  const [message, setMessage] = useState<string | null>(null);
  const canWrite = may(role, "device", "write");
  const done = (text: string) => {
    setEditing(null);
    setMessage(text);
    setReload((n) => n + 1);
  };
  return (
    <>
      <ScreenHeader kicker={t("menus.backOffice")} title={t("menus.title")} />
      <Body>
        {message ? <Notice tone="info">{message}</Notice> : null}
        <RecordGate record={record}>
          {(loaded) => {
            const data = loaded!;
            const edited =
              editing && editing !== "new" && editing !== "new-picture" && editing !== "brief"
                ? data.menus.find((m) => m.id === editing)
                : undefined;
            if (editing === "brief") return <DesignerBrief onBack={() => setEditing(null)} />;
            if (canWrite && (editing === "new-picture" || (edited && isPicture(edited))))
              return (
                <PictureMenuScreen
                  key={editing}
                  menu={edited && isPicture(edited) ? edited : null}
                  fonts={data.fonts}
                  moodName={MOOD}
                  onDone={done}
                  onCancel={() => {
                    // A menu made here and left without saving boxes is still a menu: the list is read again so it shows.
                    setEditing(null);
                    setReload((n) => n + 1);
                  }}
                />
              );
            if (editing && canWrite)
              return <MenuForm key={editing} data={data} menu={edited ?? null} onDone={done} onCancel={() => setEditing(null)} />;
            return (
              <>
                <p className="fc-line__sub">{t("menus.intro")}</p>
                {data.menus.length === 0 ? <EmptyState>{t("menus.none")}</EmptyState> : null}
                {data.menus.map((m) => (
                  <div key={m.id}>
                    <Line
                      label={m.name}
                      value={
                        isPicture(m)
                          ? data.gone?.[m.id]
                            ? t("menus.pictureGoneLine", { count: data.gone[m.id]!, boxes: m.layout.boxes.length })
                            : t("menus.pictureLine", { count: m.layout.boxes.length })
                          : t("menus.styleLine", { style: styleName(m.look.style), theme: themeName(m.look.theme) })
                      }
                    />
                    {canWrite ? (
                      <Actions>
                        <Button variant="secondary" onClick={() => setEditing(m.id)} label={t("menus.changeNamed", { name: m.name })}>
                          {t("menus.change")}
                        </Button>
                      </Actions>
                    ) : null}
                  </div>
                ))}
                {canWrite ? (
                  <Actions>
                    <Button onClick={() => setEditing("new")}>{t("menus.add")}</Button>
                    <Button variant="secondary" onClick={() => setEditing("new-picture")}>
                      {t("menus.addPicture")}
                    </Button>
                  </Actions>
                ) : null}
                <Actions>
                  <Button variant="secondary" onClick={() => setEditing("brief")}>
                    {t("menus.briefLink")}
                  </Button>
                </Actions>
                <Logo logo={data.logo} canWrite={canWrite} onDone={done} />
                <AddedFonts fonts={data.fonts} canWrite={canWrite} onDone={done} />
                <Schedules menus={data.menus} schedules={data.schedules} canWrite={canWrite} onDone={done} />
              </>
            );
          }}
        </RecordGate>
      </Body>
    </>
  );
}

function Logo({ logo, canWrite, onDone }: { logo: string | null; canWrite: boolean; onDone: (m: string) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function act(fn: () => Promise<void>, text: string) {
    setError(null);
    setBusy(true);
    try {
      await fn();
      onDone(text);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section aria-label={t("menus.logoTitle")}>
      <h3>{t("menus.logoTitle")}</h3>
      <p className="fc-line__sub">{t("menus.logoIntro")}</p>
      {error ? (
        <Notice tone="error" toast>
          {error}
        </Notice>
      ) : null}
      {logo ? (
        <img className="bo-logo" src={`/api/kitchen/menu-logo?v=${encodeURIComponent(logo)}`} alt={t("menus.logoAlt")} />
      ) : (
        <p>{t("menus.logoNone")}</p>
      )}
      {canWrite ? (
        <>
          <div className="fc-field">
            <label htmlFor="menu-logo-file">{t("menus.logoFile")}</label>
            <input
              id="menu-logo-file"
              type="file"
              accept=".png,.jpg,.jpeg,image/png,image/jpeg"
              onChange={(e: ChangeEvent<HTMLInputElement>) => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <Actions>
            <Button disabled={busy || !file} onClick={() => file && void act(() => sendLogo(file), t("menus.logoSaved"))}>
              {busy && file ? t("menus.logoSetting") : t("menus.logoSet")}
            </Button>
            {logo ? (
              <Button
                variant="secondary"
                disabled={busy}
                onClick={() =>
                  void act(() => api("/kitchen/menu-logo", { method: "DELETE" }).then(() => undefined), t("menus.logoRemoved"))
                }
              >
                {t("menus.logoRemove")}
              </Button>
            ) : null}
          </Actions>
        </>
      ) : null}
    </section>
  );
}

/**
 * Fonts the business added by name, on top of the ones that come with the server. The server fetches a Google font once and keeps it, so
 * the screens get it from here; the licence text of each is one tap away because the licence asks for it to travel with the font.
 */
function AddedFonts({ fonts, canWrite, onDone }: { fonts: Font[]; canWrite: boolean; onDone: (m: string) => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const added = fonts.filter((f) => f.added);
  async function act(what: string, fn: () => Promise<string>) {
    setError(null);
    setBusy(what);
    try {
      onDone(await fn());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  const add = () =>
    act("add", async () => {
      const { font } = await api<{ font: Font }>("/kitchen/menus/fonts", { method: "POST", body: { name } });
      setName("");
      return t("menus.fontAdded", { name: font.name });
    });
  return (
    <section aria-label={t("menus.fontsTitle")}>
      <h3>{t("menus.fontsTitle")}</h3>
      <p className="fc-line__sub">{t("menus.fontsIntro", { count: fonts.length - added.length })}</p>
      {added.length === 0 ? <EmptyState>{t("menus.fontsNone")}</EmptyState> : null}
      {added.map((f) => (
        <div key={f.id}>
          <Line
            label={f.name}
            value={
              <a
                href={`/api/kitchen/menus/fonts/${encodeURIComponent(f.id)}/LICENSE.txt`}
                target="_blank"
                rel="noreferrer"
                aria-label={t("menus.fontLicenceOf", { name: f.name })}
              >
                {t("menus.fontLicence")}
              </a>
            }
          />
          {canWrite ? (
            <Actions>
              <Button
                variant="secondary"
                disabled={busy !== null}
                label={t("menus.fontRemoveNamed", { name: f.name })}
                onClick={() =>
                  void act(f.id, async () => {
                    await api(`/kitchen/menus/fonts/${encodeURIComponent(f.id)}`, { method: "DELETE" });
                    return t("menus.fontRemoved", { name: f.name });
                  })
                }
              >
                {t("menus.fontRemove")}
              </Button>
            </Actions>
          ) : null}
        </div>
      ))}
      {canWrite ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim() && busy === null) void add();
          }}
        >
          <TextField
            label={t("menus.fontName")}
            hint={t("menus.fontNameHint")}
            value={name}
            onChange={setName}
            error={error ?? undefined}
          />
          <Actions>
            <Button type="submit" disabled={busy !== null || !name.trim()}>
              {busy === "add" ? t("menus.fontAdding") : t("menus.fontAdd")}
            </Button>
          </Actions>
        </form>
      ) : null}
    </section>
  );
}

const CHANNELS = () => [
  { value: "dine_in", label: t("menus.channelDineIn") },
  { value: "takeaway", label: t("menus.channelTakeaway") },
  { value: "delivery", label: t("menus.channelDelivery") },
];
const onOff = () => [
  { value: "on", label: t("menus.on") },
  { value: "off", label: t("menus.off") },
];

interface DishChoice {
  id: string;
  name: string;
  category: string | null;
}

/**
 * A built menu's own list of dishes, in the order they are shown (inside each category heading). Up and Down move a dish by one place, so
 * it works with a keyboard and on a phone; "Show every dish of the categories again" gives the list up.
 */
function DishOrder({
  menuId,
  channel,
  dishIds,
  onChange,
}: {
  menuId: string;
  channel: Menu["channel"];
  dishIds: string[] | null;
  onChange: (ids: string[] | null) => void;
}) {
  const [dishes, setDishes] = useState<DishChoice[] | null>(null);
  const [adding, setAdding] = useState("");
  const [said, setSaid] = useState("");
  const rows = useDragRows(dishIds ?? [], onChange, (kind, id, place) => {
    const values = { name: dishes?.find((d) => d.id === id)?.name ?? t("menus.dishGone"), place, count: (dishIds ?? []).length };
    setSaid(
      kind === "moved"
        ? t("menus.placed", values)
        : kind === "pickedUp"
          ? t("menus.pickedUp", values)
          : kind === "putDown"
            ? t("menus.putDown", values)
            : t("menus.putBack", values),
    );
  });
  useEffect(() => {
    api<{ dishes: DishChoice[] }>(`/kitchen/menus/${menuId}/dishes`).then(
      (a) => setDishes(a.dishes),
      () => setDishes([]),
    );
  }, [menuId, channel]);
  if (!dishes) return null;
  const byId = new Map(dishes.map((d) => [d.id, d]));
  if (!dishIds)
    return (
      <>
        <p className="fc-line__sub">{t("menus.dishesAllOfCategories")}</p>
        <Actions>
          <Button variant="secondary" onClick={() => onChange([])}>
            {t("menus.dishesChoose")}
          </Button>
        </Actions>
      </>
    );
  const move = (i: number, by: -1 | 1) => {
    const next = [...dishIds];
    const j = i + by;
    if (j < 0 || j >= next.length) return;
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange(next);
  };
  const left = dishes.filter((d) => !dishIds.includes(d.id));
  return (
    <section aria-labelledby="menu-dishes">
      <h2 className="fc-h2" id="menu-dishes">
        {t("menus.dishesInOrder")}
      </h2>
      <p className="fc-line__sub">{t("menus.dishesInOrderHint")}</p>
      {dishIds.length === 0 ? <EmptyState>{t("menus.dishesNone")}</EmptyState> : null}
      <ol className="fc-arrange__list">
        {dishIds.map((id, i) => {
          const name = byId.get(id)?.name ?? t("menus.dishGone");
          return (
            <li key={id} {...rows.row(id)}>
              <button type="button" className="fc-arrange__grip" aria-label={t("menus.gripNamed", { name })} {...rows.grip(id)}>
                <span className="fc-arrange__dots" aria-hidden="true" />
              </button>
              <span className="fc-arrange__name">
                {`${i + 1}. ${name}`}
                {byId.get(id)?.category ? <span className="fc-line__sub">{byId.get(id)?.category}</span> : null}
              </span>
              <span className="fc-arrange__controls">
                <Button variant="secondary" disabled={i === 0} onClick={() => move(i, -1)} label={t("menus.moveUpNamed", { name })}>
                  {t("menus.moveUp")}
                </Button>
                <Button
                  variant="secondary"
                  disabled={i === dishIds.length - 1}
                  onClick={() => move(i, 1)}
                  label={t("menus.moveDownNamed", { name })}
                >
                  {t("menus.moveDown")}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => onChange(dishIds.filter((d) => d !== id))}
                  label={t("menus.removeDishNamed", { name })}
                >
                  {t("menus.removeDish")}
                </Button>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="fc-arrange__said" role="status" aria-live="polite">
        {said}
      </p>
      {left.length ? (
        <>
          <SelectField
            label={t("menus.addDish")}
            value={adding}
            onChange={(id) => {
              if (id) onChange([...dishIds, id]);
              setAdding("");
            }}
            options={[{ value: "", label: t("menus.addDishChoose") }, ...left.map((d) => ({ value: d.id, label: d.name }))]}
          />
        </>
      ) : null}
      <Actions>
        <Button variant="secondary" onClick={() => onChange(null)}>
          {t("menus.dishesAllAgain")}
        </Button>
      </Actions>
    </section>
  );
}

function MenuForm({
  data,
  menu,
  onDone,
  onCancel,
}: {
  data: Loaded;
  menu: Menu | null;
  onDone: (m: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(menu?.name ?? "");
  const [channel, setChannel] = useState<Menu["channel"]>(menu?.channel ?? "dine_in");
  const [categories, setCategories] = useState<string[]>(menu?.categories ?? []);
  const [dishIds, setDishIds] = useState<string[] | null>(menu?.dishIds ?? null);
  const [look, setLook] = useState<Look>(
    menu?.look ?? {
      style: "list",
      theme: "light",
      brand: null,
      headingFont: null,
      bodyFont: null,
      title: "",
      textSize: 2,
      showPrices: true,
      showAllergens: true,
      showLogo: true,
      priceColumns: [],
      priceHeaders: "words",
    },
  );
  const [error, setError] = useState<{ field: string | null; message: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [preview, setPreview] = useState<BuiltMenuData | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [standing, setStanding] = useState(false);
  const set = (change: Partial<Look>) => setLook((l) => ({ ...l, ...change }));
  const fontOptions = [
    { value: "", label: t("menus.fontDefault") },
    ...data.fonts.map((f) => ({ value: f.id, label: t("menus.fontOption", { name: f.name, mood: MOOD(f.mood) }) })),
  ];

  // The preview is the answer a screen would get for what is typed, so a colour that can't be read says so here, before saving.
  const latest = useRef(0);
  useEffect(() => {
    const n = ++latest.current;
    const wait = setTimeout(() => {
      api<BuiltMenuData>("/kitchen/menus/preview", {
        method: "POST",
        body: { name: name || "Preview", channel, categories, look, dishIds },
      }).then(
        (answer) => {
          if (n !== latest.current) return;
          setPreview(answer);
          setPreviewError(null);
        },
        (e) => {
          if (n === latest.current) setPreviewError(errorText(e));
        },
      );
    }, 250);
    return () => clearTimeout(wait);
  }, [name, channel, categories, look, dishIds]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      const body = { name, channel, categories, look, dishIds };
      if (menu) await api(`/kitchen/menus/${menu.id}`, { method: "PUT", body });
      else await api("/kitchen/menus", { method: "POST", body });
      onDone(t("menus.saved", { name }));
    } catch (err) {
      setError({ field: err instanceof ApiError ? err.field : null, message: errorText(err) });
    } finally {
      setSaving(false);
    }
  }
  async function remove() {
    if (!menu) return;
    try {
      await api(`/kitchen/menus/${menu.id}`, { method: "DELETE" });
      onDone(t("menus.removed", { name: menu.name }));
    } catch (err) {
      setError({ field: null, message: errorText(err) });
      setRemoving(false);
    }
  }
  const bad = (field: string) => (error?.field === field ? error.message : null);
  return (
    <form onSubmit={save} noValidate>
      {error && !error.field ? (
        <Notice tone="error" toast>
          {error.message}
        </Notice>
      ) : null}
      <TextField label={t("menus.name")} value={name} onChange={setName} hint={t("menus.nameHint")} error={bad("name")} required />
      <div className="bo-choice">
        <span className="bo-choice__name" aria-hidden="true">
          {t("menus.channel")}
        </span>
        <FilterChips
          label={t("menus.channel")}
          value={channel}
          onChange={setChannel}
          options={CHANNELS() as { value: Menu["channel"]; label: string }[]}
        />
      </div>
      {menu ? <DishOrder menuId={menu.id} channel={channel} dishIds={dishIds} onChange={setDishIds} /> : null}
      {dishIds ? null : data.categories.length ? (
        <ToggleChips
          label={t("menus.categories")}
          value={categories}
          onChange={setCategories}
          options={data.categories.map((c) => ({ value: c, label: c }))}
        />
      ) : (
        <p className="fc-line__sub">{t("menus.noCategories")}</p>
      )}
      {!dishIds && data.categories.length ? <p className="fc-line__sub bo-hint-close">{t("menus.categoriesHint")}</p> : null}
      <div className="bo-choice">
        <span className="bo-choice__name" aria-hidden="true">
          {t("menus.style")}
        </span>
        <FilterChips
          label={t("menus.style")}
          value={look.style}
          onChange={(style) => set({ style })}
          options={[
            { value: "list", label: t("menus.styleList") },
            { value: "cards", label: t("menus.styleCards") },
            { value: "board", label: t("menus.styleBoard") },
          ]}
        />
      </div>
      <div className="bo-choice">
        <span className="bo-choice__name" aria-hidden="true">
          {t("menus.theme")}
        </span>
        <FilterChips
          label={t("menus.theme")}
          value={look.theme}
          onChange={(theme) => set({ theme })}
          options={[
            { value: "light", label: t("menus.themeLight") },
            { value: "dark", label: t("menus.themeDark") },
            { value: "contrast", label: t("menus.themeContrast") },
          ]}
        />
      </div>
      <TextField
        label={t("menus.brand")}
        value={look.brand ?? ""}
        onChange={(v) => set({ brand: v.trim() === "" ? null : v })}
        hint={t("menus.brandHint")}
        error={bad("brand")}
        autoComplete="off"
      />
      <SelectField
        label={t("menus.headingFont")}
        value={look.headingFont ?? ""}
        onChange={(v) => set({ headingFont: v || null })}
        options={fontOptions}
        error={bad("headingFont")}
      />
      <SelectField
        label={t("menus.bodyFont")}
        value={look.bodyFont ?? ""}
        onChange={(v) => set({ bodyFont: v || null })}
        options={fontOptions}
        error={bad("bodyFont")}
      />
      <TextField
        label={t("menus.titleField")}
        value={look.title}
        onChange={(title) => set({ title })}
        hint={t("menus.titleHint")}
        error={bad("title")}
      />
      <div className="bo-choice">
        <span className="bo-choice__name" aria-hidden="true">
          {t("menus.textSize")}
        </span>
        <FilterChips
          label={t("menus.textSize")}
          value={String(look.textSize)}
          onChange={(v) => set({ textSize: Number(v) as Look["textSize"] })}
          options={[
            { value: "1", label: t("menus.small") },
            { value: "2", label: t("menus.medium") },
            { value: "3", label: t("menus.large") },
          ]}
        />
      </div>
      <div className="bo-choice bo-choice--row">
        <FilterChips
          label={t("menus.showPrices")}
          value={look.showPrices ? "on" : "off"}
          onChange={(v) => set({ showPrices: v === "on" })}
          options={onOff()}
        />
        <span aria-hidden="true">{t("menus.showPricesAfter")}</span>
      </div>
      {look.showPrices ? (
        <>
          <ToggleChips
            label={t("menus.priceColumns")}
            options={CHANNELS() as { value: Menu["channel"]; label: string }[]}
            value={look.priceColumns ?? []}
            onChange={(priceColumns) => set({ priceColumns })}
          />
          <p className="fc-line__sub">{t("menus.priceColumnsHint")}</p>
          {(look.priceColumns ?? []).length ? (
            <div className="bo-choice">
              <span className="bo-choice__name" aria-hidden="true">
                {t("menus.priceHeaders")}
              </span>
              <FilterChips
                label={t("menus.priceHeaders")}
                value={look.priceHeaders ?? "words"}
                onChange={(priceHeaders) => set({ priceHeaders })}
                options={[
                  { value: "words", label: t("menus.priceHeadersWords") },
                  { value: "icons", label: t("menus.priceHeadersIcons") },
                ]}
              />
            </div>
          ) : null}
        </>
      ) : null}
      <div className="bo-choice bo-choice--row">
        <FilterChips
          label={t("menus.showAllergens")}
          value={look.showAllergens ? "on" : "off"}
          onChange={(v) => set({ showAllergens: v === "on" })}
          options={onOff()}
        />
        <span aria-hidden="true">{t("menus.showAllergensAfter")}</span>
      </div>
      <div className="bo-choice bo-choice--row">
        <FilterChips
          label={t("menus.showLogo")}
          value={look.showLogo ? "on" : "off"}
          onChange={(v) => set({ showLogo: v === "on" })}
          options={onOff()}
        />
        <span aria-hidden="true">{t("menus.showLogoAfter")}</span>
      </div>
      <h3>{t("menus.preview")}</h3>
      {previewError && !error ? (
        <Notice tone="error" toast>
          {previewError}
        </Notice>
      ) : null}
      <div className="bo-choice">
        <span className="bo-choice__name" aria-hidden="true">
          {t("menus.previewShape")}
        </span>
        <FilterChips
          label={t("menus.previewShape")}
          value={standing ? "standing" : "lying"}
          onChange={(v) => setStanding(v === "standing")}
          options={[
            { value: "lying", label: t("menus.previewLying") },
            { value: "standing", label: t("menus.previewStanding") },
          ]}
        />
      </div>
      {preview ? (
        <div className={standing ? "mb-frame mb-frame--standing" : "mb-frame"}>
          <BuiltMenuView
            data={preview}
            fallbackTitle={name}
            logoSrc={preview.logo ? `/api/kitchen/menu-logo?v=${encodeURIComponent(preview.logo)}` : null}
            fontsBase="/screen/fonts/"
            ownFontsBase="/api/kitchen/menus/fonts/"
          />
        </div>
      ) : null}
      <Actions>
        <Button type="submit" disabled={saving}>
          {t("menus.save")}
        </Button>
        <Button variant="secondary" onClick={onCancel}>
          {t("menus.cancel")}
        </Button>
        {menu ? (
          removing ? (
            <Button variant="secondary" onClick={() => void remove()}>
              {t("menus.reallyRemove")}
            </Button>
          ) : (
            <Button variant="secondary" onClick={() => setRemoving(true)}>
              {t("menus.remove")}
            </Button>
          )
        ) : null}
      </Actions>
    </form>
  );
}
