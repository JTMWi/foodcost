import { useEffect, useState, type FormEvent } from "react";
import { Actions, Body, Button, Line, Notice, ScreenHeader, TextField, ToggleChips, textsOf } from "@foodcost/ui";
import { api, ApiError, organizesCookbooks } from "../api.ts";
import { DeleteButton, offerUndo } from "../undo.tsx";
import en from "../locales/en/cookbooks.json";

const t = textsOf("web", en);

export interface Cookbook {
  id: string;
  name: string;
  recipeIds: string[];
}

const say = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Makes a cookbook from a typed name; the field says what is wrong with a name. */
function NewCookbook({ onMade }: { onMade: () => void }) {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  async function add(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await api("/kitchen/cookbooks", { method: "POST", body: { name } });
      setName("");
      onMade();
    } catch (err) {
      setError(say(err));
    }
  }
  return (
    <form onSubmit={add} noValidate>
      <TextField label={t("cookbooks.newCookbook")} value={name} onChange={setName} error={error} />
      <Actions>
        <Button type="submit" variant="secondary" disabled={!name.trim()}>
          {t("cookbooks.addCookbook")}
        </Button>
      </Actions>
    </form>
  );
}

/** Which cookbooks one recipe is on: chips that save at once, and a field for a cookbook that is not there yet. */
export function RecipeCookbooks({ recipeId, role, onChanged }: { recipeId: string; role: string; onChanged?: () => void }) {
  const [books, setBooks] = useState<Cookbook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => api<Cookbook[]>("/kitchen/cookbooks").then(setBooks, (e: Error) => setError(e.message));
  useEffect(() => void load(), []);
  if (!books) return error ? <Notice tone="error">{error}</Notice> : null;
  const on = books.filter((b) => b.recipeIds.includes(recipeId)).map((b) => b.id);
  const mayEdit = organizesCookbooks(role);
  if (!mayEdit && !on.length) return null;
  async function change(ids: string[]) {
    setError(null);
    try {
      await api(`/kitchen/recipes/${recipeId}/cookbooks`, { method: "PUT", body: { cookbookIds: ids } });
      await load();
      onChanged?.();
    } catch (e) {
      setError(say(e));
    }
  }
  return (
    <section aria-labelledby="recipe-cookbooks">
      {error ? <Notice tone="error">{error}</Notice> : null}
      {mayEdit && books.length ? (
        <ToggleChips
          label={t("cookbooks.onCookbooks")}
          value={on}
          onChange={(ids) => void change(ids)}
          options={books.map((b) => ({ value: b.id, label: b.name }))}
        />
      ) : books.length ? (
        <p className="fc-line__sub">
          {t("cookbooks.inCookbooks", {
            names: books
              .filter((b) => on.includes(b.id))
              .map((b) => b.name)
              .join(", "),
          })}
        </p>
      ) : null}
      {mayEdit ? (
        <NewCookbook
          onMade={() =>
            void api<Cookbook[]>("/kitchen/cookbooks").then((all) => {
              // The one just made is the last in the order: put the recipe on it.
              const made = all[all.length - 1];
              setBooks(all);
              if (made) void change([...on, made.id]);
            })
          }
        />
      ) : null}
    </section>
  );
}

/** The back office of cookbooks on the phone: add, rename, move up or down, and take away. Taking one away never takes a recipe. */
export function ManageCookbooks({ role, go }: { role: string; go: (path: string) => void }) {
  const [books, setBooks] = useState<Cookbook[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const load = () => api<Cookbook[]>("/kitchen/cookbooks").then(setBooks, (e: Error) => setError(e.message));
  useEffect(() => void load(), []);
  const mayEdit = organizesCookbooks(role);
  async function act(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : say(e));
    }
  }
  const move = (i: number, by: -1 | 1) => {
    if (!books) return;
    const ids = books.map((b) => b.id);
    const j = i + by;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    void act(() => api("/kitchen/cookbooks/order", { method: "PUT", body: { ids } }));
  };
  return (
    <>
      <ScreenHeader
        kicker={books ? t("cookbooks.count", { count: books.length }) : t("cookbooks.loading")}
        title={t("cookbooks.title")}
        actionMenu={
          <Button variant="secondary" onClick={() => go("recipes")}>
            {t("cookbooks.backToRecipes")}
          </Button>
        }
      />
      <Body>
        {error ? (
          <Notice tone="error" toast>
            {error}
          </Notice>
        ) : null}
        {books && books.length === 0 ? <p>{t("cookbooks.none")}</p> : null}
        {(books ?? []).map((b, i) => (
          <div key={b.id}>
            {renaming?.id === b.id ? (
              <form
                noValidate
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    await api(`/kitchen/cookbooks/${b.id}`, { method: "PUT", body: { name: renaming.name } });
                    setRenaming(null);
                  });
                }}
              >
                <TextField label={t("cookbooks.name")} value={renaming.name} onChange={(name) => setRenaming({ id: b.id, name })} />
                <Actions>
                  <Button type="submit" variant="secondary">
                    {t("cookbooks.saveName")}
                  </Button>
                  <Button variant="secondary" onClick={() => setRenaming(null)}>
                    {t("cookbooks.cancel")}
                  </Button>
                </Actions>
              </form>
            ) : (
              <>
                <Line label={b.name} value={t("cookbooks.recipes", { count: b.recipeIds.length })} />
                {mayEdit ? (
                  <Actions>
                    <Button
                      variant="secondary"
                      disabled={i === 0}
                      onClick={() => move(i, -1)}
                      label={t("cookbooks.moveUpNamed", { name: b.name })}
                    >
                      {t("cookbooks.moveUp")}
                    </Button>
                    <Button
                      variant="secondary"
                      disabled={i === books!.length - 1}
                      onClick={() => move(i, 1)}
                      label={t("cookbooks.moveDownNamed", { name: b.name })}
                    >
                      {t("cookbooks.moveDown")}
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => setRenaming({ id: b.id, name: b.name })}
                      label={t("cookbooks.renameNamed", { name: b.name })}
                    >
                      {t("cookbooks.rename")}
                    </Button>
                    <DeleteButton
                      label={t("cookbooks.deleteNamed", { name: b.name })}
                      confirm={t("cookbooks.deleteConfirm", { name: b.name })}
                      onDelete={async () => {
                        const done = await api<{ batchId: string }>(`/kitchen/cookbooks/${b.id}`, { method: "DELETE" });
                        offerUndo(t("cookbooks.deleted", { name: b.name }), done.batchId, "#recipes/cookbooks");
                        await load();
                      }}
                    />
                  </Actions>
                ) : null}
              </>
            )}
          </div>
        ))}
        {mayEdit ? <NewCookbook onMade={() => void load()} /> : null}
      </Body>
    </>
  );
}
