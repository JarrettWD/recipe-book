import type { FamilyMember, Ingredient } from "../../lib/types";
import { ALLERGENS, COMBINED, type Rule } from "./allergens.ts";

/*
 * Matching taste profiles against a recipe. Each profile item ("Mushrooms", "Dairy", or anything typed)
 * becomes a list of words to look for in the recipe's title and ingredient names, with exceptions
 * ("Olives" ignores olive oil, "Dairy" ignores coconut milk and peanut butter). It is a helpful
 * heads-up, not a guarantee: packaged ingredients can hide things, so allergies still mean checking labels.
 *
 * Allergies are stricter: whatever was typed ("Tree nuts", "Prawns", "milk & eggs") is matched to the
 * allergen groups in allergens.ts. Anything those don't cover is still searched for word by word, AND
 * reported by `cantCheck`, so the screen can say "We can't auto-check [X]" instead of staying quiet.
 */

export interface TasteProfile {
  member_id: string;
  loves: string[];
  dislikes: string[];
  wont_eat: string[];
  allergies: string[];
  note: string | null;
}

/** Has anything been filled in? */
export const hasTastes = (p: TasteProfile | null | undefined) =>
  !!p && (p.loves.length + p.dislikes.length + p.wont_eat.length + p.allergies.length > 0 || !!p.note?.trim());

export type TasteList = "loves" | "dislikes" | "wont_eat" | "allergies";

/** Quick-tap chips, in the order shown. */
export const COMMON_ITEMS = [
  "Mushrooms", "Spicy", "Onions", "Garlic", "Seafood", "Fish", "Shellfish", "Cheese", "Dairy", "Eggs",
  "Nuts", "Peanuts", "Gluten", "Sesame", "Soy", "Pork", "Beef", "Chicken", "Tomatoes", "Peppers",
  "Olives", "Cilantro", "Beans", "Coconut", "Avocado", "Pickles", "Raisins", "Chocolate", "Pasta", "Rice",
] as const;

const FISH = ["fish", "salmon", "tuna", "cod", "haddock", "halibut", "tilapia", "trout", "sardine", "anchovy", "anchovies", "mackerel", "pollock", "sole", "snapper", "bass", "fish sauce"];
const SHELLFISH = ["shrimp", "prawn", "crab", "lobster", "scallop", "clam", "mussel", "oyster", "squid", "calamari", "octopus", "crawfish", "crayfish"];
const CHEESE = ["cheese", "parmesan", "parmigiano", "cheddar", "mozzarella", "feta", "ricotta", "gouda", "brie", "gruyere", "gruyère", "mascarpone", "pecorino", "halloumi", "provolone", "monterey jack", "swiss", "colby", "camembert", "goat cheese", "queso", "paneer"];

