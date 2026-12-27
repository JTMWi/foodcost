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

/** What matches the typed text: the screens first, then recipes and ingredients (asked for once `load` is true). */
function useHits(tabs: { label: string; href: string }[], text: string, load: boolean) {
  const [recipes, setRecipes] = useState<Named[]>([]);
  const [ingredients, setIngredients] = useState<Named[]>([]);
  useEffect(() => {
    if (!load) return;
    api<Named[]>("/kitchen/recipes").then(setRecipes, () => {});
    api<Named[]>("/kitchen/ingredients").then(setIngredients, () => {});
  }, [load]);
  return useMemo<Hit[]>(() => {
    const q = plain(text.trim());
    const all: Hit[] = [
      ...tabs.map((x) => ({ key: `tab:${x.href}`, label: x.label, kind: "", href: x.href })),
      ...recipes.map((r) => ({ key: `r:${r.id}`, label: r.name, kind: t("quickFind.recipe"), href: `#recipes/${r.id}` })),
      ...ingredients.map((i) => ({ key: `i:${i.id}`, label: i.name, kind: t("quickFind.ingredient"), href: `#prices/${i.id}` })),
    ];
    if (!q) return all.slice(0, tabs.length);
    // Names that start with it come first, then names that hold it.
    const starts = all.filter((h) => plain(h.label).startsWith(q));
    const holds = all.filter((h) => !plain(h.label).startsWith(q) && plain(h.label).includes(q));
    return [...starts, ...holds].slice(0, MAX_SHOWN);
  }, [text, tabs, recipes, ingredients]);
}

/** The arrow keys and Enter of a find box: Enter opens the first result, the arrows walk the list. */
function useKeys(list: React.RefObject<HTMLDivElement | null>, input: () => HTMLInputElement | null | undefined) {
  const links = () => [...(list.current?.querySelectorAll<HTMLAnchorElement>("a") ?? [])];
  return {
    fromInput(e: KeyboardEvent) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        links()[0]?.focus();
      } else if (e.key === "Enter") {
        e.preventDefault();
        links()[0]?.click();
      }
    },
    fromList(e: KeyboardEvent) {
      const all = links();
      const at = all.indexOf(document.activeElement as HTMLAnchorElement);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        all[Math.min(at + 1, all.length - 1)]?.focus();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        if (at <= 0) input()?.focus();
        else all[at - 1]?.focus();
      }
    },
  };
}

function HitLinks({ hits, onGo }: { hits: Hit[]; onGo: () => void }) {
  return hits.length === 0 ? (
    <p className="fc-muted">{t("quickFind.nothingFound")}</p>
  ) : (
    <>
      {hits.map((h) => (
        <a key={h.key} className="fc-linkline" href={h.href} onClick={onGo}>
          <span>{h.label}</span>
          {h.kind ? <span className="fc-muted">({h.kind})</span> : null}
        </a>
      ))}
    </>
  );
}

/**
 * The search bar on Home: the same find and go, drawn in the page. Nothing is asked for until the person focuses or types in it,
 * and the results are plain links under it.
 */
export function FindBar({ tabs }: { tabs: { label: string; href: string }[] }) {
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const [asked, setAsked] = useState(false);
  const hits = useHits(tabs, text, asked);
  const keys = useKeys(list, () => field.current?.querySelector("input"));
  const open = text.trim() !== "";
  return (
    <div
      role="search"
      onFocus={() => setAsked(true)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setText("");
      }}
    >
      <div ref={field} onKeyDown={keys.fromInput}>
        <TextField label={t("quickFind.bar")} type="search" value={text} onChange={setText} autoComplete="off" />
      </div>
      {open ? (
        <div ref={list} onKeyDown={keys.fromList} aria-live="polite">
          <HitLinks hits={hits} onGo={() => setText("")} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Find and go (Ctrl K or ⌘ K): type a few letters of a recipe, an ingredient or a tab and open it. The lists are asked for when it first opens, never
 * before. Results are plain links, so Enter on the first one, the arrow keys and a tap all use the address bar the rest of the app uses.
 */
export function QuickFind({ tabs, onClose }: { tabs: { label: string; href: string }[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [text, setText] = useState("");
  const hits = useHits(tabs, text, true);
  const keys = useKeys(list, () => dialog.current?.querySelector("input"));

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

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
      <div onKeyDown={keys.fromInput}>
        <TextField label={t("quickFind.typeAName")} value={text} onChange={setText} autoComplete="off" />
      </div>
      <div ref={list} onKeyDown={keys.fromList} aria-live="polite">
        <HitLinks hits={hits} onGo={onClose} />
      </div>
      <p className="fc-muted">{t("quickFind.keysHint")}</p>
      <Button variant="secondary" onClick={onClose}>
        {t("quickFind.close")}
      </Button>
    </dialog>
  );
}
