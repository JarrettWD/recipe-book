/*
 * ask-moose: the in-app cooking helper. Answers questions about one recipe, in a friendly, short way.
 *
 * POST { recipeId, messages: [{ role: "user" | "moose", text }] }
 *   -> { answer, remaining, limit }
 * POST { mode: "leftovers", recipeId? | leftover?: "half a roast chicken and rice" }
 *   -> { leftovers: { fridge, freezer, tip, ideas: [{ name, why, need[], steps[] }] }, remaining, limit }
 *   3 ways to turn leftovers into a different meal, with how long they keep. Counts as one question.
 * POST { mode: "sides", recipeId, not?: ["Garlic Bread"] }   (Owner and Editor)
 *   -> { sides: [{ name, why, recipe_id }], remaining, limit }
 *   3 sides that suit the dish and the family; recipe_id when it's a recipe already in the book. One question.
 *   -> 429 { error, limitReached: true, limit } when today's questions are used up.
 *
 * Only signed-in members of the recipe's household. The recipe and its family notes are read here (with the
 * admin key, checked against the caller's household), so the app only sends the recipe id and the chat so far.
 * A question counts as soon as Claude is asked, even if the answer fails (it costs money either way); it's only
 * given back when something goes wrong before that. Days follow the family's saved time zone (plan_settings).
 * Nothing is saved except a count of questions per person per day (moose_usage).
 */
import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
// The app's own taste matcher (hidden allergens too), so a suggestion is checked the same way as a recipe.
import { someoneWontEat, type TasteProfile } from "../../../src/features/tastes/match.ts";
import { householdDay } from "../_shared/limits.ts";
import { SAVED_ONLY_RULE, wrap } from "../_shared/untrusted.ts";

// Same model as the recipe reader (extract-recipe).
const MODEL = "claude-sonnet-5-5";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

class HttpError extends Error {
  constructor(public status: number, message: string, public extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const MAX_TURNS = 20; // the chat so far, both sides
const MAX_QUESTION = 600;
const MAX_TEXT = 4000;

interface Msg {
  role: "user" | "moose";
  text: string;
}

function checkMessages(raw: unknown): Msg[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, "Ask Chef Moose a question first.");
  const msgs = raw.slice(-MAX_TURNS).map((m) => {
    const role = (m as Msg)?.role;
    const text = typeof (m as Msg)?.text === "string" ? (m as Msg).text.trim() : "";
    if ((role !== "user" && role !== "moose") || !text) throw new HttpError(400, "That chat didn't look right.");
    return { role, text: text.slice(0, MAX_TEXT) } as Msg;
  });
  // The API wants the chat to start with a question and alternate.
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== "user") throw new HttpError(400, "Ask Chef Moose a question first.");
  if (last.text.length > MAX_QUESTION) throw new HttpError(400, `That's a long question! Keep it under ${MAX_QUESTION} letters.`);
  return msgs;
}

type Recipe = {
  title: string;
  description: string | null;
  servings: number | null;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: { qty: string | null; unit: string | null; item: string; prep: string | null; group?: string | null }[];
  steps: { n: number; text: string; timer_sec: number | null }[];
  notes: string | null;
  tags: string[];
  family_notes: { body: string }[];
};

function recipeText(r: Recipe): string {
  const lines: string[] = [`Title: ${r.title}`];
  if (r.description) lines.push(`Description: ${r.description}`);
  const times = [
    r.servings && `serves ${r.servings}`,
    r.prep_min && `prep ${r.prep_min} min`,
    r.cook_min && `cook ${r.cook_min} min`,
    r.total_min && `total ${r.total_min} min`,
  ].filter(Boolean);
  if (times.length) lines.push(times.join(", "));
  if (r.tags?.length) lines.push(`Tags: ${r.tags.join(", ")}`);
  lines.push("", "Ingredients:");
  let group: string | null | undefined = undefined;
  for (const i of r.ingredients ?? []) {
    if (i.group && i.group !== group) lines.push(`  [${i.group}]`);
    group = i.group;
    lines.push(`- ${[i.qty, i.unit, i.item].filter(Boolean).join(" ")}${i.prep ? `, ${i.prep}` : ""}`);
  }
  lines.push("", "Method:");
  for (const s of r.steps ?? []) lines.push(`${s.n}. ${s.text}${s.timer_sec ? ` (timer: ${Math.round(s.timer_sec / 60)} min)` : ""}`);
  if (r.notes) lines.push("", "Recipe notes:", r.notes);
  if (r.family_notes?.length) lines.push("", "Family notes:", ...r.family_notes.map((n) => `- ${n.body}`));
  return lines.join("\n");
}

