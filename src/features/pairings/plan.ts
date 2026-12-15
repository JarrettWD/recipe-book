import { supabase } from "../../lib/supabase";
import type { Dish, PlanRecipe } from "../plan/api";

/* "Add sides?" on the meal plan: what's linked to a planned recipe, ready to add to the same day. */

type Linked = PlanRecipe & { dungeon_at: string | null };
export type PlanPair = { id: string; recipe_id: string; paired_recipe_id: string | null; label: string | null; a: Linked | null; b: Linked | null };
export type SideChip = { key: string; title: string; dish: Dish };
type Row = { recipe_id: string | null; title: string };

/** null when they couldn't be read: the plan works without them. */
export async function pairsForPlan(cols: string): Promise<PlanPair[] | null> {
  const { data, error } = await supabase
    .from("recipe_pairings")
    .select(`id, recipe_id, paired_recipe_id, label, a:recipes!recipe_pairings_recipe_id_fkey(${cols}, dungeon_at), b:recipes!recipe_pairings_paired_recipe_id_fkey(${cols}, dungeon_at)`)
    .eq("status", "kept");
  if (error) {
    console.warn("Pairings unavailable:", error.message);
    return null;
  }
  return (data ?? []) as unknown as PlanPair[];
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The chips for the dish at `at` in a day's dinner: linked, not on that day yet, not in the Dungeon. */
export function sidesFor(row: Row, at: number, day: Row[], pairs: PlanPair[]): SideChip[] {
  const id = row.recipe_id;
  if (!id) return [];
  const mine = pairs.filter((p) => p.recipe_id === id || p.paired_recipe_id === id);
  const partner = (p: PlanPair) => (p.recipe_id === id ? p.paired_recipe_id : p.recipe_id);
  // Already the side of a dish above it (garlic bread under Beef Stew): don't offer garlic bread's other mains.
  if (day.slice(0, at).some((d) => d.recipe_id && mine.some((p) => partner(p) === d.recipe_id))) return [];
  const out = new Map<string, SideChip>();
  for (const p of mine) {
    const other = p.recipe_id === id ? p.b : p.a;
    if (other) {
      if (!other.dungeon_at && !day.some((d) => d.recipe_id === other.id)) out.set(other.id, { key: p.id, title: other.title, dish: { recipe: other } });
    } else if (!p.paired_recipe_id && p.label && !day.some((d) => same(d.title, p.label!))) {
      out.set(p.label.toLowerCase(), { key: p.id, title: p.label, dish: { title: p.label } });
    }
  }
  return [...out.values()].sort((a, b) => a.title.localeCompare(b.title));
}
