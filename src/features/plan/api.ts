import { useEffect, useRef } from "react";
import { supabase } from "../../lib/supabase";
import type { Ingredient, Profile } from "../../lib/types";

export type PlanRecipe = {
  id: string;
  title: string;
  servings: number | null;
  ingredients: Ingredient[];
  /** ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead, and the times for the slow-cooker start time */
  weeknight_tags?: string[];
  cook_min?: number | null;
  total_min?: number | null;
};
/** A dish for the plan. `country` makes it a country night ("🌍 Peru night"), from Spin the globe. */
export type Dish = ({ recipe: PlanRecipe } | { title: string }) & { country?: string | null };

// Changing a dish clears its country night unless the new one is one too.
const dishRow = (dish: Dish) =>
  "recipe" in dish
    ? { recipe_id: dish.recipe.id, title: dish.recipe.title.slice(0, 80), servings: dish.recipe.servings, country: dish.country ?? null }
    : { recipe_id: null, title: dish.title.trim().slice(0, 80), servings: null, country: dish.country ?? null };

/** Adds a dish to the end of a day's dinner (a day can have several: main, sides, dessert). */
export async function planMeal(me: Profile, day: string, dish: Dish) {
  const last = await supabase
    .from("meal_plan")
    .select("position")
    .eq("day", day)
    .eq("slot", "dinner")
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (last.error) return last;
  const position = (last.data?.position ?? -1) + 1;
  return supabase.from("meal_plan").insert({ household_id: me.household_id, day, slot: "dinner", position, ...dishRow(dish) });
}

/** Swaps one dish for another, keeping its place in the day. */
export function changeDish(id: string, dish: Dish) {
  return supabase.from("meal_plan").update(dishRow(dish)).eq("id", id);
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

