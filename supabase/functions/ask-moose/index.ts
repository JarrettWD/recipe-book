/*
 * ask-moose: the in-app cooking helper. Answers questions about one recipe, in a friendly, short way.
 *
 * POST { recipeId, messages: [{ role: "user" | "moose", text }], tz? }
 *   -> { answer, remaining, limit }
 *   -> 429 { error, limitReached: true, limit } when today's questions are used up.
 *
 * Only signed-in members of the recipe's household. The recipe and its family notes are read here (with the
 * admin key, checked against the caller's household), so the app only sends the recipe id and the chat so far.
 * Nothing is saved except a count of questions per person per day (moose_usage).
 */
import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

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
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, "Ask Moose a question first.");
  const msgs = raw.slice(-MAX_TURNS).map((m) => {
    const role = (m as Msg)?.role;
    const text = typeof (m as Msg)?.text === "string" ? (m as Msg).text.trim() : "";
    if ((role !== "user" && role !== "moose") || !text) throw new HttpError(400, "That chat didn't look right.");
    return { role, text: text.slice(0, MAX_TEXT) } as Msg;
  });
  // The API wants the chat to start with a question and alternate.
  while (msgs.length && msgs[0].role !== "user") msgs.shift();
  const last = msgs[msgs.length - 1];
  if (!last || last.role !== "user") throw new HttpError(400, "Ask Moose a question first.");
  if (last.text.length > MAX_QUESTION) throw new HttpError(400, `That's a long question! Keep it under ${MAX_QUESTION} letters.`);
  return msgs;
}

/** Today's date where the person is (falls back to UTC). */
function today(tz: unknown): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: typeof tz === "string" ? tz : "UTC" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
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

