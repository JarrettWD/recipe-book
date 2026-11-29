// extract-recipe — Supabase Edge Function (Deno)
//
// POST { url } with the signed-in user's session.
// 1. Checks the caller is an owner/editor of a household (so only family can spend API credit).
// 2. Fetches the page and looks for schema.org Recipe JSON-LD.
// 3. Sends the JSON-LD (or, if there is none, the page text) to Claude, which returns structured JSON
//    with the method rewritten in our own words.
// 4. Returns the result. Nothing is saved here — the Import screen saves after review.

import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";

const MODEL = "claude-sonnet-5-5";
const MAX_PAGE_BYTES = 3_000_000;
const MAX_TEXT_CHARS = 150_000;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// ───────────── Output schema (what Claude must return) ─────────────
const nullableString = { type: ["string", "null"] };
const nullableInt = { type: ["integer", "null"] };

const RECIPE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "is_recipe", "title", "servings", "prep_min", "cook_min", "total_min",
    "ingredients", "steps", "notes", "suggested_chapter", "tags", "serving_suggestions",
  ],
  properties: {
    is_recipe: { type: "boolean" },
    title: { type: "string" },
    servings: nullableInt,
    prep_min: nullableInt,
    cook_min: nullableInt,
    total_min: nullableInt,
    ingredients: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["qty", "unit", "item", "prep"],
        properties: { qty: nullableString, unit: nullableString, item: { type: "string" }, prep: nullableString },
      },
    },
    steps: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["n", "text", "timer_sec"],
        properties: { n: { type: "integer" }, text: { type: "string" }, timer_sec: nullableInt },
      },
    },
    suggested_chapter: nullableString,
    tags: { type: "array", items: { type: "string" } },
    serving_suggestions: { type: "array", items: { type: "string" } },
    notes: nullableString,
  },
} as const;

const SYSTEM_PROMPT = `You turn recipe web pages into clean, structured entries for a family cookbook.

Rules:
- Ingredients: copy every quantity exactly as the source gives it — never convert, round or guess. Put the amount in "qty" as written (e.g. "1 1/2", "2-3", "200"), the unit in "unit" (null if none, e.g. for "2 eggs"), the food in "item", and any preparation in "prep" (null if none). Keep the source's order. Leave out section headings.
- Keep each ingredient line short, like a printed cookbook: amount + item + at most a few prep words. Good: "1 tsp kosher salt", "3 carrots, cut in 2.5 cm pieces", "2 cups red wine, bold and dry". Use one plain name for the item (e.g. "all-purpose flour", not "plain flour / all-purpose flour"). When the source gives the same amount in metric and imperial (e.g. "1.2 kg / 2.4 lb", "2.5 cm / 1 in"), keep only the metric one.
- notes: put tips, substitutions and alternatives here instead of in ingredient lines (e.g. "Salt: with table salt use half; with flaky salt use 50% more." or "Wine: Cabernet Sauvignon, Burgundy or Merlot all work."). Serving accompaniments listed as ingredients (mashed potato, crusty bread for dunking) also go here, not in the ingredients. One short sentence per idea, each on its own line. null if there's nothing to add.
- Method: rewrite every step in your own words. Keep the same order, meaning, temperatures, times and quantities, but do not copy the source's sentences. Write plainly and warmly, like a family member explaining it, one action or closely related group of actions per step. Number steps from 1.
- timer_sec: when a step involves waiting a specific time (simmer, bake, rest, chill, marinate), give that time in seconds; for a range use the shorter end so the cook checks early. Otherwise null.
- servings and minutes: whole numbers, or null if the page doesn't say.
- suggested_chapter: the single best fit from the chapter list provided, spelled exactly as listed, or null if none fits.
- tags: 3 to 6 short lowercase tags (cuisine, main ingredient, occasion, diet).
- serving_suggestions: 2 to 4 short ideas for what to serve alongside.
- Leave out footnote references such as "(Note 1)" or "(see note 2)" everywhere; the reader won't have the source's notes.
- If the content is not a recipe, set is_recipe to false and leave the lists empty.`;

// ───────────── JSON-LD helpers ─────────────
type Json = Record<string, unknown>;

function isRecipeNode(node: unknown): node is Json {
  if (!node || typeof node !== "object") return false;
  const t = (node as Json)["@type"];
  return t === "Recipe" || (Array.isArray(t) && t.includes("Recipe"));
}

function findRecipe(node: unknown): Json | null {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const n of node) {
      const r = findRecipe(n);
      if (r) return r;
    }
    return null;
  }
  if (isRecipeNode(node)) return node;
  const graph = (node as Json)["@graph"];
  if (graph) return findRecipe(graph);
  return null;
}

