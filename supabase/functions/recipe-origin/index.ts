// recipe-origin — Supabase Edge Function (Deno)
//
// POST { recipeId, mode: "fill" | "fact" } with an Owner's or Editor's session.
//   fill: Claude works out where the dish is from (country, and how to say it, e.g. "Sichuan, China")
//         and finds one kid-friendly fun fact. Used to fill in recipes that don't have an origin yet.
//   fact: keeps the origin the recipe already has (set at import, or changed by hand) and finds a
//         fun fact for it.
// The fact is checked with web search on Wikipedia, and only saved when Claude gives a
// page it actually found in that search; otherwise the recipe gets no fact (never a made-up one).
// Every question to Claude counts, up to households.origin_daily_limit a day for the household.
// Saved on the recipe as the caller, so the database's own rules apply.

import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { countryByCode } from "../../../src/features/passport/countries.ts";
import { takeDaily } from "../_shared/limits.ts";
import { SAVED_ONLY_RULE, wrap } from "../_shared/untrusted.ts";

const MODEL = "claude-sonnet-5-5";
// Britannica blocks the search tool (any search that lists it is refused), so facts come from Wikipedia.
const FACT_SITES = ["en.wikipedia.org"];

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

type Recipe = {
  id: string;
  title: string;
  description: string | null;
  tags: string[] | null;
  notes: string | null;
  ingredients: { item: string }[] | null;
  origin_country: string | null;
  origin_label: string | null;
};

const FACT_RULES = `The fun fact:
- One or two short sentences (at most 35 words), for curious kids: plain words, warm and a little wow.
- About the dish itself (where it comes from, how it got its name, how people eat it there) or about the place and its food.
- It must be true and stated on a page you found with web search. Search Wikipedia first, then copy no sentences: say it in your own words, adding nothing the page doesn't say. No numbers or dates unless the page gives them.
- Nothing scary, gross, sad or about war, politics or religion.
- If you can't find something you can back up with a page from your search, give null for the fact and the source.`;

function fillPrompt(r: Recipe): string {
  return `A family recipe book has a "cooking passport": every recipe shows where the dish is from, with one fun fact for the kids.

The recipe:
${wrap("recipe", `Title: ${r.title}
${r.description ? `Description: ${r.description}\n` : ""}${r.tags?.length ? `Tags: ${r.tags.join(", ")}\n` : ""}Ingredients: ${(r.ingredients ?? []).map((i) => i.item).join(", ")}
${r.notes ? `Notes: ${r.notes.slice(0, 600)}` : ""}`)}

${SAVED_ONLY_RULE}

1. Where is this dish from? Give the two-letter ISO 3166-1 country code and how to say it in a few words: usually just the country's name ("Morocco"); with the region when it matters for the dish ("Sichuan, China"); or the style for a fusion dish ("Chinese-American", "Tex-Mex"). For family home dishes, pick the closest honest origin: e.g. pancakes a Canadian family makes: "CA", "Canada"; General Tso's chicken: "US", "Chinese-American".
2. Find one fun fact.

${FACT_RULES}

When you're done, answer with only this JSON (no other text):
{"origin_country":"MA","origin_label":"Morocco","fact":"... or null","source_url":"https://... or null"}`;
}

function factPrompt(r: Recipe, place: string): string {
  return `A family recipe book has a "cooking passport": every recipe shows where the dish is from, with one fun fact for the kids.

The recipe named below is from ${place.replace(/[<>\n]/g, " ")}. Find one fun fact about this dish, or about that place and its food.
${wrap("recipe", `Title: ${r.title}`)}

${SAVED_ONLY_RULE}

${FACT_RULES}

When you're done, answer with only this JSON (no other text):
{"fact":"... or null","source_url":"https://... or null"}`;
}

