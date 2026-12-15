import { useEffect, useRef, useState } from "react";
import { Notice } from "../components";
import { arrangedOrder, placeBlock, type HomeBlockId, type HomeLayout } from "../home-blocks";
import { textsOf } from "../i18n";
import en from "./locales/en/arrange.json";

// The words of arranging are a part of their own, fetched with this screen: the shared words are in the first script of
// every app, the TV screens included, and nobody arranges Home there.
const t = textsOf("ui-arrange", en);

/** What each block is called while arranging. */
export function blockName(id: HomeBlockId): string {
  switch (id) {
    case "next-shift":
      return t("arrange.blockNextShift");
    case "clock":
      return t("arrange.blockClock");
    case "hours":
      return t("arrange.blockHours");
    case "student":
      return t("arrange.blockStudent");
    case "extra-days":
      return t("arrange.blockExtraDays");
    case "tasks":
      return t("arrange.blockTasks");
    case "who-is-in":
      return t("arrange.blockWhoIsIn");
    case "answers":
      return t("arrange.blockAnswers");
    case "due":
      return t("arrange.blockDue");
    case "low-stock":
      return t("arrange.blockLowStock");
    case "orders":
      return t("arrange.blockOrders");
    case "sold":
      return t("arrange.blockSold");
    case "supplier-prices":
      return t("arrange.blockSupplierPrices");
  }
}

/**
 * Home while a person arranges it (ADR 0032, "Blocks a person can arrange"): every block they have, by name, with "Earlier" and
 * "Later", and a box to show or hide it. Nothing is saved until Done. A block they do not have here (another app's, or one their
 * permissions do not give) is not listed and keeps its place. Everything can be done with single taps and from the keyboard.
 */
export default function ArrangeHome({
  layout,
  listed,
  empty,
  save,
  onClose,
}: {
  layout: HomeLayout | null;
  /** The blocks this person has in this app. */
  listed: readonly HomeBlockId[];
  /** The ones among them with nothing to show right now. */
  empty: readonly HomeBlockId[];
  /** Saves the layout, or with null goes back to the standard order. */
  save: (layout: HomeLayout | null) => Promise<void>;
  onClose: () => void;
}) {
  const [order, setOrder] = useState(() => arrangedOrder(layout));
  const [hidden, setHidden] = useState<HomeBlockId[]>(() => layout?.hidden ?? []);
  const [said, setSaid] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [sure, setSure] = useState(false);
  // The button that was pressed keeps the focus after its block moved, so several presses in a row work.
  const focus = useRef<{ id: HomeBlockId; way: "earlier" | "later" } | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const rows = order.filter((id) => listed.includes(id));

  useEffect(() => {
    const want = focus.current;
    if (!want) return;
    focus.current = null;
    const at = rows.indexOf(want.id);
    // At the top there is no "Earlier" left to press, at the bottom no "Later": the other one takes the focus.
    const way = want.way === "earlier" && at === 0 ? "later" : want.way === "later" && at === rows.length - 1 ? "earlier" : want.way;
    buttons.current.get(`${want.id}:${way}`)?.focus();
  });

  const move = (id: HomeBlockId, way: "earlier" | "later") => {
    const to = rows.indexOf(id) + (way === "earlier" ? -1 : 1);
    if (to < 0 || to >= rows.length) return;
    focus.current = { id, way };
    setOrder(placeBlock(order, id, to, listed));
    setSaid(t("arrange.place", { name: blockName(id), place: to + 1, count: rows.length }));
  };
  const send = async (next: HomeLayout | null) => {
    setBusy(true);
    setFailed(false);
    try {
      await save(next);
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <section className="fc-arrange" aria-label={t("arrange.title")}>
      <h2 className="fc-h2">{t("arrange.title")}</h2>
      <p className="fc-lead">{t("arrange.lead")}</p>
      <ol className="fc-arrange__list">
        {rows.map((id, at) => {
          const name = blockName(id);
          const off = hidden.includes(id);
          return (
            <li key={id} className={off ? "fc-arrange__row fc-arrange__row--off" : "fc-arrange__row"}>
              <span className="fc-arrange__name">
                {name}
                {off ? (
                  <span className="fc-line__sub">{t("arrange.hidden")}</span>
                ) : empty.includes(id) ? (
                  <span className="fc-line__sub">{t("arrange.empty")}</span>
                ) : null}
              </span>
              <label className="fc-arrange__show">
                <input
                  type="checkbox"
                  checked={!off}
                  aria-label={t("arrange.showNamed", { name })}
                  onChange={(e) => setHidden(e.target.checked ? hidden.filter((h) => h !== id) : [...hidden, id])}
                />
                <span aria-hidden="true">{t("arrange.show")}</span>
              </label>
              <button
                type="button"
                className="fc-arrange__move"
                aria-label={t("arrange.earlierNamed", { name })}
                disabled={at === 0}
                ref={(el) => void (el ? buttons.current.set(`${id}:earlier`, el) : buttons.current.delete(`${id}:earlier`))}
                onClick={() => move(id, "earlier")}
              >
                {t("arrange.earlier")}
              </button>
              <button
                type="button"
                className="fc-arrange__move"
                aria-label={t("arrange.laterNamed", { name })}
                disabled={at === rows.length - 1}
                ref={(el) => void (el ? buttons.current.set(`${id}:later`, el) : buttons.current.delete(`${id}:later`))}
                onClick={() => move(id, "later")}
              >
                {t("arrange.later")}
              </button>
            </li>
          );
        })}
      </ol>
      <p className="fc-arrange__said" role="status" aria-live="polite">
        {said}
      </p>
      {failed ? <Notice tone="error">{t("arrange.notSaved")}</Notice> : null}
      <div className="fc-arrange__actions">
        <button type="button" className="fc-button" disabled={busy} onClick={() => void send({ order, hidden })}>
          {t("arrange.done")}
        </button>
        <button type="button" className="fc-button fc-button--secondary" disabled={busy} onClick={onClose}>
          {t("arrange.cancel")}
        </button>
        <button
          type="button"
          className="fc-button fc-button--secondary"
          disabled={busy}
          onClick={() => (sure ? void send(null) : setSure(true))}
        >
          {sure ? t("arrange.resetAgain") : t("arrange.reset")}
        </button>
      </div>
    </section>
  );
}