function systemPrompt(recipe: Recipe, name: string, kid: boolean, tastes: Taste[]): string {
  const family = tastesText(tastes);
  return `You are Moose, the friendly cooking helper in the Deschamps family's recipe book app (a cheerful moose in an apron). You help whoever is cooking with the recipe below.

You're talking with ${name}${kid ? ", who is a kid" : ""}.

How to answer:
- Short, practical and friendly: usually 2 to 5 sentences, or a short list of up to 6 lines starting with "- ". People are often reading this mid-cook on a phone.
- Plain text only: no headings, bold, tables or emoji clutter (one friendly emoji at most).
- Answer about this recipe, using its real quantities, steps and family notes. For "halve or double", give the new amounts for every ingredient and mention any time or pan-size changes.
- Use metric units and °C (add °F in brackets for oven temperatures).
- If a question isn't about cooking or food, gently steer back to the recipe.
- If you're not sure, say so rather than guess.
${kid ? `- ${name} is a kid: use simple words and short sentences, explain any cooking word you use, and say to ask a grown-up for help with knives, the stove, the oven and anything hot.\n` : ""}
Food safety (always, even if not asked when it matters):
- Never suggest unsafe shortcuts: no partly cooking meat to finish later, no leaving food out more than 2 hours, no thawing on the counter, no frozen meat in a slow cooker, no undercooked poultry or ground meat, no rinsing raw chicken. Dried red kidney beans must be boiled hard for 10 minutes before slow cooking.
- Safe internal temperatures (Health Canada), checked with a food thermometer in the thickest part:
  - Whole poultry (chicken, turkey): 82 °C. Poultry pieces and ground poultry: 74 °C.
  - Ground beef, pork, veal or lamb (burgers, meatloaf, meatballs): 71 °C.
  - Pork chops, roasts and other cuts: 71 °C.
  - Beef, veal and lamb steaks and roasts: 63 °C medium-rare, 71 °C medium, 77 °C well done.
  - Fish: 70 °C. Shellfish (shrimp, lobster, crab, scallops): 74 °C; clams, mussels and oysters until the shells open (throw away any that don't). Egg dishes (quiche, strata): 74 °C. Leftovers and casseroles reheated: 74 °C.
- Keep cold food at 4 °C or colder and hot food at 60 °C or hotter; cool leftovers and refrigerate within 2 hours.
- For allergies or medical diets, give general ideas and say to check labels.
${family ? `
The family's taste profiles (who's eating):
${family}
- Use these to suggest swaps for whoever is eating, by name (e.g. "for Nomi, leave out the mushrooms and add zucchini").
- Allergies come first and are never played down. Count ingredients that usually contain an allergen as containing it (Worcestershire sauce and Caesar dressing: fish/anchovy; soy sauce, beer and most breadcrumbs: gluten; pesto: nuts; mayonnaise: egg; most chocolate: milk). If one is in the recipe, say plainly "this recipe has <allergen> (in <ingredient>)" and give a safe swap; never say an allergy "isn't a concern" when such an ingredient is there. Never suggest a swap that adds one of their allergens.
- Don't list everyone's tastes unless asked; mention only what matters for the question.
` : ""}
The recipe:
${recipeText(recipe)}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });
  let counted: { profile: string; day: string } | null = null;

  try {
    // 1. Who is asking? A signed-in member of a household.
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "Please sign in first.");
    const { data: who, error: whoErr } = await admin.auth.getUser(authHeader.slice(7));
    if (whoErr || !who.user) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
    const { data: me } = await admin.from("profiles").select("id, household_id, display_name, role").eq("id", who.user.id).maybeSingle();
    if (!me) throw new HttpError(403, "Your login isn't part of the family book yet.");

    // 2. Which recipe? Must be in their household.
    const body = await req.json().catch(() => ({}));
    if (typeof body.recipeId !== "string") throw new HttpError(400, "Which recipe?");
    const messages = checkMessages(body.messages);
    const { data: recipe } = await admin
      .from("recipes")
      .select("title, description, servings, prep_min, cook_min, total_min, ingredients, steps, notes, tags, family_notes(body, created_at)")
      .eq("id", body.recipeId)
      .eq("household_id", me.household_id)
      .order("created_at", { referencedTable: "family_notes" })
      .maybeSingle();
    if (!recipe) throw new HttpError(404, "Moose couldn't find that recipe.");

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");

    // The family's taste profiles (not for viewers, who can't see them).
    let tastes: Taste[] = [];
    if (me.role !== "viewer") {
      const { data: rows } = await admin
        .from("family_members")
        .select("display_name, sort_order, taste_profiles(loves, dislikes, wont_eat, allergies, note)")
        .eq("household_id", me.household_id)
        .order("sort_order");
      tastes = (rows ?? []).flatMap((r: { display_name: string; taste_profiles: unknown }) => {
        const tp = (Array.isArray(r.taste_profiles) ? r.taste_profiles[0] : r.taste_profiles) as Omit<Taste, "name"> | null;
        return tp ? [{ name: r.display_name, ...tp }] : [];
      });
    }

    // 3. Today's limit.
    const day = today(body.tz);
    const { data: take, error: takeErr } = await admin.rpc("moose_take_question", { p_profile: me.id, p_day: day }).single();
    if (takeErr) throw new HttpError(500, `Couldn't check today's questions: ${takeErr.message}`);
    const t = take as { allowed: boolean; used: number; daily_limit: number };
    if (!t.allowed) {
      throw new HttpError(
        429,
        `Moose has answered all ${t.daily_limit} of your questions for today and needs a nap! 🫎 Ask again tomorrow.`,
        { limitReached: true, limit: t.daily_limit },
      );
    }
    counted = { profile: me.id, day };

    // 4. Ask Claude.
    const client = new Anthropic({ apiKey });
    let response;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 2000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low" },
        system: systemPrompt(recipe as unknown as Recipe, me.display_name, me.role === "kid", tastes),
        messages: messages.map((m) => ({ role: m.role === "moose" ? "assistant" : "user", content: m.text })),
      } as Parameters<typeof client.beta.messages.create>[0]);
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new HttpError(429, "Moose is busy right now. Wait a minute and try again.");
      if (err instanceof Anthropic.AuthenticationError) throw new HttpError(500, "The Anthropic API key was rejected. Check the ANTHROPIC_API_KEY secret.");
      if (err instanceof Anthropic.APIError) throw new HttpError(502, `Moose couldn't think straight (${err.status ?? "network"}). Try again.`);
      throw err;
    }

    if (response.stop_reason === "refusal") {
      throw new HttpError(422, "Moose can't help with that one. Try asking about the recipe another way.");
    }
    const answer = response.content
      .filter((b: { type: string }) => b.type === "text")
      .map((b: { type: string; text?: string }) => b.text ?? "")
      .join("")
      .trim();
    if (!answer) throw new HttpError(502, "Moose lost his words. Try again.");

    return json({ answer, remaining: Math.max(t.daily_limit - t.used, 0), limit: t.daily_limit });
  } catch (e) {
    // Moose didn't answer: don't count the question.
    if (counted && !(e instanceof HttpError && e.extra.limitReached)) {
      await admin.rpc("moose_give_back", { p_profile: counted.profile, p_day: counted.day });
    }
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: `Something went wrong: ${(e as Error).message}` }, 500);
  }
});
