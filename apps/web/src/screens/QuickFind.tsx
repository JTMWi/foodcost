import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button, TextField, textsOf } from "@foodcost/ui";
import { api } from "../api.ts";
import en from "../locales/en/quickFind.json";

const t = textsOf("web", en);

interface Named {
  id: string;
  name: string;
}
interface Hit {
  key: string;
  label: string;
  kind: string;
  href: string;
}
const MAX_SHOWN = 12;

/** Lower case without accents, so "creme" finds "Crème". */
const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * Find and go (Ctrl K or ⌘ K): type a few letters of a recipe, an ingredient or a tab and open it. The lists are asked for when it first opens, never
 * before. Results are plain links, so Enter on the first one, the arrow keys and a tap all use the address bar the rest of the app uses.
 */
export function QuickFind({ tabs, onClose }: { tabs: { label: string; href: string }[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [recipes, setRecipes] = useState<Named[]>([]);
  const [ingredients, setIngredients] = useState<Named[]>([]);

  useEffect(() => {
    dialog.current?.showModal();
    api<Named[]>("/kitchen/recipes").then(setRecipes, () => {});
    api<Named[]>("/kitchen/ingredients").then(setIngredients, () => {});
  }, []);

  const hits = useMemo<Hit[]>(() => {
    const q = plain(text.trim());
    const all: Hit[] = [
      ...tabs.map((x) => ({ key: `tab:${x.href}`, label: x.label, kind: t("quickFind.screen"), href: x.href })),
      ...recipes.map((r) => ({ key: `r:${r.id}`, label: r.name, kind: t("quickFind.recipe"), href: `#recipes/${r.id}` })),
      ...ingredients.map((i) => ({ key: `i:${i.id}`, label: i.name, kind: t("quickFind.ingredient"), href: `#prices/${i.id}` })),
    ];
    if (!q) return all.slice(0, tabs.length);
    // Names that start with it come first, then names that hold it.
    const starts = all.filter((h) => plain(h.label).startsWith(q));
    const holds = all.filter((h) => !plain(h.label).startsWith(q) && plain(h.label).includes(q));
    return [...starts, ...holds].slice(0, MAX_SHOWN);
  }, [text, tabs, recipes, ingredients]);

  const links = () => [...(list.current?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];
  function fromInput(e: KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      links()[0]?.focus();
    } else if (e.key === "Enter") {
      e.preventDefault();
      links()[0]?.click();
    }
  }
  function fromList(e: KeyboardEvent) {
    const all = links();
    const at = all.indexOf(document.activeElement as HTMLAnchorElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      all[Math.min(at + 1, all.length - 1)]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (at <= 0) dialog.current?.querySelector("input")?.focus();
      else all[at - 1]?.focus();
    }
  }

  return (
    <dialog
      ref={dialog}
      className="fc-ask"
      aria-labelledby="fc-find-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <h2 id="fc-find-title" className="fc-h2">
        {t("quickFind.findAndGo")}
      </h2>
      <div onKeyDown={fromInput}>
        <TextField label={t("quickFind.typeAName")} value={text} onChange={setText} autoComplete="off" />
      </div>
      <div ref={list} onKeyDown={fromList} aria-live="polite">
        {hits.length === 0 ? (
          <p className="fc-muted">{t("quickFind.nothingFound")}</p>
        ) : (
          hits.map((h) => (
            <a key={h.key} className="fc-linkline" href={h.href} onClick={onClose}>
              <span>{h.label}</span>
              <span className="fc-muted">{h.kind}</span>
            </a>
          ))
        )}
      </div>
      <p className="fc-muted">{t("quickFind.keysHint")}</p>
      <Button variant="secondary" onClick={onClose}>
        {t("quickFind.close")}
      </Button>
    </dialog>
  );
}
