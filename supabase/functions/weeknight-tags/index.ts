// Supabase Edge Function: weeknight-tags
//
// POST { recipeIds?: string[] } — Owner or Editor. Claude reads each recipe (title, times, ingredients,
// method) and picks its busy-weeknight tags: ⚡ quick, 🍲 slow_cooker, ❄️ make_ahead. Quick always
// follows the recipe's times when they're known (30 minutes or less). Saves recipes.weeknight_tags.
// Each call counts, up to households.tagging_daily_limit a day for the household.
// Without recipeIds: every recipe in the family's book (up to 60). Used once to tag the recipes that
// were in the book before tags existed; new imports get theirs from extract-recipe.

import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { cleanWeeknightTags, WEEKNIGHT_RULE } from "../../../src/lib/weeknight.ts";
import { takeDaily } from "../_shared/limits.ts";
import { SAVED_ONLY_RULE, wrap } from "../_shared/untrusted.ts";

const MODEL = "claude-sonnet-5-5";
const MAX_RECIPES = 60;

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

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["recipes"],
  properties: {
    recipes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "weeknight_tags"],
        properties: {
          id: { type: "string" },
          weeknight_tags: { type: "array", items: { type: "string", enum: ["quick", "slow_cooker", "make_ahead"] } },
        },
      },
    },
  },
} as const;

const SYSTEM = `You tag a family's recipes to help on busy weeknights. For every recipe given, answer with its id and the tags that honestly fit (often none).
${WEEKNIGHT_RULE}
Judge from the method itself (e.g. "cook on low 8 hours" means slow cooker; "refrigerate overnight" or "freezes well" in the notes suggests make-ahead). Never guess a slow cooker that the recipe doesn't use.
${SAVED_ONLY_RULE}`;

type R = {
  id: string;
  title: string;
  prep_min: number | null;
  cook_min: number | null;
  total_min: number | null;
  ingredients: { item?: string }[] | null;
  steps: { text?: string }[] | null;
  notes: string | null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false },
  });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "Please sign in first.");
    const { data: who, error: whoErr } = await admin.auth.getUser(authHeader.slice(7));
    if (whoErr || !who.user) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
    const { data: me } = await admin.from("profiles").select("id, household_id, role").eq("id", who.user.id).maybeSingle();
    if (!me || !["owner", "editor"].includes(me.role)) throw new HttpError(403, "Tagging recipes is for the Owner and Editors.");

    const body = await req.json().catch(() => ({}));
    const ids = Array.isArray(body.recipeIds) ? body.recipeIds.filter((x: unknown): x is string => typeof x === "string").slice(0, MAX_RECIPES) : null;

    let q = admin
      .from("recipes")
      .select("id, title, prep_min, cook_min, total_min, ingredients, steps, notes")
      .eq("household_id", me.household_id)
      .order("created_at")
      .limit(MAX_RECIPES);
    if (ids) q = q.in("id", ids);
    const { data, error } = await q;
    if (error) throw new HttpError(500, `Couldn't read the book: ${error.message}`);
    const recipes = (data ?? []) as R[];
    if (!recipes.length) return json({ tagged: [] });

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");

    const list = recipes
      .map((r) => {
        const times = [r.prep_min && `prep ${r.prep_min} min`, r.cook_min && `cook ${r.cook_min} min`, r.total_min && `total ${r.total_min} min`]
          .filter(Boolean).join(", ") || "times not given";
        const ings = (r.ingredients ?? []).map((i) => i.item).filter(Boolean).slice(0, 25).join(", ");
        const steps = (r.steps ?? []).map((s, i) => `${i + 1}. ${s.text ?? ""}`).join(" ").slice(0, 2500);
        return `Recipe id: ${r.id}\n${wrap("recipe", `Title: ${r.title}\nTimes: ${times}\nIngredients: ${ings}\nMethod: ${steps}\nNotes: ${(r.notes ?? "").slice(0, 600) || "none"}`)}`;
      })
      .join("\n\n");

    const t = await takeDaily(admin, me.household_id, "tagging");
    if (!t.allowed) throw new HttpError(429, `Recipes were already tagged ${t.limit} times today. Try again tomorrow.`, { limitReached: true, limit: t.limit });

    const client = new Anthropic({ apiKey });
    let response;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
        system: SYSTEM,
        messages: [{ role: "user", content: list }],
      } as Parameters<typeof client.beta.messages.create>[0]);
    } catch (err) {
      if (err instanceof Anthropic.RateLimitError) throw new HttpError(429, "Claude is busy right now. Wait a minute and try again.");
      if (err instanceof Anthropic.APIError) throw new HttpError(502, `Claude API error (${err.status ?? "network"}): ${err.message}`);
      throw err;
    }
    if (response.stop_reason === "refusal") throw new HttpError(422, "Claude declined to tag these recipes.");
    const text = (response.content as { type: string; text?: string }[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    let answer: { recipes: { id: string; weeknight_tags: string[] }[] };
    try {
      answer = JSON.parse(text);
    } catch {
      throw new HttpError(502, "Claude's answer wasn't valid JSON. Please try again.");
    }

    const byId = new Map(answer.recipes.map((x) => [x.id, x.weeknight_tags]));
    const tagged: { id: string; title: string; weeknight_tags: string[] }[] = [];
    for (const r of recipes) {
      const tags = cleanWeeknightTags(byId.get(r.id) ?? [], r);
      const { error: upErr } = await admin.from("recipes").update({ weeknight_tags: tags }).eq("id", r.id);
      if (upErr) throw new HttpError(500, `Couldn't save the tags for “${r.title}”: ${upErr.message}`);
      tagged.push({ id: r.id, title: r.title, weeknight_tags: tags });
    }
    return json({ tagged });
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: `Something went wrong: ${(e as Error).message}` }, 500);
  }
});
