import { supabase } from "../../lib/supabase";
import { amount } from "../../lib/units";
import type { Ingredient } from "../../lib/types";

/*
 * Turns a week's planned recipes into a shopping list:
 * - each recipe's amounts are scaled by the servings planned (6 planned for a recipe that serves 4 = × 1.5);
 * - the same ingredient is added up when the units match (2 onions + 1 onion = 3);
 * - different units are never converted: they're listed together ("2 cups + 100 g");
 * - each item gets a store section and the recipes it's for.
 */

export const SECTIONS = ["produce", "meat", "dairy", "pantry", "frozen", "other"] as const;
export type Section = (typeof SECTIONS)[number];
export const SECTION_NAMES: Record<Section, string> = {
  produce: "Produce",
  meat: "Meat & fish",
  dairy: "Dairy & eggs",
  pantry: "Pantry",
  frozen: "Frozen",
  other: "Other",
};

export interface ShoppingItem {
  id: string;
  week_start: string;
  name: string;
  amount: string | null;
  section: Section;
  for_recipes: string[];
  source: "plan" | "own";
  checked: boolean;
  have: boolean;
  added_by: string | null;
}

export interface PlannedForList {
  servings: number | null;
  recipe: { title: string; servings: number | null; ingredients: Ingredient[] } | null;
}

export interface ListLine {
  name: string;
  amount: string | null;
  section: Section;
  for_recipes: string[];
}

// --- Names ------------------------------------------------------------------------------------------

/** Words that don't change what you buy ("2 large onions" and "1 onion" are the same thing). */
const SIZE = /\b(?:extra[- ]large|large|medium|small|big|jumbo|fresh|freshly|ripe|whole|good[- ]quality|boneless|skinless)\b/gi;
/** Things nobody shops for. */
const SKIP = /^(?:(?:cold|warm|hot|boiling|ice|lukewarm|tap)\s+)?water$/i;