const RULES: Record<string, Rule> = {
  mushrooms: { terms: ["mushroom", "shiitake", "portobello", "portabella", "cremini", "crimini", "porcini", "chanterelle", "oyster mushroom", "enoki", "morel"] },
  spicy: {
    terms: ["spicy", "chili", "chilli", "chile", "chilies", "jalapeño", "jalapeno", "cayenne", "sriracha", "hot sauce", "red pepper flakes", "chili flakes", "chipotle", "habanero", "serrano", "scotch bonnet", "curry paste", "gochujang", "harissa", "sambal", "hot paprika", "tabasco", "buffalo sauce", "thai chili"],
    not: ["chili powder", "sweet chili"],
  },
  onions: { terms: ["onion", "shallot", "scallion", "green onion", "spring onion", "leek", "onion powder", "chives"] },
  garlic: { terms: ["garlic"] },
  seafood: { terms: [...FISH, ...SHELLFISH, "seafood"], allergyOnly: ["worcestershire"] },
  fish: { terms: FISH, allergyOnly: ["worcestershire", "caesar dressing"] },
  shellfish: { terms: [...SHELLFISH, "shellfish"] },
  cheese: { terms: CHEESE, not: ["cheesecloth", "swiss chard"] },
  dairy: {
    terms: ["milk", "butter", "cream", "yogurt", "yoghurt", "ghee", "buttermilk", "sour cream", "crème fraîche", "creme fraiche", "half-and-half", "half and half", "whey", "dairy", ...CHEESE],
    not: ["coconut milk", "almond milk", "oat milk", "soy milk", "rice milk", "coconut cream", "peanut butter", "almond butter", "nut butter", "cream of tartar", "butternut", "cocoa butter", "apple butter", "cheesecloth", "swiss chard"],
  },
  eggs: { terms: ["egg", "yolk", "egg white", "egg wash"], allergyOnly: ["mayonnaise", "mayo", "meringue", "aioli"], not: ["eggplant"] },
  nuts: {
    terms: ["nut", "almond", "walnut", "pecan", "cashew", "pistachio", "hazelnut", "macadamia", "pine nut", "brazil nut", "praline", "marzipan", "nutella"],
    not: ["nutmeg", "coconut", "butternut", "doughnut", "donut", "chestnut", "water chestnut"],
  },
  peanuts: { terms: ["peanut", "peanut butter", "satay"] },
  gluten: {
    terms: ["flour", "bread", "breadcrumb", "breadcrumbs", "panko", "pasta", "spaghetti", "noodle", "macaroni", "penne", "lasagna", "lasagne", "fettuccine", "linguine", "couscous", "barley", "bulgur", "semolina", "wheat", "rye", "tortilla", "pita", "naan", "cracker", "biscuit", "croutons", "crouton", "pie crust", "puff pastry", "pastry", "dumpling", "gnocchi", "orzo", "farro", "seitan", "beer", "soy sauce", "teriyaki", "hoisin", "bun", "roll", "baguette", "cake", "cookie", "brownie", "muffin", "pancake", "waffle", "graham"],
    not: ["rice flour", "almond flour", "coconut flour", "corn flour", "cornflour", "tapioca flour", "chickpea flour", "corn tortilla", "rice noodle", "gluten-free", "gluten free", "tamari", "rice paper", "egg roll"],
  },
  sesame: { terms: ["sesame", "tahini", "hummus", "za'atar", "zaatar", "furikake"] },
  soy: { terms: ["soy", "soya", "tofu", "edamame", "miso", "tamari", "tempeh", "teriyaki", "hoisin"] },
  pork: { terms: ["pork", "bacon", "ham", "prosciutto", "pancetta", "sausage", "chorizo", "lard", "salami", "pepperoni", "guanciale"], not: ["turkey bacon", "chicken sausage", "turkey sausage"] },
  beef: { terms: ["beef", "steak", "chuck", "brisket", "sirloin", "ribeye", "veal", "oxtail", "short rib", "ground chuck", "corned beef", "roast beef"] },
  chicken: { terms: ["chicken"] },
  tomatoes: { terms: ["tomato", "passata", "ketchup", "marinara", "salsa", "pizza sauce"], not: ["tomatillo"] },
  peppers: {
    terms: ["bell pepper", "red pepper", "green pepper", "yellow pepper", "orange pepper", "capsicum", "sweet pepper", "roasted pepper", "pimento", "pimiento"],
    not: ["red pepper flakes", "crushed red pepper"],
  },
  olives: { terms: ["olive", "kalamata", "tapenade"], not: ["olive oil"] },
  cilantro: { terms: ["cilantro", "fresh coriander", "coriander leaves"] },
  beans: { terms: ["bean", "chickpea", "garbanzo", "kidney bean", "black bean", "pinto", "cannellini", "lentil", "refried beans"], not: ["vanilla bean", "coffee bean", "jelly bean", "bean sprout"] },
  coconut: { terms: ["coconut"] },
  avocado: { terms: ["avocado", "guacamole"] },
  pickles: { terms: ["pickle", "gherkin", "relish", "cornichon"] },
  raisins: { terms: ["raisin", "sultana", "currant"] },
  chocolate: { terms: ["chocolate", "cocoa", "cacao", "nutella"] },
  pasta: { terms: ["pasta", "spaghetti", "macaroni", "penne", "lasagna", "lasagne", "fettuccine", "linguine", "rigatoni", "fusilli", "orzo", "noodle", "tortellini", "ravioli", "gnocchi"] },
  rice: { terms: ["rice", "risotto", "arborio", "basmati", "jasmine rice"], not: ["rice vinegar", "rice paper", "rice wine", "rice flour", "rice noodle", "rice krispies"] },
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "Tomatoes" -> "tomato", "berries" -> "berry", "mushrooms" -> "mushroom". */
function singular(word: string): string {
  const w = word.trim().toLowerCase();
  if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + "y";
  if (/(ch|sh|x|ss|o)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w) && !/ss$/.test(w) && w.length > 3) return w.slice(0, -1);
  return w;
}

