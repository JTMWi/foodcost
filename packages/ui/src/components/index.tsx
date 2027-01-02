import { t } from "../texts";
import { showToast, Toaster } from "../toast";
import { productName } from "../install";
import { useRequired } from "../required";
import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";

/* Small, theme-agnostic building blocks. They only use fc-* classes; the look comes from tokens. */

/** `desk`: on a monitor the page takes the whole window and the tabs stand at the side (for people who run the business). */
export function Screen({ children, desk }: { children: ReactNode; desk?: boolean }) {
  useEffect(() => {
    let release: (() => void) | undefined;
    let live = true;
    void import("../sticky-menus").then((m) => {
      if (live) release = m.watchMenus();
    });
    return () => {
      live = false;
      release?.();
    };
  }, []);
  // First stop for the keyboard: jumps past the header to the content. A button, not a link: the apps use the
  // address's # part for their screens, so a link to "#content" would change the screen.
  const skip = (e: { currentTarget: HTMLElement }) => {
    const main = e.currentTarget.closest(".fc-screen")?.querySelector<HTMLElement>("main");
    if (!main) return;
    main.tabIndex = -1;
    main.focus();
  };
  return (
    <div className={desk ? "fc-screen fc-screen--desk" : "fc-screen"}>
      <button type="button" className="fc-skip" onClick={skip}>
        {t("components.skipToContent")}
      </button>
      {children}
      <Toaster />
    </div>
  );
}

/**
 * `action` is a small control beside the title, such as a pen that edits what the page is about.
 * `actionMenu` is the page's few main buttons (its action menu), in a wrapping row under the title and the tab menu (Buttons, or links drawn as buttons).
 */
export function ScreenHeader({
  kicker,
  title,
  action,
  actionMenu,
}: {
  kicker?: string;
  title: string;
  action?: ReactNode;
  actionMenu?: ReactNode;
}) {
  // The tab, the history and a screen reader name the page after what it shows: "Recipes · Foodcost".
  useEffect(() => {
    const was = document.title;
    document.title = title ? `${title} · ${productName()}` : productName();
    return () => {
      document.title = was;
    };
  }, [title]);
  // The page's main buttons are a bar of their own under the header: it stays at the top while the page scrolls,
  // so the title scrolls away and the buttons are always in reach.
  return (
    <>
      <header className={actionMenu ? "fc-header fc-header--action-menu" : "fc-header"}>
        {kicker ? <div className="fc-header__kicker">{kicker}</div> : null}
        {action ? (
          <div className="fc-header__row">
            <h1 className="fc-header__title">{title}</h1>
            {action}
          </div>
        ) : (
          <h1 className="fc-header__title">{title}</h1>
        )}
      </header>
      {actionMenu ? <div className="fc-header__action-menu">{actionMenu}</div> : null}
    </>
  );
}

export function Body({ children }: { children: ReactNode }) {
  return <main className="fc-body">{children}</main>;
}

export function Figure({ value, caption }: { value: string; caption?: ReactNode }) {
  return (
    <div className="fc-figure">
      <div className="fc-figure__value">{value}</div>
      {caption ? <div className="fc-figure__caption">{caption}</div> : null}
    </div>
  );
}

export type Status = "good" | "bad" | "attention";

export function StatusMark({ status, label }: { status: Status; label?: string }) {
  if (label) return <span className={`fc-mark fc-mark--${status}`} role="img" aria-label={label} title={label} />;
  return <span className={`fc-mark fc-mark--${status}`} aria-hidden="true" />;
}

export function Line({
  label,
  sub,
  value,
  status,
  statusLabel,
  total,
}: {
  label: ReactNode;
  sub?: ReactNode;
  value: ReactNode;
  status?: Status;
  statusLabel?: string;
  total?: boolean;
}) {
  return (
    <div className={total ? "fc-line fc-line--total" : "fc-line"}>
      {status ? <StatusMark status={status} {...(statusLabel ? { label: statusLabel } : {})} /> : null}
      <span className="fc-line__label">
        {label}
        {sub ? <span className="fc-line__sub">{sub}</span> : null}
      </span>
      <span className="fc-line__leader" aria-hidden="true" />
      <span className="fc-line__value">{value}</span>
    </div>
  );
}

/**
 * A bar for a change in percent: from the middle to the right for a rise, to the left for a fall, as long as `value` is of
 * `max`. Drawn with SVG attributes (no inline style, the CSP allows none) and hidden from screen readers: the number beside it
 * says the same.
 */
