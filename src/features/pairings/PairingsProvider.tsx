import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { canEdit, useAuth } from "../../lib/auth";
import type { BookRecipe } from "../../lib/types";
import { addPair, loadPairs, otherSide, removePair, type PairRow } from "./api";

/** One card in "Goes well with": a recipe from the book, or a typed dish. */
export type Pairing = { id: string; title: string; recipe: BookRecipe | null };

interface PairingsState {
  /** Owner/Editor, and the pairings could be read */
  editor: boolean;
  /** Every recipe in the book (not the Dungeon), for the picker */
  recipes: BookRecipe[];
  pairingsOf(recipeId: string): Pairing[];
  /** Both return a message when it didn't work */
  add(recipeId: string, to: { recipeId: string } | { label: string }, source?: "family" | "suggested"): Promise<string | null>;
  remove(pairingId: string): Promise<string | null>;
}

const Ctx = createContext<PairingsState | null>(null);

/** Loads the book's pairings once; `ready` is false until then (tablet pages are measured with them). */
export function usePairRows() {
  const [rows, setRows] = useState<PairRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await loadPairs();
    if (error) console.warn("Pairings unavailable:", error.message);
    setFailed(!!error);
    setRows((data ?? []) as PairRow[]);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return { rows, failed, load, setRows };
}

export function PairingsProvider({ recipes, data, children }: {
  recipes: BookRecipe[];
  data: ReturnType<typeof usePairRows>;
  children: ReactNode;
}) {
  const { profile } = useAuth();
  const { rows, failed, load, setRows } = data;

  const value = useMemo<PairingsState>(() => {
    const byId = new Map(recipes.map((r) => [r.id, r]));
    const cards = new Map<string, Pairing[]>();
    const put = (at: string, p: Pairing) => {
      const list = cards.get(at) ?? [];
      if (!list.some((x) => (p.recipe ? x.recipe?.id === p.recipe.id : x.title === p.title))) cards.set(at, [...list, p]);
    };
    for (const row of rows ?? []) {
      // Both pages show the pair. A recipe in the Dungeon isn't in the book, so it's left out.
      for (const at of [row.recipe_id, row.paired_recipe_id]) {
        if (!at) continue;
        const other = otherSide(row, at);
        const recipe = other ? byId.get(other) : null;
        if (recipe) put(at, { id: row.id, title: recipe.title, recipe });
        else if (other === null && row.label) put(at, { id: row.id, title: row.label, recipe: null });
      }
    }
    // Recipes first, then typed dishes; each A to Z.
    for (const list of cards.values()) list.sort((a, b) => Number(!a.recipe) - Number(!b.recipe) || a.title.localeCompare(b.title));
    return {
      editor: canEdit(profile) && !failed,
      recipes,
      pairingsOf: (id) => cards.get(id) ?? [],
      add: async (recipeId, to, source = "family") => {
        if (!profile) return "Please sign in first.";
        const { row, error } = await addPair(profile, recipeId, to, source);
        if (error) return `Couldn't add it: ${error}`;
        if (row) setRows((cur) => [...(cur ?? []), row]);
        else await load();
        return null;
      },
      remove: async (id) => {
        const error = await removePair(id);
        if (error) return `Couldn't remove it: ${error}`;
        setRows((cur) => (cur ?? []).filter((r) => r.id !== id));
        return null;
      },
    };
  }, [recipes, rows, failed, profile, load, setRows]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePairings(): PairingsState {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("usePairings must be used inside PairingsProvider");
  return ctx;
}