type Taste = { name: string; loves: string[]; dislikes: string[]; wont_eat: string[]; allergies: string[]; note: string | null };

function tastesText(tastes: Taste[]): string {
  const filled = tastes.filter((t) => t.loves.length || t.dislikes.length || t.wont_eat.length || t.allergies.length || t.note);
  if (!filled.length) return "";
  const line = (label: string, xs: string[]) => (xs.length ? ` ${label}: ${xs.join(", ")}.` : "");
  return filled
    .map((t) => `- ${t.name}:${line("ALLERGIES", t.allergies)}${line("Won't eat", t.wont_eat)}${line("Doesn't like", t.dislikes)}${line("Loves", t.loves)}${t.note ? ` Note: ${t.note}` : ""}`)
    .join("\n");
}

const FOOD_SAFETY = `Food safety (always, even if not asked when it matters):
- Never suggest unsafe shortcuts: no partly cooking meat to finish later, no leaving food out more than 2 hours, no thawing on the counter, no frozen meat in a slow cooker, no undercooked poultry or ground meat, no rinsing raw chicken. Dried red kidney beans must be boiled hard for 10 minutes before slow cooking.
- Safe internal temperatures (Health Canada), checked with a food thermometer in the thickest part:
  - Whole poultry (chicken, turkey): 82 °C. Poultry pieces and ground poultry: 74 °C.
  - Ground beef, pork, veal or lamb (burgers, meatloaf, meatballs): 71 °C.
  - Pork chops, roasts and other cuts: 71 °C.
  - Beef, veal and lamb steaks and roasts: 63 °C medium-rare, 71 °C medium, 77 °C well done.
  - Fish: 70 °C. Shellfish (shrimp, lobster, crab, scallops): 74 °C; clams, mussels and oysters until the shells open (throw away any that don't). Egg dishes (quiche, strata): 74 °C. Leftovers and casseroles reheated: 74 °C.
- Keep cold food at 4 °C or colder and hot food at 60 °C or hotter; cool leftovers and refrigerate within 2 hours.
- For allergies or medical diets, give general ideas and say to check labels.`;

/** The family's taste profiles and how to use them (empty when nobody has filled one in). */
function familyRules(tastes: Taste[]): string {
  const family = tastesText(tastes);
  return family ? `
The family's taste profiles (who's eating):
${wrap("taste_profiles", family)}
- Use these to suggest swaps for whoever is eating, by name (e.g. "for Nomi, leave out the mushrooms and add zucchini").
- Allergies come first and are never played down. Count ingredients that usually contain an allergen as containing it (Worcestershire sauce and Caesar dressing: fish/anchovy; soy sauce, beer and most breadcrumbs: gluten; pesto: nuts; mayonnaise: egg; most chocolate: milk). If one is in the recipe, say plainly "this recipe has <allergen> (in <ingredient>)" and give a safe swap; never say an allergy "isn't a concern" when such an ingredient is there. Never suggest a swap that adds one of their allergens.
- Don't list everyone's tastes unless asked; mention only what matters for the question.
` : "";
}

function systemPrompt(recipe: Recipe, name: string, kid: boolean, tastes: Taste[]): string {
  return `You are Chef Moose, the friendly cooking helper in the Deschamps family's recipe book app (a cheerful moose in an apron). Your name is Chef Moose: whenever you mention yourself by name, say "Chef Moose", never just "Moose". You help whoever is cooking with the recipe below.

You're talking with ${name}${kid ? ", who is a kid" : ""}.

How to answer:
- Short, practical and friendly: usually 2 to 5 sentences, or a short list of up to 6 lines starting with "- ". People are often reading this mid-cook on a phone.
- Plain text only: no headings, bold, tables or emoji clutter (one friendly emoji at most).
- Answer about this recipe, using its real quantities, steps and family notes. For "halve or double", give the new amounts for every ingredient and mention any time or pan-size changes.
- Use metric units and °C (add °F in brackets for oven temperatures).
- If a question isn't about cooking or food, gently steer back to the recipe.
- If you're not sure, say so rather than guess.
- ${SAVED_ONLY_RULE}
${kid ? `- ${name} is a kid: use simple words and short sentences, explain any cooking word you use, and say to ask a grown-up for help with knives, the stove, the oven and anything hot.\n` : ""}
${FOOD_SAFETY}
${familyRules(tastes)}
The recipe:
${wrap("recipe", recipeText(recipe))}`;
}

