/*
 * Busy weeknight tags: ⚡ Quick, 🍲 Slow cooker, ❄️ Make-ahead. A recipe can have any of them.
 * Shared by the app and the Edge Functions (extract-recipe, weeknight-tags), so keep it plain TypeScript.
 */

export type WeeknightTag = "quick" | "slow_cooker" | "make_ahead";

export const WEEKNIGHT_TAGS: readonly { key: WeeknightTag; emoji: string; label: string; hint: string }[] = [
  { key: "quick", emoji: "⚡", label: "Quick", hint: "30 minutes or less, start to finish" },
  { key: "slow_cooker", emoji: "🍲", label: "Slow cooker", hint: "Cooks on its own in a slow cooker (or Instant Pot on slow)" },
  { key: "make_ahead", emoji: "❄️", label: "Make-ahead", hint: "Can be made the day before or frozen, then reheated" },
];

/** "Quick" means the whole recipe takes this many minutes or less. */
export const QUICK_MAX_MINUTES = 30;

type Times = { prep_min?: number | null; cook_min?: number | null; total_min?: number | null };

/** Minutes from start to table: the total if given, else prep + cook. null when unknown. */
export function minutesNeeded(r: Times): number | null {
  if (r.total_min && r.total_min > 0) return r.total_min;
  const sum = (r.prep_min ?? 0) + (r.cook_min ?? 0);
  return sum > 0 ? sum : null;
}

/**
 * Only real tags, once each, in the usual order. When the recipe's time is known, Quick follows it
 * (30 minutes or less); when it isn't, Quick is kept only if someone (or Claude) chose it.
 */
export function cleanWeeknightTags(tags: unknown, times?: Times): WeeknightTag[] {
  const given = new Set(Array.isArray(tags) ? tags.filter((t): t is string => typeof t === "string") : []);
  if (times) {
    const min = minutesNeeded(times);
    if (min !== null) {
      if (min <= QUICK_MAX_MINUTES) given.add("quick");
      else given.delete("quick");
    }
  }
  return WEEKNIGHT_TAGS.map((t) => t.key).filter((k) => given.has(k));
}

/** The rule for Claude, in every prompt that reads a recipe. */
export const WEEKNIGHT_RULE = `- weeknight_tags: any of "quick", "slow_cooker", "make_ahead" that honestly fit (often none):
  - "quick": ready in ${QUICK_MAX_MINUTES} minutes or less from start to table (all prep, cooking and waiting).
  - "slow_cooker": cooked in a slow cooker / crock-pot (or the recipe gives slow-cooker directions as its main method), so it cooks unattended for hours.
  - "make_ahead": can be fully made a day ahead or frozen and reheated with little loss (stews, soups, casseroles, lasagne, marinated dishes the recipe says to prep the night before). Not for dishes best eaten fresh (stir-fries, fried or crispy food, salads with dressing).`;