export function ChangeBar({ value, max }: { value: number; max: number }) {
  const half = max > 0 ? Math.min(50, (Math.abs(value) / max) * 50) : 0;
  return (
    <svg className="fc-changebar" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true" focusable="false">
      <rect className="fc-changebar__track" x="0" y="2.5" width="100" height="1" />
      {half > 0 ? (
        <rect
          className={value > 0 ? "fc-changebar__up" : "fc-changebar__down"}
          x={value > 0 ? 50 : 50 - half}
          y="0"
          width={half}
          height="6"
        />
      ) : null}
      <rect className="fc-changebar__zero" x="49.5" y="0" width="1" height="6" />
    </svg>
  );
}

export function Missing({ children }: { children: ReactNode }) {
  return <span className="fc-missing">{children}</span>;
}

export function Button({
  children,
  variant = "primary",
  onClick,
  type = "button",
  disabled,
  label,
}: {
  children: ReactNode;
  variant?: "primary" | "secondary";
  onClick?: () => void;
  type?: "button" | "submit";
  disabled?: boolean;
  /** A shorter name for screen readers, when the words on the button are long. */
  label?: string;
}) {
  return (
    <button
      type={type}
      aria-label={label}
      disabled={disabled}
      className={variant === "primary" ? "fc-button" : "fc-button fc-button--secondary"}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A link styled as a button, for downloads and pages outside the app. */
export function ButtonLink({
  children,
  href,
  variant = "secondary",
  download,
}: {
  children: ReactNode;
  href: string;
  variant?: "primary" | "secondary";
  download?: boolean;
}) {
  return (
    <a href={href} download={download || undefined} className={variant === "primary" ? "fc-button" : "fc-button fc-button--secondary"}>
      {children}
    </a>
  );
}

export function Actions({ children }: { children: ReactNode }) {
  return <div className="fc-actions">{children}</div>;
}

export function TextField({
  label,
  value,
  onChange,
  type = "text",
  error,
  hint,
  autoComplete,
  inputMode,
  required,
  name,
  onBlur,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Asked when the person leaves the field (a note that saves by itself). */
  onBlur?: () => void;
  type?: "text" | "search" | "number" | "email" | "password" | "date" | "time" | "tel";
  /** Shown under the field and announced; marks the field invalid. */
  error?: string | null | undefined;
  hint?: string;
  autoComplete?: string;
  inputMode?: "text" | "decimal" | "numeric" | "email" | "search" | "tel";
  required?: boolean;
  name?: string;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const [shown, setShown] = useState(false);
  const secret = type === "password";
  const need = useRequired(required, value, label, type !== "date" && type !== "time");
  const shownError = error || need.message;
  const input = (
    <input
      id={id}
      name={name}
      type={secret && shown ? "text" : type}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      autoComplete={autoComplete}
      inputMode={inputMode}
      {...need.props}
      onBlur={() => {
        need.props.onBlur?.();
        onBlur?.();
      }}
      aria-invalid={shownError ? true : undefined}
      aria-describedby={shownError || hint ? noteId : undefined}
      {...(secret && shown ? { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } : {})}
    />
  );
  return (
    <div className="fc-field">
      <label htmlFor={id}>{label}</label>
      {need.mark ? (
        <span className="fc-field__req" aria-hidden="true">
          {need.mark}
        </span>
      ) : null}
      {secret ? (
        <div className="fc-field__secret">
          {input}
          <button
            type="button"
            className="fc-field__reveal"
            aria-label={shown ? t("components.hideField", { label }) : t("components.showField", { label })}
            onClick={() => setShown(!shown)}
          >
            {shown ? t("components.hide") : t("components.show")}
          </button>
        </div>
      ) : (
        input
      )}
      {shownError ? (
        <span id={noteId} className="fc-field__error">
          {shownError}
        </span>
      ) : hint ? (
        <span id={noteId} className="fc-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/** Several lines of text, for instructions and notes. */
export function TextAreaField({
  label,
  value,
  onChange,
  error,
  hint,
  rows = 4,
  required,
  onBlur,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** Asked when the person leaves the field (a note that saves by itself). */
  onBlur?: () => void;
  error?: string | null | undefined;
  hint?: string;
  rows?: number;
  required?: boolean;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const need = useRequired(required, value, label);
  const shownError = error || need.message;
  return (
    <div className="fc-field">
      <label htmlFor={id}>{label}</label>
      {need.mark ? (
        <span className="fc-field__req" aria-hidden="true">
          {need.mark}
        </span>
      ) : null}
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...need.props}
        onBlur={() => {
          need.props.onBlur?.();
          onBlur?.();
        }}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={shownError || hint ? noteId : undefined}
      />
      {shownError ? (
        <span id={noteId} className="fc-field__error">
          {shownError}
        </span>
      ) : hint ? (
        <span id={noteId} className="fc-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  onChange,
  options,
  error,
  hint,
  disabled,
  required,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  error?: string | null | undefined;
  hint?: string;
  /** Shown but not changeable: a value that is set for this person. */
  disabled?: boolean;
  /** Needs a choice: an option with the empty value does not count. */
  required?: boolean;
}) {
  const id = useId();
  const need = useRequired(required, value, label, false);
  const shownError = error || need.message;
  return (
    <div className="fc-field">
      <label htmlFor={id}>{label}</label>
      {need.mark ? (
        <span className="fc-field__req" aria-hidden="true">
          {need.mark}
        </span>
      ) : null}
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        {...need.props}
        aria-invalid={shownError ? true : undefined}
        aria-describedby={shownError || hint ? `${id}-note` : undefined}
        disabled={disabled}
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      {shownError ? (
        <span id={`${id}-note`} className="fc-field__error">
          {shownError}
        </span>
      ) : hint ? (
        <span id={`${id}-note`} className="fc-field__hint">
          {hint}
        </span>
      ) : null}
    </div>
  );
}

/**
 * A message about the whole screen: an error (announced at once) or a plain note. With `toast` the same words also pop
 * up at the bottom of the screen for a while, for screens so long that the notice is out of sight when it appears.
 */
export function Notice({ children, tone = "info", toast = false }: { children: ReactNode; tone?: "info" | "error"; toast?: boolean }) {
  const words = typeof children === "string" ? children : "";
  useEffect(() => {
    // The notice announces itself, so the pop-up stays quiet for screen readers.
    if (toast && words) showToast(words, tone, { announce: false });
  }, [toast, words, tone]);
  return (
    <p className={tone === "error" ? "fc-notice fc-notice--error" : "fc-notice"} role={tone === "error" ? "alert" : "status"}>
      {children}
    </p>
  );
}

/**
 * A yes-or-no on a form, with room for a line that says what it means. The one checkbox of every app.
 * `bare` is the box alone, for a row of a list or a "select all" whose words are somewhere else: the label is then read aloud, not drawn.
 */
export function Check({
  label,
  hint,
  checked,
  disabled,
  bare,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  bare?: boolean;
  onChange: (v: boolean) => void;
}) {
  if (bare)
    return <input type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />;
  return (
    <label className="fc-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint ? <span className="fc-check__hint">{hint}</span> : null}
      </span>
    </label>
  );
}

/** The way back from a screen opened out of a list, at the top of its page. `label` names where it goes ("Ingredients"). */
export function BackLink({ href, label, onOpen }: { href: string; label: string; onOpen?: () => void }) {
  return (
    <a
      className="fc-backlink"
      href={href}
      onClick={(e) => {
        if (onOpen) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      {label}
    </a>
  );
}

/** What a list says when it has nothing in it: one sentence, and the button that fills it. */
export function EmptyState({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="fc-empty">
      <p>{children}</p>
      {action}
    </div>
  );
}

/** A small choice: a pill button that can be pressed (a filter, a kind to add). One look, focus ring and touch size for every such button. */
export function Chip({
  pressed,
  onClick,
  disabled,
  className,
  label,
  children,
}: {
  /** Leave out for a button that is not a toggle. */
  pressed?: boolean;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  /** Words for a screen reader when the visible words are not enough. */
  label?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={className ? `fc-chip ${className}` : "fc-chip"}
      aria-pressed={pressed}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A button that reads as a link: an action inside a sentence or a bar ("Send now", "OK"). */
export function LinkButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" className="fc-linkbutton" disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

/** A table of figures or names. The spacing and the collapsed borders are shared; a screen adds its own class for what is special. */
export function DataTable({ className, children }: { className?: string; children: ReactNode }) {
  return <table className={className ? `fc-table ${className}` : "fc-table"}>{children}</table>;
}

/** A list row that opens something: the whole row is the link. */
export function LinkLine({
  href,
  label,
  sub,
  value,
  status,
  statusLabel,
  onOpen,
}: {
  href: string;
  label: ReactNode;
  sub?: ReactNode;
  value: ReactNode;
  status?: Status;
  statusLabel?: string;
  onOpen?: () => void;
}) {
  return (
    <a
      className="fc-linkline"
      href={href}
      onClick={(e) => {
        if (onOpen) {
          e.preventDefault();
          onOpen();
        }
      }}
    >
      <Line label={label} sub={sub} value={value} {...(status ? { status } : {})} {...(statusLabel ? { statusLabel } : {})} />
    </a>
  );
}

export interface ChipOption<T extends string> {
  value: T;
  label: string;
  /** Shown but not changeable. */
  disabled?: boolean;
}

export function FilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ChipOption<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="fc-chips" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" className="fc-chip" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Stock is shown in two groups: food ("Food": bought food and what the kitchen makes) and non-food
 * ("Non-food": cleaning products, packaging, small equipment). It is only a view of an item's kind.
 */
export type StockGroupChoice = "all" | "food" | "nonfood";
/** Does an item belong in the chosen group? `supply` is the item's flag from the stock list. */
export const inStockGroup = (supply: boolean, group: StockGroupChoice) => group === "all" || (group === "nonfood") === supply;
/** The choice for this device, kept like the theme. Not an API: the server takes `?group=food|nonfood`. */
export function useStockGroup(app: string): [StockGroupChoice, (g: StockGroupChoice) => void] {
  const key = `foodcost.${app}.stockGroup`;
  const [group, set] = useState<StockGroupChoice>(() => {
    try {
      const v = localStorage.getItem(key);
      return v === "food" || v === "nonfood" ? v : "all";
    } catch {
      return "all";
    }
  });
  return [
    group,
    (g) => {
      set(g);
      try {
        localStorage.setItem(key, g);
      } catch {
        /* private mode */
      }
    },
  ];
}
/** Chips for the two groups; nothing at all when only one kind of item exists (`both` false). */
/** The words on the chips: each app keeps them in its own catalogue, so an app that has no stock carries none. */
export interface StockGroupWords {
  label: string;
  all: string;
  food: string;
  nonfood: string;
}
export function StockGroupChips({
  value,
  onChange,
  words,
  both = true,
}: {
  value: StockGroupChoice;
  onChange: (g: StockGroupChoice) => void;
  words: StockGroupWords;
  both?: boolean;
}) {
  if (!both) return null;
  return (
    <FilterChips
      label={words.label}
      value={value}
      onChange={onChange}
      options={[
        { value: "all", label: words.all },
        { value: "food", label: words.food },
        { value: "nonfood", label: words.nonfood },
      ]}
    />
  );
}

/**
 * Chips that pick one, several or all options, for example stock locations.
 * An empty list means all. Tapping an option while all are shown picks just
 * that one; tapping more adds them; "All" goes back to everything.
 */
export function MultiFilterChips<T extends string>({
  label,
  options,
  value,
  onChange,
  allLabel = t("components.all"),
}: {
  label: string;
  options: ChipOption<T>[];
  value: T[];
  onChange: (v: T[]) => void;
  allLabel?: string;
}) {
  const all = value.length === 0 || value.length === options.length;
  const toggle = (v: T) => {
    if (all) return onChange([v]);
    const next = value.includes(v) ? value.filter((x) => x !== v) : [...value, v];
    onChange(next.length === options.length ? [] : next);
  };
  return (
    <div className="fc-chips" role="group" aria-label={label}>
      <button type="button" className="fc-chip" aria-pressed={all} onClick={() => onChange([])}>
        {allLabel}
      </button>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="fc-chip"
          aria-pressed={!all && value.includes(o.value)}
          onClick={() => toggle(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Pick any number of options, or none: for facts such as allergens, not for filters. */
export function ToggleChips<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ChipOption<T>[];
  value: T[];
  onChange: (v: T[]) => void;
}) {
  const toggle = (v: T) => onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <fieldset className="fc-togglechips">
      <legend>{label}</legend>
      <div className="fc-chips">
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            className="fc-chip"
            aria-pressed={value.includes(o.value)}
            disabled={o.disabled}
            onClick={() => toggle(o.value)}
          >
            {o.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/** A percentage against a target, for example food cost. */
export function Meter({ label, value, target }: { label: string; value: number; target: number }) {
  const over = value > target;
  const pct = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
  const gap = Math.round(Math.abs(target - value) * 10) / 10;
  const verdict =
    gap === 0
      ? t("components.onTarget")
      : over
        ? t("components.tooMuch", { gap: formatPercent(gap) })
        : t("components.better", { gap: formatPercent(gap) });
  return (
    <div className="fc-meter">
      <div className="fc-meter__head">
        <div>
          <div className="fc-meter__label">{label}</div>
          <div className="fc-figure__value">{value.toFixed(1)}%</div>
        </div>
        <div className="fc-meter__side">
          {t("components.target", { target })}
          <br />
          <strong className={over ? "fc-delta--bad" : undefined}>{verdict}</strong>
        </div>
      </div>
      <div
        className="fc-meter__track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={t("components.target2", { value: value.toFixed(1), target, verdict: verdict.toLowerCase() })}
      >
        <div className={over ? "fc-meter__fill fc-meter__fill--over" : "fc-meter__fill"} style={{ width: pct(value) }} />
        <div className="fc-meter__target" style={{ left: pct(target) }} />
      </div>
      <div className="fc-meter__note">{t("components.theRedLineIsYourTarget")}</div>
    </div>
  );
}

/** 2.5 → "2.5%", 3 → "3%". */
const formatPercent = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)}%`;

/** Reads "1,5" and "1.5" alike; null when it isn't a number. */
export function parseDecimal(text: string): number | null {
  const t = text.trim().replace(/\s/g, "").replace(",", ".");
  if (!t || !/^-?\d*\.?\d+$|^-?\d+\.$/.test(t)) return null;
  return Number(t);
}

/**
 * A number with − and + buttons. The number itself is a field too: tap it,
 * type the amount and press Enter or leave the field. Anything that isn't a
 * number puts the last value back.
 */
export function Stepper({
  label,
  value,
  step = 1,
  onChange,
  format = (n: number) => String(n),
}: {
  label: string;
  value: number;
  step?: number;
  onChange: (v: number) => void;
  format?: (n: number) => string;
}) {
  const round = (n: number) => Math.round(n * 1000) / 1000;
  const [draft, setDraft] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const justFocused = useRef(false);
  const editing = draft !== null;
  // Select the whole number once the field shows the raw value, so typing replaces it.
  useEffect(() => {
    if (editing) field.current?.select();
  }, [editing]);
  const commit = () => {
    if (draft === null) return;
    const n = parseDecimal(draft);
    if (n !== null && n >= 0 && round(n) !== value) onChange(round(n));
    setDraft(null);
  };
  return (
    <div className="fc-stepper">
      <button type="button" aria-label={t("components.less", { label })} onClick={() => onChange(Math.max(0, round(value - step)))}>
        −
      </button>
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={draft ?? format(value)}
        size={Math.max(3, (draft ?? format(value)).length)}
        ref={field}
        onFocus={() => {
          justFocused.current = true;
          setDraft(String(value));
        }}
        onMouseUp={(e) => {
          if (justFocused.current) e.preventDefault();
          justFocused.current = false;
        }}
        onChange={(e) => setDraft(e.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
      <button type="button" aria-label={t("components.more", { label })} onClick={() => onChange(round(value + step))}>
        +
      </button>
    </div>
  );
}

export interface NavItem {
  id: string;
  label: string;
  href: string;
  /** "only": drawn only in the sidebar of a desk screen; "never": left out of it (the phone's "More"). */
  desk?: "only" | "never";
  /** "apps": a link into another app; the sidebar sets these apart under one heading. */
  group?: "apps";
}

export function Sidebar({ items, current, onNavigate }: { items: NavItem[]; current: string; onNavigate?: (id: string) => void }) {
  // A menu that only the desk sidebar shows is, on a phone, inside "More": that item stands for it.
  const inMore = items.find((i) => i.id === current)?.desk === "only";
  return (
    <nav className="fc-sidebar" aria-label={t("components.main")}>
      {items.map((i) => (
        <Fragment key={i.id}>
          <a
            href={i.href}
            data-desk={i.desk}
            data-group={i.group}
            // The first letter, drawn by the style sheet when a desk sidebar is folded to a rail (a template's choice).
            data-initial={i.label.trim().charAt(0).toUpperCase()}
            aria-current={i.id === current || (inMore && i.id === "more") ? "page" : undefined}
            onClick={(e) => {
              if (onNavigate) {
                e.preventDefault();
                onNavigate(i.id);
              }
            }}
          >
            {i.label}
          </a>
        </Fragment>
      ))}
    </nav>
  );
}