// Word edges that also understand accented letters (jalapeño, crème fraîche), which \b does not.
const L = "a-z\\u00C0-\\u024F";
const START = `(?<![${L}])`;
const END = `(?![${L}])`;

/** A whole-word, plural-friendly pattern: "tomato" finds tomato, tomatoes; "berry" finds berries.
 *  A space also matches a hyphen ("sun dried", "sun-dried"). */
function wordPattern(term: string): string {
  const t = singular(term);
  const body = (x: string) => esc(x).replace(/[\s-]+/g, "[\\s-]+");
  if (t.endsWith("y")) return `${START}${body(t.slice(0, -1))}(?:y|ies)${END}`;
  return `${START}${body(t)}(?:e?s)?${END}`;
}

/** "gluten-free flour": up to 3 words after "-free" go too, but not past an "or" ("gluten-free or plain flour"). */
const freePattern = (word: string) =>
  `${START}${word === "vegan" ? "vegan" : `${esc(word)}[\\s-]+free`}(?:[\\s-]+(?!(?:or|and|plus|with)${END})[${L}'’]+){0,3}`;

type Patterns = { not: RegExp | null; terms: RegExp; all: RegExp };
const patterns = new WeakMap<Rule, Patterns>();
/** Each rule's word lists as ready-made patterns (made once: some lists are long). */
function patternsFor(rule: Rule): Patterns {
  let p = patterns.get(rule);
  if (!p) {
    const anyOf = (xs: string[], flags: string) => new RegExp(xs.join("|"), flags);
    // Longest first, so "rice paper wrapper" is taken out whole.
    const nots = [...(rule.free ?? []).map(freePattern), ...[...(rule.not ?? [])].sort((a, b) => b.length - a.length).map(wordPattern)];
    p = {
      not: nots.length ? anyOf(nots, "gi") : null,
      terms: anyOf(rule.terms.map(wordPattern), "i"),
      all: anyOf([...rule.terms, ...(rule.allergyOnly ?? [])].map(wordPattern), "i"),
    };
    patterns.set(rule, p);
  }
  return p;
}

/** The first line of the text (title or an ingredient) where the item turns up, ignoring the exceptions. */
function foundIn(text: string, rule: Rule, allergy: boolean): string | null {
  const p = patternsFor(rule);
  for (const line of text.split("\n")) {
    const t = p.not ? line.replace(p.not, " ; ") : line;
    if ((allergy ? p.all : p.terms).test(t)) return line.trim();
  }
  return null;
}
const found = (text: string, rule: Rule) => foundIn(text, rule, false) != null;

const literals = new Map<string, Rule>();
/** Just the word itself, for anything without a list. */
function literalRule(key: string): Rule {
  let r = literals.get(key);
  if (!r) literals.set(key, (r = { terms: [key] }));
  return r;
}
const chipRule = (key: string): Rule | undefined => RULES[key] ?? RULES[singular(key) + "s"] ?? RULES[singular(key)];

/** For loves, doesn't like and won't eat. (Allergies: allergyFor.) */
function ruleFor(item: string): Rule {
  const key = item.trim().toLowerCase();
  return chipRule(key) ?? literalRule(key);
}

// Allergies -------------------------------------------------------------------