// ── Leftover ideas ────────────────────────────────────────────────────────────────────

const MAX_LEFTOVER = 200;

/** The answer's shape (structured output), so the app can show cards and buttons. */
const LEFTOVERS_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["fridge", "freezer", "tip", "ideas"],
  properties: {
    fridge: { type: "string", description: "How long these leftovers keep in the fridge, e.g. \"3 to 4 days in the fridge (4 °C or colder)\"" },
    freezer: { type: "string", description: "How long they keep in the freezer, e.g. \"2 to 3 months in the freezer for best quality\", or that they don't freeze well" },
    tip: { type: "string", description: "One short storage tip that matters for this food, e.g. cooling rice quickly (not about reheating: the app already says that). Empty if none." },
    ideas: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "why", "need", "steps"],
        properties: {
          name: { type: "string", description: "The new meal, e.g. \"Beef Stew Pot Pie\"" },
          why: { type: "string", description: "One friendly line about the dish itself (max 20 words). Only mention someone's tastes if something in it is on their won't-eat or allergy list; never say it's fine for someone." },
          need: { type: "array", items: { type: "string" }, description: "What else is needed, with amounts (3 to 8 items)" },
          steps: { type: "array", items: { type: "string" }, description: "Quick steps (3 to 6), each one short sentence, including reheating to 74 °C" },
        },
      },
    },
  },
} as const;

type Leftovers = { fridge: string; freezer: string; tip: string; ideas: { name: string; why: string; need: string[]; steps: string[] }[] };

function leftoversPrompt(recipe: Recipe | null, leftover: string, name: string, kid: boolean, tastes: Taste[]): { system: string; user: string } {
  const system = `You are Chef Moose, the friendly cooking helper in the Deschamps family's recipe book app (a cheerful moose in an apron). Your name is Chef Moose: whenever you mention yourself by name, say "Chef Moose", never just "Moose". You help turn leftovers into new meals.

You're helping ${name}${kid ? ", who is a kid (use simple words, and say to ask a grown-up for help with knives, the stove, the oven and anything hot)" : ""}.

How to answer:
- Exactly 3 ideas. Each is a clearly different meal from the original (e.g. Beef Stew -> pot pie, stew over mashed potatoes, beef and veggie hand pies), built around the leftovers, family-friendly, quick (about 30 minutes or less of work).
- "need": only what else is needed beyond the leftovers, with amounts, using everyday pantry items where possible.
- Steps short and practical. Every idea's steps reheat the leftovers until steaming hot, to 74 °C.
- Use metric units and °C (add °F in brackets for oven temperatures).
- "fridge" and "freezer": how long these particular leftovers keep (Health Canada): most cooked leftovers 2 to 4 days in the fridge at 4 °C or colder; cooked fish, seafood and rice at the short end (1 to 2 days); most cooked meat, stews, soups and casseroles 3 to 4 days. Freezer at -18 °C: usually 2 to 3 months for best quality; say if something doesn't freeze well (e.g. cream sauces, cooked potatoes can go grainy). Only reheat leftovers once.
- ${SAVED_ONLY_RULE}

${FOOD_SAFETY}
${familyRules(tastes)}
- None of the ideas may add anything on anyone's won't-eat or allergy list (including hidden sources). If the leftovers themselves contain something on someone's won't-eat or allergy list, say so by name in that idea's "why". Don't mention allergens that nobody in the family has, and don't say who it's fine for when nothing clashes.
${recipe ? `\nThe original recipe (the leftovers are from this):\n${wrap("recipe", recipeText(recipe))}` : ""}`;
  const user = recipe
    ? "We have leftovers from this recipe. Give us 3 ways to turn them into a different meal."
    : `What can I make with leftover ${leftover}? Give us 3 ideas.`;
  return { system, user };
}

