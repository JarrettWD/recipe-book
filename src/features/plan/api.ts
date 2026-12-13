import { useEffect, useRef } from "react";
import { supabase } from "../../lib/supabase";
import type { Ingredient, Profile } from "../../lib/types";

export type PlanRecipe = { id: string; title: string; servings: number | null; ingredients: Ingredient[] };
/** Puts a meal on a day (replacing what was there). */
export async function planMeal(me: Profile, day: string, meal: { recipe: PlanRecipe } | { title: string }) {
  const row =
    "recipe" in meal
      ? { recipe_id: meal.recipe.id, title: meal.recipe.title.slice(0, 80), servings: meal.recipe.servings }
      : { recipe_id: null, title: meal.title.trim().slice(0, 80), servings: null };
  return supabase.from("meal_plan").upsert({ household_id: me.household_id, day, slot: "dinner", ...row }, { onConflict: "household_id,day,slot" });
}

/** Loads (and re-loads) something, and again whenever one of `tables` changes on anyone's phone. */
export function useLive(tables: string[], key: string, load: () => Promise<void>) {
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    void loadRef.current();
    let t: number | undefined;
    const again = () => {
      window.clearTimeout(t);
      t = window.setTimeout(() => void loadRef.current(), 250);
    };
    let ch = supabase.channel(`live-${key}-${Math.random().toString(36).slice(2)}`);
    for (const table of tables) ch = ch.on("postgres_changes", { event: "*", schema: "public", table }, again);
    ch.subscribe();
    // Back from the background (phone locked, other app): catch up.
    const onShow = () => document.visibilityState === "visible" && again();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("visibilitychange", onShow);
      void supabase.removeChannel(ch);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

