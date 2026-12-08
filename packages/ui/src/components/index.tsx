import { useId, type ReactNode } from "react";

/* Small, theme-agnostic building blocks. They only use fc-* classes; the look comes from tokens. */

export function Screen({ children }: { children: ReactNode }) {
  return <div className="fc-screen">{children}</div>;
}

export function ScreenHeader({ kicker, title }: { kicker?: string; title: string }) {
  return (
    <header className="fc-header">
      {kicker ? <div className="fc-header__kicker">{kicker}</div> : null}
      <h1 className="fc-header__title">{title}</h1>
    </header>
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

export function StatusMark({ status }: { status: Status }) {
  return <span className={`fc-mark fc-mark--${status}`} aria-hidden="true" />;
}

export function Line({
  label,
  sub,
  value,
  status,
  total,
}: {
  label: ReactNode;
  sub?: ReactNode;
  value: ReactNode;
  status?: Status;
  total?: boolean;
}) {
  return (
    <div className={total ? "fc-line fc-line--total" : "fc-line"}>
      {status ? <StatusMark status={status} /> : null}
      <span className="fc-line__label">
        {label}
        {sub ? <span className="fc-line__sub">{sub}</span> : null}
      </span>
      <span className="fc-line__leader" aria-hidden="true" />
      <span className="fc-line__value">{value}</span>
    </div>
  );
}

export function Missing({ children }: { children: ReactNode }) {
  return <span className="fc-missing">{children}</span>;
}

export function Button({
  children,
  variant = "primary",
  onClick,
}: {
  children: ReactNode;
  variant?: "primary" | "secondary";
  onClick?: () => void;
}) {
  return (
    <button type="button" className={variant === "primary" ? "fc-button" : "fc-button fc-button--secondary"} onClick={onClick}>
      {children}
    </button>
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
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: "text" | "search" | "number";
}) {
  const id = useId();
  return (
    <div className="fc-field">
      <label htmlFor={id}>{label}</label>
      <input id={id} type={type} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

export interface ChipOption<T extends string> {
  value: T;
  label: string;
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

/** A percentage against a target, for example food cost. */
export function Meter({ label, value, target }: { label: string; value: number; target: number }) {
  const over = value > target;
  const pct = (n: number) => `${Math.max(0, Math.min(100, n))}%`;
  const diff = Math.abs(target - value).toFixed(1);
  return (
    <div className="fc-meter">
      <div className="fc-meter__head">
        <div>
          <div style={{ fontSize: 14, fontWeight: 600 }}>{label}</div>
          <div className="fc-figure__value">{value.toFixed(1)}%</div>
        </div>
        <div style={{ textAlign: "right", fontSize: 15 }}>
          Target {target}%
          <br />
          <strong className={over ? "fc-delta--bad" : undefined}>
            {diff} points {over ? "over" : "under"}
          </strong>
        </div>
      </div>
      <div
        className="fc-meter__track"
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value.toFixed(1)}%, target ${target}%`}
      >
        <div className={over ? "fc-meter__fill fc-meter__fill--over" : "fc-meter__fill"} style={{ width: pct(value) }} />
        <div className="fc-meter__target" style={{ left: pct(target) }} />
      </div>
      <div className="fc-meter__note">The red line is your target.</div>
    </div>
  );
}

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
  return (
    <div className="fc-stepper">
      <button type="button" aria-label={`Less ${label}`} onClick={() => onChange(Math.max(0, round(value - step)))}>
        −
      </button>
      <output aria-live="polite" aria-label={label}>
        {format(value)}
      </output>
      <button type="button" aria-label={`More ${label}`} onClick={() => onChange(round(value + step))}>
        +
      </button>
    </div>
  );
}

export interface NavItem {
  id: string;
  label: string;
  href: string;
}

export function BottomNav({
  items,
  current,
  onNavigate,
}: {
  items: NavItem[];
  current: string;
  onNavigate?: (id: string) => void;
}) {
  return (
    <nav className="fc-nav" aria-label="Main">
      {items.map((i) => (
        <a
          key={i.id}
          href={i.href}
          aria-current={i.id === current ? "page" : undefined}
          onClick={(e) => {
            if (onNavigate) {
              e.preventDefault();
              onNavigate(i.id);
            }
          }}
        >
          {i.label}
        </a>
      ))}
    </nav>
  );
}
