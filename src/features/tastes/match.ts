import type { FamilyMember, Ingredient } from "../../lib/types";

/*
 * Matching taste profiles against a recipe. Each profile item ("Mushrooms", "Dairy", or anything typed)
 * becomes a list of words to look for in the recipe's title and ingredient names, with exceptions
 * ("Olives" ignores olive oil, "Dairy" ignores coconut milk and peanut butter). It is a helpful
 * heads-up, not a guarantee: packaged ingredients can hide things, so allergies still mean checking labels.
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

interface Rule {
  terms: string[];
  /** Phrases that contain a term but aren't it (e.g. "olive oil" for Olives) */
  not?: string[];
  /** Terms that only count for allergies (hidden ingredients, e.g. anchovy in Worcestershire) */
  allergyOnly?: string[];
}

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

/** A whole-word, plural-friendly pattern: "tomato" finds tomato, tomatoes; "berry" finds berries. */
function wordPattern(term: string): string {
  const t = singular(term);
  if (t.endsWith("y")) return `${START}${esc(t.slice(0, -1))}(?:y|ies)${END}`;
  return `${START}${esc(t)}(?:e?s)?${END}`;
}

/** The first line of the text (title or an ingredient) where the item turns up, ignoring the exceptions. */
function foundIn(text: string, rule: Rule, allergy: boolean): string | null {
  const terms = allergy ? [...rule.terms, ...(rule.allergyOnly ?? [])] : rule.terms;
  for (const line of text.split("\n")) {
    let t = line;
    for (const n of rule.not ?? []) t = t.replace(new RegExp(wordPattern(n), "gi"), " ");
    if (terms.some((term) => new RegExp(wordPattern(term), "i").test(t))) return line.trim();
  }
  return null;
}
const found = (text: string, rule: Rule, allergy: boolean) => foundIn(text, rule, allergy) != null;

function ruleFor(item: string): Rule {
  const key = item.trim().toLowerCase();
  return RULES[key] ?? RULES[singular(key) + "s"] ?? RULES[singular(key)] ?? { terms: [key] };
}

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
    const line = foundIn(text, ruleFor(item), true);
    if (line) allergyIn[item] = line;
  }
  if (profile) {
    for (const list of LISTS) {
      hits[list] = (profile[list] ?? []).filter((item) => found(text, ruleFor(item), list === "allergies"));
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

/** ": in Worcestershire sauce" when the allergy hides in an ingredient with a different name. */
export function allergyNote(item: string, line: string | undefined): string {
  if (!line) return "";
  return found(line, ruleFor(item), false) && new RegExp(wordPattern(item), "i").test(line) ? "" : `: in ${line}`;
}

/** Would anyone refuse this (won't eat or allergic)? For the wheel's "skip" option. */
export function someoneWontEat(text: string, profiles: TasteProfile[]): boolean {
  return profiles.some(
    (p) =>
      p.wont_eat.some((item) => found(text, ruleFor(item), false)) ||
      p.allergies.some((item) => found(text, ruleFor(item), true)),
  );
}