interface Allergy {
  rules: Rule[];
  /** The group it was matched to, when it's one food in a group ("almonds" -> "tree nuts") */
  group: string | null;
  /** The parts we have no list for: only searched for word by word */
  unknown: string[];
}

/** Chips that the allergen groups cover better. The rest (Onions, Garlic, Tomatoes...) use their own list. */
const COVERED = new Set(["seafood", "fish", "shellfish", "cheese", "dairy", "eggs", "nuts", "peanuts", "gluten", "sesame", "soy", "pasta"]);
const OTHER_CHIPS = Object.entries(RULES).filter(([k]) => !COVERED.has(k)).map(([, r]) => r);
const POINTERS = ALLERGENS.map((a) => ({ a, rule: { terms: a.pointers ?? a.terms, not: a.not } as Rule }));

/** Words around the allergy itself: "Nut allergy (severe)" is about "nut". */
const FILLER =
  /(?<![a-z])(?:allerg(?:y|ies|ic)(?:\s+to)?|intoleran(?:ce|t)(?:\s+to)?|sensitiv(?:e|ity)(?:\s+to)?|anaphyla(?:xis|ctic)|epi-?pen|severe(?:ly)?|serious|mild(?:ly)?|bad|very|all|any|no|other|products?|foods?)(?![a-z])/g;