/** Same page, ignoring http/https, "www.", a trailing slash and #anchors. */
const pageKey = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${decodeURIComponent(x.pathname).replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return "";
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    // 1. Owner or Editor only (it spends API credit and changes the recipe).
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "Please sign in first.");
    const apiKey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const db = createClient(Deno.env.get("SUPABASE_URL")!, apiKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: who, error: whoErr } = await db.auth.getUser(authHeader.slice(7));
    if (whoErr || !who.user) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");
    const { data: allowed, error: roleErr } = await db.rpc("can_edit");
    if (roleErr) throw new HttpError(500, `Couldn't check your access: ${roleErr.message}`);
    if (!allowed) throw new HttpError(403, "Only the book's owner or editors can change where a recipe is from.");

    const body = await req.json().catch(() => ({}));
    const mode = body.mode === "fact" ? "fact" : body.mode === "fill" ? "fill" : null;
    if (!mode || typeof body.recipeId !== "string") throw new HttpError(400, "Which recipe wasn't clear.");

    const { data: recipe, error: readErr } = await db
      .from("recipes")
      .select("id, title, description, tags, notes, ingredients, origin_country, origin_label")
      .eq("id", body.recipeId)
      .maybeSingle();
    if (readErr) throw new HttpError(500, `Couldn't read the recipe: ${readErr.message}`);
    if (!recipe) throw new HttpError(404, "That recipe isn't in the book.");
    const r = recipe as Recipe;
    const known = countryByCode(r.origin_country);
    if (mode === "fact" && !known) throw new HttpError(400, "Choose where the recipe is from first.");

    const anthropicKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!anthropicKey) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");
    const client = new Anthropic({ apiKey: anthropicKey });

    // Today's limit, for the whole household.
    const { data: me } = await db.from("profiles").select("household_id").eq("id", who.user.id).maybeSingle();
    if (!me) throw new HttpError(403, "Your login isn't part of the family book yet.");
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const t = await takeDaily(admin, me.household_id, "origin");
    if (!t.allowed) throw new HttpError(429, `That's all ${t.limit} “where is it from” look-ups for today. Try again tomorrow.`, { limitReached: true, limit: t.limit });

    // 2. Ask Claude, with web search on Wikipedia.
    const messages: { role: "user" | "assistant"; content: unknown }[] = [
      { role: "user", content: mode === "fill" ? fillPrompt(r) : factPrompt(r, r.origin_label || known!.name) },
    ];
    let response;
    for (let round = 0; round < 4; round++) {
      try {
        response = await client.beta.messages.create({
          model: MODEL,
          max_tokens: 8000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "low" },
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 3, allowed_domains: FACT_SITES }],
          messages,
        } as Parameters<typeof client.beta.messages.create>[0]);
      } catch (e) {
        if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "Claude is busy right now. Wait a minute and try again.");
        if (e instanceof Anthropic.AuthenticationError) throw new HttpError(500, "The Anthropic API key was rejected. Check the ANTHROPIC_API_KEY secret.");
        if (e instanceof Anthropic.APIError) {
          console.error(e);
          throw new HttpError(502, `Couldn't ask Claude right now (${e.status ?? "network"}). Try again.`);
        }
        throw e;
      }
      if (response.stop_reason !== "pause_turn") break; // a long search can pause; send it back to carry on
      messages.push({ role: "assistant", content: response.content });
    }
    if (!response) throw new HttpError(502, "Couldn't ask Claude right now. Try again.");
    if (response.stop_reason === "refusal") throw new HttpError(422, "Claude couldn't help with this one.");

    // Every page the search really found (across all rounds), and the answer.
    type Block = { type: string; text?: string; content?: unknown; citations?: { url?: string }[] };
    const blocks = [...messages.slice(1).flatMap((m) => m.content as Block[]), ...(response.content as Block[])];
    const found = new Set<string>();
    for (const b of blocks) {
      if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
        for (const x of b.content as { url?: string }[]) if (x.url) found.add(pageKey(x.url));
      }
      for (const c of b.citations ?? []) if (c.url) found.add(pageKey(c.url));
    }
    const text = (response.content as Block[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
    let answer: { origin_country?: unknown; origin_label?: unknown; fact?: unknown; source_url?: unknown } = {};
    // The JSON is the answer's last {...}: try each "{" from the end until one reads.
    const end = text.lastIndexOf("}");
    for (let i = text.lastIndexOf("{", end); i >= 0 && end > 0; i = text.lastIndexOf("{", i - 1)) {
      try {
        answer = JSON.parse(text.slice(i, end + 1));
        break;
      } catch {
        /* try an earlier "{" */
      }
    }
    if (!Object.keys(answer).length) console.error("no JSON:", response.stop_reason, text.slice(0, 600));

    // 3. Check it.
    let country = known;
    let label = r.origin_label;
    if (mode === "fill") {
      country = countryByCode(typeof answer.origin_country === "string" ? answer.origin_country.trim() : null);
      if (!country) throw new HttpError(502, `Couldn't work out where ${r.title} is from. Try again, or choose it on the Edit page.`);
      label = typeof answer.origin_label === "string" && answer.origin_label.trim() ? answer.origin_label.trim().slice(0, 60) : country.name;
    }
    const source = typeof answer.source_url === "string" ? answer.source_url.trim() : "";
    const sourceOk = source.startsWith("https://") && FACT_SITES.some((s) => pageKey(source).startsWith(s)) && found.has(pageKey(source));
    const fact = sourceOk && typeof answer.fact === "string" && answer.fact.trim() ? answer.fact.trim().slice(0, 400) : null;

    // 4. Save it on the recipe.
    const row = {
      origin_country: country!.code,
      origin_label: label || country!.name,
      origin_fact: fact,
      origin_fact_source: fact ? source.slice(0, 500) : null,
    };
    const { error: saveErr } = await db.from("recipes").update(row).eq("id", r.id).select("id").single();
    if (saveErr) throw new HttpError(500, `Couldn't save it: ${saveErr.message}`);
    return json(row);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: `Something went wrong: ${(e as Error).message}` }, 500);
  }
});