function extractJsonLdRecipe(html: string): Json | null {
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(re)) {
    try {
      const found = findRecipe(JSON.parse(m[1].trim()));
      if (found) return found;
    } catch {
      // ignore malformed blocks
    }
  }
  return null;
}

/** ISO-8601 duration ("PT1H30M") → minutes. */
function isoToMinutes(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = v.match(/^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (!m) return null;
  const [, d, h, min, s] = m.map((x) => (x ? Number(x) : 0));
  const total = Math.round(d * 1440 + h * 60 + min + s / 60);
  return total > 0 ? total : null;
}

function yieldToServings(v: unknown): number | null {
  const first = Array.isArray(v) ? v[0] : v;
  if (typeof first === "number") return Math.round(first) || null;
  if (typeof first === "string") {
    const n = first.match(/\d+/);
    return n ? Number(n[0]) : null;
  }
  return null;
}

function flattenInstructions(v: unknown): string[] {
  if (!v) return [];
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(flattenInstructions);
  if (typeof v === "object") {
    const o = v as Json;
    if (o.itemListElement) {
      const name = typeof o.name === "string" ? [`[${o.name}]`] : [];
      return [...name, ...flattenInstructions(o.itemListElement)];
    }
    if (typeof o.text === "string") return [o.text];
    if (typeof o.name === "string") return [o.name];
  }
  return [];
}

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&#8217;|&rsquo;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

/** Remove footnote references such as "(Note 1)", "(see note 2)", "[Notes 1 & 3]". */
const NOTE_REF_RE =
  /\s*[\(\[]\s*(?:see\s+)?(?:recipe\s+)?notes?\s*#?\d+[a-z]?(?:\s*(?:,|&|and|\+|-)\s*#?\d+[a-z]?)*\s*[\)\]]/gi;

function stripNoteRefs(s: string): string;
function stripNoteRefs(s: string | null): string | null;
function stripNoteRefs(s: string | null): string | null {
  if (s == null) return s;
  const out = s
    .replace(NOTE_REF_RE, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/[,;:\s]+$/, "")
    .trim();
  return out;
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|iframe|template)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

// ───────────── URL safety ─────────────
function checkUrl(raw: unknown): URL {
  if (typeof raw !== "string" || !raw.trim()) throw new HttpError(400, "Please paste a recipe link.");
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new HttpError(400, "That doesn't look like a web address.");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new HttpError(400, "Only http(s) links work.");
  const h = u.hostname.toLowerCase();
  if (
    h === "localhost" || h.endsWith(".local") || h.endsWith(".internal") ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.)/.test(h) ||
    h.startsWith("[")
  ) {
    throw new HttpError(400, "That address isn't a public web page.");
  }
  return u;
}

async function fetchPage(u: URL): Promise<string> {
  let res: Response;
  try {
    res = await fetch(u, {
      redirect: "follow",
      signal: AbortSignal.timeout(20_000),
      headers: {
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-CA,en;q=0.9",
      },
    });
  } catch {
    throw new HttpError(502, "Couldn't reach that website. Check the link and try again.");
  }
  if (!res.ok) throw new HttpError(502, `The website answered with an error (${res.status}).`);
  const buf = await res.arrayBuffer();
  if (buf.byteLength > MAX_PAGE_BYTES) throw new HttpError(413, "That page is too large to read.");
  return new TextDecoder().decode(buf);
}

// ───────────── Main handler ─────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);

  try {
    // 1. Who is calling? Must be a signed-in owner/editor.
    const authHeader = req.headers.get("Authorization") ?? "";
    const apiKey = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    if (!authHeader.startsWith("Bearer ")) throw new HttpError(401, "Please sign in first.");

    const db = createClient(supabaseUrl, apiKey, {
      global: { headers: { Authorization: authHeader } },
      auth: { persistSession: false },
    });
    const { data: userData, error: userErr } = await db.auth.getUser(authHeader.slice(7));
    if (userErr || !userData.user) throw new HttpError(401, "Your sign-in has expired. Please sign in again.");

    const { data: allowed, error: roleErr } = await db.rpc("can_edit");
    if (roleErr) throw new HttpError(500, `Couldn't check your access: ${roleErr.message}`);
    if (!allowed) throw new HttpError(403, "Only the book's owner or editors can import recipes.");

    const { data: chapterRows } = await db.from("chapters").select("name").order("sort_order");
    const chapterNames = (chapterRows ?? []).map((c: { name: string }) => c.name);

    // 2. Fetch the page.
    const { url } = await req.json().catch(() => ({ url: null }));
    const target = checkUrl(url);
    const html = await fetchPage(target);

    // 3. Prefer schema.org JSON-LD; fall back to page text.
    const ld = extractJsonLdRecipe(html);
    let method: "json-ld" | "page-text";
    let source: string;
    if (ld) {
      method = "json-ld";
      source = JSON.stringify(
        {
          name: ld.name,
          description: ld.description,
          recipeYield: ld.recipeYield,
          prepTime: ld.prepTime,
          cookTime: ld.cookTime,
          totalTime: ld.totalTime,
          recipeCategory: ld.recipeCategory,
          recipeCuisine: ld.recipeCuisine,
          keywords: ld.keywords,
          recipeIngredient: ld.recipeIngredient,
          recipeInstructions: flattenInstructions(ld.recipeInstructions),
        },
        null,
        1,
      );
    } else {
      method = "page-text";
      const text = htmlToText(html);
      if (text.length < 200) throw new HttpError(422, "That page had almost no readable text.");
      source = text.length > MAX_TEXT_CHARS
        ? text.slice(0, MAX_TEXT_CHARS) + "\n[page text cut off here]"
        : text;
    }

    // 4. Ask Claude for structured JSON.
    const apiKeyAnthropic = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKeyAnthropic) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");
    const client = new Anthropic({ apiKey: apiKeyAnthropic });

    const userMessage =
      `Chapters in our book: ${chapterNames.length ? chapterNames.join(", ") : "(none)"}\n` +
      `Source URL: ${target.href}\n` +
      (method === "json-ld"
        ? `Below is the recipe's schema.org data from the page.\n\n<recipe_data>\n${source}\n</recipe_data>`
        : `Below is the text of the web page. Find the recipe in it and ignore ads, comments and navigation.\n\n<page_text>\n${source}\n</page_text>`);

    let response;
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "medium", format: { type: "json_schema", schema: RECIPE_SCHEMA } },
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
      } as Parameters<typeof client.beta.messages.create>[0]);
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) {
        throw new HttpError(500, "The Anthropic API key was rejected. Check the ANTHROPIC_API_KEY secret.");
      }
      if (err instanceof Anthropic.RateLimitError) {
        throw new HttpError(429, "Claude is busy right now. Wait a minute and try again.");
      }
      if (err instanceof Anthropic.APIError) {
        throw new HttpError(502, `Claude API error (${err.status ?? "network"}): ${err.message}`);
      }
      throw err;
    }

    if (response.stop_reason === "refusal") throw new HttpError(422, "Claude declined to read that page.");
    if (response.stop_reason === "max_tokens") throw new HttpError(422, "That recipe was too long to read in one go.");

    const text = response.content
      .filter((b: { type: string }) => b.type === "text")
      .map((b: { type: string; text?: string }) => b.text ?? "")
      .join("");
    let out: Record<string, unknown>;
    try {
      out = JSON.parse(text);
    } catch {
      throw new HttpError(502, "Claude's answer wasn't valid JSON. Please try again.");
    }
    if (!out.is_recipe) throw new HttpError(422, "Couldn't find a recipe on that page.");
    delete out.is_recipe;

    // 5. Trust the page's own structured data for title, servings and times when present.
    if (ld) {
      if (typeof ld.name === "string" && ld.name.trim()) out.title = decodeEntities(ld.name.trim());
      out.servings = yieldToServings(ld.recipeYield) ?? out.servings;
      out.prep_min = isoToMinutes(ld.prepTime) ?? out.prep_min;
      out.cook_min = isoToMinutes(ld.cookTime) ?? out.cook_min;
      out.total_min = isoToMinutes(ld.totalTime) ?? out.total_min;
    }
    if (Array.isArray(out.ingredients)) {
      type Ing = { qty: string | null; unit: string | null; item: string; prep: string | null };
      out.ingredients = (out.ingredients as Ing[]).map((i) => ({
        qty: stripNoteRefs(i.qty) || null,
        unit: stripNoteRefs(i.unit) || null,
        item: stripNoteRefs(i.item),
        prep: stripNoteRefs(i.prep) || null,
      }));
    }
    if (typeof out.notes === "string") {
      out.notes = out.notes.split("\n").map((l) => stripNoteRefs(l)).filter(Boolean).join("\n") || null;
    }
    if (Array.isArray(out.steps)) {
      out.steps = (out.steps as { text: string; timer_sec: number | null }[]).map((s, i) => ({
        ...s,
        text: stripNoteRefs(s.text),
        n: i + 1,
      }));
    }
    if (out.suggested_chapter && !chapterNames.includes(out.suggested_chapter as string)) {
      out.suggested_chapter = null;
    }
    out.extraction_method = method;

    return json(out);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: "Something went wrong reading that recipe." }, 500);
  }
});