const tidyPart = (s: string) =>
  s.replace(FILLER, " ").replace(/[^\p{L}\p{N}'\s-]/gu, " ").replace(/\s+/g, " ").replace(/^[\s-]+|[\s-]+$/g, "");

/** One thing ("prawns"), matched to its group(s). Null when we have no list for it. */
function resolveOne(key: string): { rules: Rule[]; group: string | null } | null {
  const s = singular(key.replace(/-/g, " "));
  if (Object.hasOwn(COMBINED, s)) return { rules: COMBINED[s], group: null };
  const named = ALLERGENS.find((a) => a.names.includes(s));
  if (named) return { rules: [named], group: null };
  const chip = chipRule(key);
  if (chip && OTHER_CHIPS.includes(chip)) return { rules: [chip], group: null };
  // A food from a group's list, or something made with one ("king prawns", "cashew butter").
  const groups = POINTERS.filter((p) => found(key, p.rule)).map((p) => p.a);
  const chips = OTHER_CHIPS.filter((r) => found(key, r));
  if (!groups.length && !chips.length) return null;
  return { rules: [...groups, ...chips], group: groups.map((g) => g.label).join(", ") || null };
}

const allergies = new Map<string, Allergy>();
/** What to look for, for an allergy as someone typed it: "Tree nuts", "milk & eggs", "Nut allergy (severe)". */
function allergyFor(item: string): Allergy {
  const raw = item.trim().toLowerCase().replace(/’/g, "'");
  const saved = allergies.get(raw);
  if (saved) return saved;
  const whole = tidyPart(raw);
  // "half and half" is one food, so it mustn't be split at the "and".
  const isOne = ALLERGENS.some((a) => a.terms.includes(whole));
  const parts = isOne ? [whole] : raw.split(/[,;/&+()\n]|\s(?:and|or|plus)\s/).map(tidyPart).filter(Boolean);
  const out: Allergy = { rules: [], group: null, unknown: [] };
  const groups = new Set<string>();
  for (const part of parts) {
    const r = resolveOne(part);
    if (r) {
      out.rules.push(...r.rules);
      if (r.group) groups.add(r.group);
    } else {
      out.rules.push(literalRule(part));
      out.unknown.push(part);
    }
  }
  // One thing, or nothing to go on ("???"): report it the way it was typed.
  if (parts.length < 2 && (out.unknown.length || !parts.length)) out.unknown = [item.trim()];
  out.group = [...groups].join(", ") || null;
  allergies.set(raw, out);
  return out;
}

/** Where an allergy turns up in the recipe, or null: an ingredient if possible, else the title (the first line). */
function allergyFoundIn(text: string, item: string): string | null {
  const { rules } = allergyFor(item);
  const search = (part: string) => {
    for (const rule of rules) {
      const line = foundIn(part, rule, true);
      if (line) return line;
    }
    return null;
  };
  const end = text.indexOf("\n");
  return (end >= 0 ? search(text.slice(end + 1)) : null) ?? search(text);
}

/** The allergies we have no list for. The recipe is still searched for the word itself, but nobody
 *  should rely on that, so every recipe says "We can't auto-check [X]". */
export const cantCheck = (profile: Pick<TasteProfile, "allergies"> | undefined): string[] =>
  (profile?.allergies ?? []).flatMap((item) => allergyFor(item).unknown);

export interface RecipeForTaste {
  title: string;
  ingredients: Pick<Ingredient, "item">[];
}

/** What the matcher reads: the title and every ingredient name, one per line. */
export const tasteText = (r: RecipeForTaste) => [r.title, ...r.ingredients.map((i) => i.item ?? "")].join("\n");

export type Face = "happy" | "neutral" | "headsUp";

export interface Verdict {
  member: FamilyMember;
  face: Face;
  /** Profile items this recipe matched, by list */
  hits: Record<TasteList, string[]>;
  hasProfile: boolean;
  /** Allergies only: the ingredient each one was found in ("fish" -> "Worcestershire sauce") */
  allergyIn: Record<string, string>;
}

const LISTS: TasteList[] = ["loves", "dislikes", "wont_eat", "allergies"];

export function verdictFor(member: FamilyMember, profile: TasteProfile | undefined, text: string): Verdict {
  const hits: Record<TasteList, string[]> = { loves: [], dislikes: [], wont_eat: [], allergies: [] };
  const allergyIn: Record<string, string> = {};
  for (const item of profile?.allergies ?? []) {
    const line = allergyFoundIn(text, item);
    if (line) allergyIn[item] = line;
  }
  if (profile) {
    for (const list of LISTS) {
      hits[list] = (profile[list] ?? []).filter((item) => (list === "allergies" ? Object.hasOwn(allergyIn, item) : found(text, ruleFor(item))));
    }
  }
  const bad = hits.allergies.length + hits.wont_eat.length + hits.dislikes.length > 0;
  return { member, hits, allergyIn, hasProfile: !!profile, face: bad ? "headsUp" : hits.loves.length ? "happy" : "neutral" };
}

/** "mushrooms (won't eat), onions (dislikes)" — or what they'll love. */
export function reasonText(v: Verdict): string {
  if (!v.hasProfile) return `${v.member.display_name}: no taste profile yet`;
  const lower = (xs: string[]) => xs.map((x) => x.toLowerCase());
  const parts = [
    ...v.hits.allergies.map((x) => `${x.toLowerCase()} (ALLERGY${allergyNote(x, v.allergyIn[x])})`),
    ...lower(v.hits.wont_eat).map((x) => `${x} (won't eat)`),
    ...lower(v.hits.dislikes).map((x) => `${x} (doesn't like)`),
  ];
  if (parts.length) return `${v.member.display_name}: ${parts.join(", ")}`;
  if (v.hits.loves.length) return `${v.member.display_name} loves ${lower(v.hits.loves).join(", ")}`;
  return `${v.member.display_name}: nothing they love or avoid`;
}

/** ": in Worcestershire sauce" when the allergy hides in an ingredient with a different name, with the
 *  group when that is why ("almonds" -> " (tree nuts): in walnuts"). */
export function allergyNote(item: string, line: string | undefined): string {
  if (!line) return "";
  if (new RegExp(wordPattern(item), "i").test(line)) return "";
  const { group } = allergyFor(item);
  return `${group ? ` (${group})` : ""}: in ${line}`;
}

/** Would anyone refuse this (won't eat or allergic)? For the wheel's "skip" option. */
export function someoneWontEat(text: string, profiles: TasteProfile[]): boolean {
  return profiles.some(
    (p) =>
      p.wont_eat.some((item) => found(text, ruleFor(item))) ||
      p.allergies.some((item) => allergyFoundIn(text, item) != null),
  );
}