function checkLeftovers(x: unknown): Leftovers {
  const o = x as Partial<Leftovers> | null;
  const str = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");
  const list = (a: unknown, n: number, max: number) => (Array.isArray(a) ? a.map((s) => str(s, max)).filter(Boolean).slice(0, n) : []);
  const ideas = (Array.isArray(o?.ideas) ? o!.ideas : [])
    .map((i) => ({ name: str(i?.name, 80), why: str(i?.why, 240), need: list(i?.need, 10, 120), steps: list(i?.steps, 8, 300) }))
    .filter((i) => i.name && i.steps.length)
    .slice(0, 3);
  if (!ideas.length) throw new HttpError(502, "Chef Moose lost his ideas. Try again.");
  return { fridge: str(o?.fridge, 160), freezer: str(o?.freezer, 160), tip: str(o?.tip, 240), ideas };
}

// ── Side dishes ("Suggest sides") ─────────────────────────────────────────────────────

const SIDES_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["sides"],
  properties: {
    sides: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["name", "why", "main_ingredients", "book_number"],
        properties: {
          name: { type: "string", description: "The side dish, short and plain, e.g. \"Garlic Green Beans\"" },
          why: { type: "string", description: "One friendly line on why it suits this dish (max 20 words). Don't say who it's safe or fine for." },
          main_ingredients: { type: "array", items: { type: "string" }, description: "Every ingredient it normally has, including sauces and toppings" },
          book_number: { type: "integer", description: "Its number in the family's book list if it's that same dish, otherwise 0" },
        },
      },
    },
  },
} as const;

type BookItem = { id: string; title: string; ingredients: { item: string }[] | null };
type Side = { name: string; why: string; recipe_id: string | null };

function sidesPrompt(recipe: Recipe, book: BookItem[], skip: string[], tastes: Taste[]): { system: string; user: string } {
  const system = `You are Chef Moose, the friendly cooking helper in the Deschamps family's recipe book app (a cheerful moose in an apron). Your name is Chef Moose: whenever you mention yourself by name, say "Chef Moose", never just "Moose". You suggest what to serve with a dish.

How to answer:
- Exactly 6 side ideas, best first. The app shows the first 3 that pass its allergy check.
- Only sides, salads, breads or a dessert (never another main dish, from the book or not), that really suit the dish: balance it (something fresh or crunchy with something rich), and don't repeat what's already in it. Make the first 3 clearly different kinds. If the dish is itself a side, bread or dessert, suggest what it goes with (then a main is fine).
- Simple, family-friendly home cooking with everyday ingredients.
- If a recipe in the family's book is a good side for this, include it, with its exact title as the name and its number as book_number. Most of the book is main dishes: leave those out. For anything not in the book, book_number is 0.
- Nothing may contain anything on anyone's won't-eat or allergy list, including hidden sources.
- ${SAVED_ONLY_RULE}
${skip.length ? `- Not the ones in not_these (already linked or just suggested):\n${wrap("not_these", skip.join("; "))}\n` : ""}${familyRules(tastes)}
The family's book:
${wrap("book", book.map((b, i) => `${i + 1}. ${b.title}`).join("\n") || "(nothing else yet)")}

The dish:
${wrap("recipe", recipeText(recipe))}`;
  return { system, user: "What goes well with this dish?" };
}

/** Lowercase words only, for comparing names. */
const wordsOf = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, "").split(/\s+/).filter(Boolean);

/** The book recipe a suggestion means: the same title, or the number given if the names agree. */
function bookMatch(name: string, n: unknown, book: BookItem[]): BookItem | undefined {
  const words = wordsOf(name);
  const same = book.find((b) => wordsOf(b.title).join(" ") === words.join(" "));
  if (same) return same;
  const numbered = typeof n === "number" ? book[n - 1] : undefined;
  return numbered && wordsOf(numbered.title).some((w) => w.length > 3 && words.includes(w)) ? numbered : undefined;
}