function singular(w: string): string {
  if (w.length < 4 || /(?:ss|us|is)$/.test(w)) return w;
  if (w.endsWith("leaves")) return w.slice(0, -6) + "leaf";
  if (w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (/(?:oes|ches|shes|xes)$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s")) return w.slice(0, -1);
  return w;
}

/** The ingredient as it's shown on the list: no notes in brackets, no "large"/"fresh". */
export function cleanName(item: string): string {
  const s = item
    .replace(/\([^)]*\)/g, "")
    .replace(SIZE, "")
    .replace(/^[\s,]+|\s+(?=,)/g, "") // "skinless, boneless chicken" -> "chicken"
    .replace(/^(?:and|or)\s+/i, "")
    .split(",")[0]
    .replace(/\s+/g, " ")
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** What makes two ingredients "the same": lower case, last word singular. */
export function nameKey(item: string): string {
  const words = cleanName(item).toLowerCase().replace(/-/g, " ").split(" ").filter(Boolean);
  if (words.length) words[words.length - 1] = singular(words[words.length - 1]);
  return words.join(" ");
}

// --- Store sections -----------------------------------------------------------------------------------

const words = (list: string) => new RegExp(`\\b(?:${list})\\b`, "i");
/** Checked first: these win over the meat/dairy/produce words inside them ("chicken broth", "garlic powder"). */
const PANTRY_FIRST = words(
  "broth|stock|bouillon|powder|dried|paste|sauce|ketchup|mustard|mayo|mayonnaise|oil|vinegar|canned|tinned|flour|sugar|salt|" +
    "black pepper|white pepper|peppercorns?|pepper flakes|chili flakes|chilli flakes|cayenne|cumin|paprika|cinnamon|nutmeg|turmeric|" +
    "curry|garam masala|chili powder|bay leaf|bay leaves|oregano|spices?|seasoning|extract|vanilla|baking soda|baking powder|yeast|" +
    "cornstarch|cornflour|cocoa|chocolate chips|honey|syrup|jam|peanut butter|almond butter|coconut milk|evaporated milk|condensed milk|" +
    "breadcrumbs|panko|crackers|cereal|oats|rice|pasta|spaghetti|noodles|macaroni|penne|lentils|chickpeas|quinoa|couscous|wine|beer|" +
    "worcestershire|soy|tahini|mirin|sesame seeds|seeds|ground (?!beef|pork|turkey|chicken|lamb|veal)\\w+|black beans|kidney beans|pinto beans|white beans|cannellini|baked beans|refried beans|nuts?|almonds|walnuts|pecans|peanuts|raisins|tortillas?|bread|buns?",
);
const FROZEN = words("frozen|ice cream|sorbet");
const MEAT = words(
  "beef|chuck|steak|brisket|mince|ground beef|ground pork|ground turkey|pork|bacon|ham|sausages?|chorizo|pepperoni|salami|prosciutto|" +
    "lamb|veal|chicken|turkey|duck|fish|salmon|cod|halibut|tilapia|tuna steaks?|trout|haddock|shrimps?|prawns?|scallops?|mussels|clams|crab|lobster",
);
const DAIRY = words(
  "milk|butter|cheese|cheddar|parmesan|mozzarella|feta|ricotta|cream cheese|cream|sour cream|yogh?urt|eggs?|buttermilk|half[- ]and[- ]half",
);
const PRODUCE = words(
  "onions?|shallots?|leeks?|scallions?|green onions?|garlic|ginger|carrots?|celery|potato(?:es)?|sweet potato(?:es)?|tomato(?:es)?|" +
    "lettuce|spinach|kale|cabbage|broccoli|cauliflower|zucchini|courgettes?|cucumbers?|eggplants?|aubergines?|mushrooms?|" +
    "bell peppers?|peppers?|jalape[nñ]os?|chil(?:l)?is?|corn|peas|green beans|beans sprouts|avocados?|lemons?|limes?|oranges?|" +
    "apples?|bananas?|berries|strawberries|blueberries|raspberries|grapes|pears?|peach(?:es)?|mango(?:es)?|pineapple|" +
    "parsley|cilantro|coriander|basil|mint|dill|thyme|rosemary|sage|chives|herbs|squash|pumpkin|beets?|radish(?:es)?|turnips?|parsnips?|asparagus",
);

export function sectionFor(name: string, unit?: string | null): Section {
  if (FROZEN.test(name)) return "frozen";
  if (unit && /^cans?$/i.test(unit)) return "pantry";
  if (PANTRY_FIRST.test(name)) return "pantry";
  if (MEAT.test(name)) return "meat";
  if (DAIRY.test(name)) return "dairy";
  if (PRODUCE.test(name)) return "produce";
  return "other";
}

// --- Amounts --------------------------------------------------------------------------------------------

/** Unit spellings that are the same unit ("cup"/"cups"). */
const unitKey = (u: string | null) => {
  const s = (u ?? "").trim().toLowerCase();
  return s === "cups" ? "cup" : s === "cloves" ? "clove" : s === "cans" ? "can" : s;
};
const PLURAL: Record<string, string> = { cup: "cups", clove: "cloves", can: "cans" };

const FRACTIONS: [number, string][] = [
  [0, ""], [1 / 8, "1/8"], [1 / 4, "1/4"], [1 / 3, "1/3"], [1 / 2, "1/2"], [2 / 3, "2/3"], [3 / 4, "3/4"], [1, ""],
];

/** 1.5 → "1 1/2"; grams and millilitres as whole numbers; kilos, litres, pounds, ounces as decimals. */
export function formatNumber(n: number, unit: string): string {
  if (/^(?:g|ml)$/i.test(unit)) return String(Math.round(n));
  if (/^(?:kg|l|lb|oz|fl oz)$/i.test(unit)) return String(Math.round(n * 100) / 100);
  let whole = Math.floor(n);
  const rest = n - whole;
  let best = FRACTIONS[0];
  for (const f of FRACTIONS) if (Math.abs(f[0] - rest) < Math.abs(best[0] - rest)) best = f;
  if (best[0] === 1) (whole += 1), (best = FRACTIONS[0]);
  if (whole === 0 && !best[1]) return "1/8"; // never round something needed down to nothing
  return [whole || "", best[1]].filter(Boolean).join(" ");
}

interface Pile {
  name: string;
  unitShown: string;
  total: number;
  /** Amounts that aren't numbers ("a few", "to taste") */
  words: string[];
}

/** Adds up the week. Free-text meals ("Takeout") have no recipe and add nothing. */
export function combine(meals: PlannedForList[]): ListLine[] {
  const byName = new Map<string, { name: string; recipes: Set<string>; section: Section; units: Map<string, Pile> }>();
  for (const meal of meals) {
    const r = meal.recipe;
    if (!r) continue;
    const factor = meal.servings && r.servings ? meal.servings / r.servings : 1;
    for (const ing of r.ingredients ?? []) {
      let item = (ing.item ?? "").trim();
      let unitText = ing.unit;
      // "4 garlic cloves" is "4 cloves" of garlic, so it adds up with "2 cloves garlic".
      const cloves = /^(.*\bgarlic)\s+cloves?$/i.exec(item);
      if (cloves && !unitText) [item, unitText] = [cloves[1], "clove"];
      if (!item || SKIP.test(cleanName(item))) continue;
      const key = nameKey(item);
      if (!key) continue;
      let entry = byName.get(key);
      if (!entry) {
        entry = { name: cleanName(item), recipes: new Set(), section: sectionFor(item, unitText), units: new Map() };
        byName.set(key, entry);
      }
      entry.recipes.add(r.title);
      const uk = unitKey(unitText);
      let pile = entry.units.get(uk);
      if (!pile) entry.units.set(uk, (pile = { name: key, unitShown: (unitText ?? "").trim(), total: 0, words: [] }));
      const n = amount(ing.qty);
      if (n != null) pile.total += n * factor;
      else if (ing.qty?.trim()) pile.words.push(ing.qty.trim());
    }
  }
  const lines: ListLine[] = [];
  for (const e of byName.values()) {
    const parts: string[] = [];
    for (const [uk, p] of e.units) {
      if (p.total > 0) {
        const unit = uk ? (p.total > 1 ? PLURAL[uk] ?? p.unitShown : uk === "cup" || uk === "clove" || uk === "can" ? uk : p.unitShown) : "";
        parts.push([formatNumber(p.total, uk), unit].filter(Boolean).join(" "));
      }
      for (const w of p.words) parts.push([w, p.unitShown].filter(Boolean).join(" "));
      if (p.total === 0 && !p.words.length && uk) parts.push(p.unitShown);
    }
    lines.push({ name: e.name.slice(0, 80), amount: parts.join(" + ").slice(0, 120) || null, section: e.section, for_recipes: [...e.recipes] });
  }
  return lines.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Makes (or remakes) the week's list from the plan. Typed-in items stay as they are; items from the
 * plan are replaced, keeping their tick and "already have" when the same thing is still on the list.
 */
export async function buildList(week: string, meals: PlannedForList[]): Promise<{ error: string | null; count: number }> {
  const lines = combine(meals);
  const old = await supabase.from("shopping_items").select("id, name, checked, have").eq("week_start", week).eq("source", "plan");
  if (old.error) return { error: old.error.message, count: 0 };
  const kept = new Map((old.data ?? []).map((o) => [nameKey(o.name), o]));
  if (old.data?.length) {
    const del = await supabase.from("shopping_items").delete().in("id", old.data.map((o) => o.id));
    if (del.error) return { error: del.error.message, count: 0 };
  }
  if (lines.length) {
    const ins = await supabase.from("shopping_items").insert(
      lines.map((l) => {
        const k = kept.get(nameKey(l.name));
        return { ...l, week_start: week, source: "plan", checked: k?.checked ?? false, have: k?.have ?? false };
      }),
    );
    if (ins.error) return { error: ins.error.message, count: 0 };
  }
  return { error: null, count: lines.length };
}
