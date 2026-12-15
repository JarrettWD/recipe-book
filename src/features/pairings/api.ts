import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";

/*
 * "Goes well with": one row in recipe_pairings links two recipes (shown on both pages), or a recipe and a
 * typed dish that isn't in the book (label). Everyone in the family reads; Owner and Editor write (RLS).
 */

export type PairRow = { id: string; recipe_id: string; paired_recipe_id: string | null; label: string | null };

export function loadPairs() {
  return supabase.from("recipe_pairings").select("id, recipe_id, paired_recipe_id, label").eq("status", "kept");
}

/** The other recipe in a pair, seen from `id`; null for a typed dish, undefined if `id` isn't in it. */
export function otherSide(row: PairRow, id: string): string | null | undefined {
  if (row.recipe_id === id) return row.paired_recipe_id;
  return row.paired_recipe_id === id ? row.recipe_id : undefined;
}

/** Links a recipe, or adds a typed dish. A pair that's already there (added on another phone) is fine too. */
export async function addPair(me: Profile, recipeId: string, to: { recipeId: string } | { label: string }, source: "family" | "suggested") {
  const label = "label" in to ? to.label.trim().slice(0, 80) : null;
  const paired = "recipeId" in to ? to.recipeId : null;
  const res = await supabase
    .from("recipe_pairings")
    .insert({ recipe_id: recipeId, paired_recipe_id: paired, label, source, added_by: me.id })
    .select("id, recipe_id, paired_recipe_id, label")
    .single();
  if (res.error?.code === "23505") return { row: null, error: null };
  return { row: res.data as PairRow | null, error: res.error?.message ?? null };
}

export async function removePair(id: string): Promise<string | null> {
  const { error } = await supabase.from("recipe_pairings").delete().eq("id", id);
  return error?.message ?? null;
}