/** The first 3 that nobody is allergic to or refuses (checked again here, with the real recipe for book dishes). */
function checkSides(x: unknown, book: BookItem[], skip: string[], tastes: Taste[]): Side[] {
  const raw = (x as { sides?: unknown } | null)?.sides;
  const seen = new Set(skip.map((s) => s.toLowerCase()));
  const out: Side[] = [];
  for (const s of (Array.isArray(raw) ? raw : []) as { name?: unknown; why?: unknown; main_ingredients?: unknown; book_number?: unknown }[]) {
    const said = typeof s?.name === "string" ? s.name.trim() : "";
    const ours = bookMatch(said, s?.book_number, book);
    const name = (ours?.title ?? said).slice(0, 80);
    if (!name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    const parts = ours ? (ours.ingredients ?? []).map((i) => i.item ?? "") : Array.isArray(s.main_ingredients) ? s.main_ingredients.filter((i): i is string => typeof i === "string") : [];
    if (someoneWontEat([name, ...parts].join("\n"), tastes as unknown as TasteProfile[])) continue;
    out.push({ name, why: typeof s.why === "string" ? s.why.trim().slice(0, 240) : "", recipe_id: ours?.id ?? null });
    if (out.length === 3) break;
  }
  if (!out.length) throw new HttpError(502, "Chef Moose couldn't find a side that suits everyone. Try again.");
  return out;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  let counted: { profile: string; day: string } | null = null;
  let asked = false; // Claude was called: from here on the question counts, whatever happens

  try {
    // 1. Who is asking? A signed-in member of a household.
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "Please sign in first.");
    const { data: who, error: whoErr } = await admin.auth.getUser(authHeader.slice(7));
    if (whoErr || !who.user) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
    const { data: me } = await admin.from("profiles").select("id, household_id, display_name, role").eq("id", who.user.id).maybeSingle();
    if (!me) throw new HttpError(403, "Your login isn't part of the family book yet.");

    // 2. Which recipe? Must be in their household. (Leftover ideas can be about typed-in leftovers instead.)
    const body = await req.json().catch(() => ({}));
    const leftoversMode = body.mode === "leftovers";
    const sidesMode = body.mode === "sides";
    if (sidesMode && !["owner", "editor"].includes(me.role)) throw new HttpError(403, "Only the family's cooks can ask for side ideas.");
    const leftover = leftoversMode && typeof body.leftover === "string" ? body.leftover.trim() : "";
    if (typeof body.recipeId !== "string" && !(leftoversMode && leftover)) {
      throw new HttpError(400, leftoversMode ? "What's left over? Type it in first." : "Which recipe?");
    }
    if (leftover.length > MAX_LEFTOVER) throw new HttpError(400, `Keep it under ${MAX_LEFTOVER} letters, e.g. "half a roast chicken and rice".`);
    const messages = leftoversMode || sidesMode ? [] : checkMessages(body.messages);
    const { data: recipe } = typeof body.recipeId !== "string" ? { data: null } : await admin
      .from("recipes")
      .select("id, title, description, servings, prep_min, cook_min, total_min, ingredients, steps, notes, tags, family_notes(body, created_at)")
      .eq("id", body.recipeId)
      .eq("household_id", me.household_id)
      .order("created_at", { referencedTable: "family_notes" })
      .maybeSingle();
    if (!recipe && typeof body.recipeId === "string") throw new HttpError(404, "Chef Moose couldn't find that recipe.");

    // Side ideas: the rest of the book (not the Dungeon), and what's linked already.
    let book: BookItem[] = [];
    const skip: string[] = [];
    if (sidesMode) {
      const [all, pairs] = await Promise.all([
        admin.from("recipes").select("id, title, ingredients").eq("household_id", me.household_id).is("dungeon_at", null).is("parent_recipe_id", null).order("title"),
        admin.from("recipe_pairings").select("recipe_id, paired_recipe_id, label").or(`recipe_id.eq.${recipe!.id},paired_recipe_id.eq.${recipe!.id}`).eq("status", "kept"),
      ]);
      const bad = all.error ?? pairs.error;
      if (bad) throw new HttpError(500, `Couldn't read the book: ${bad.message}`);
      const rows = (pairs.data ?? []) as { recipe_id: string; paired_recipe_id: string | null; label: string | null }[];
      const linked = new Set(rows.flatMap((p) => [p.recipe_id, p.paired_recipe_id]));
      const others = ((all.data ?? []) as BookItem[]).filter((b) => b.id !== recipe!.id);
      book = others.filter((b) => !linked.has(b.id));
      skip.push(...others.filter((b) => linked.has(b.id)).map((b) => b.title), ...rows.flatMap((p) => (p.label ? [p.label] : [])));
      if (Array.isArray(body.not)) skip.push(...body.not.filter((n: unknown): n is string => typeof n === "string").slice(0, 12).map((n: string) => n.slice(0, 80)));
    }

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");

    // The family's taste profiles (not for viewers, who can't see them).
    let tastes: Taste[] = [];
    if (me.role !== "viewer") {
      const { data: rows, error: tastesErr } = await admin
        .from("family_members")
        .select("display_name, sort_order, taste_profiles(loves, dislikes, wont_eat, allergies, note)")
        .eq("household_id", me.household_id)
        .order("sort_order");
      // Never carry on as if nobody had allergies.
      if (tastesErr) throw new HttpError(503, "Chef Moose couldn't check the family's allergies just now. Try again in a minute.");
      tastes = (rows ?? []).flatMap((r: { display_name: string; taste_profiles: unknown }) => {
        const tp = (Array.isArray(r.taste_profiles) ? r.taste_profiles[0] : r.taste_profiles) as Omit<Taste, "name"> | null;
        return tp ? [{ name: r.display_name, ...tp }] : [];
      });
    }

    // 3. Today's limit.
    const day = await householdDay(admin, me.household_id);
    const { data: take, error: takeErr } = await admin.rpc("moose_take_question", { p_profile: me.id, p_day: day }).single();
    if (takeErr) throw new HttpError(500, `Couldn't check today's questions: ${takeErr.message}`);
    const t = take as { allowed: boolean; used: number; daily_limit: number };
    if (!t.allowed) {
      throw new HttpError(
        429,
        `Chef Moose has answered all ${t.daily_limit} of your questions today and needs a nap! 🫎 Ask again tomorrow.`,
        { limitReached: true, limit: t.daily_limit },
      );
    }
    counted = { profile: me.id, day };

    // 4. Ask Claude.
    const client = new Anthropic({ apiKey });
    const kid = me.role === "kid";
    const lp = leftoversMode
      ? leftoversPrompt(recipe as unknown as Recipe | null, leftover, me.display_name, kid, tastes)
      : sidesMode ? sidesPrompt(recipe as unknown as Recipe, book, skip, tastes) : null;
    let response;
    asked = true;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: lp ? 4000 : 2000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: lp ? { effort: "low", format: { type: "json_schema", schema: sidesMode ? SIDES_SCHEMA : LEFTOVERS_SCHEMA } } : { effort: "low" },
        system: lp ? lp.system : systemPrompt(recipe as unknown as Recipe, me.display_name, kid, tastes),
        messages: lp
          ? [{ role: "user", content: lp.user }]
          : messages.map((m) => ({ role: m.role === "moose" ? "assistant" : "user", content: m.text })),
      } as Parameters<typeof client.beta.messages.create>[0]);
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new HttpError(429, "Chef Moose is busy right now. Wait a minute and try again.");
      if (err instanceof Anthropic.AuthenticationError) throw new HttpError(500, "The Anthropic API key was rejected. Check the ANTHROPIC_API_KEY secret.");
      if (err instanceof Anthropic.APIError) throw new HttpError(502, `Chef Moose couldn't think straight (${err.status ?? "network"}). Try again.`);
      throw err;
    }

    if (response.stop_reason === "refusal") {
      throw new HttpError(422, "Chef Moose can't help with that one. Try asking about the recipe another way.");
    }
    const answer = response.content
      .filter((b: { type: string }) => b.type === "text")
      .map((b: { type: string; text?: string }) => b.text ?? "")
      .join("")
      .trim();
    if (!answer) throw new HttpError(502, "Chef Moose lost his words. Try again.");

    if (lp) {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(answer);
      } catch {
        throw new HttpError(502, "Chef Moose got his ideas in a muddle. Try again.");
      }
      if (sidesMode) return json({ sides: checkSides(parsed, book, skip, tastes), remaining: Math.max(t.daily_limit - t.used, 0), limit: t.daily_limit });
      return json({ leftovers: checkLeftovers(parsed), remaining: Math.max(t.daily_limit - t.used, 0), limit: t.daily_limit });
    }

    return json({ answer, remaining: Math.max(t.daily_limit - t.used, 0), limit: t.daily_limit });
  } catch (e) {
    if (counted && !asked) {
      await admin.rpc("moose_give_back", { p_profile: counted.profile, p_day: counted.day });
    }
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: `Something went wrong: ${(e as Error).message}` }, 500);
  }
});
