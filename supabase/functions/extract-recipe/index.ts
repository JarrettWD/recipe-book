// extract-recipe — Supabase Edge Function (Deno)
//
// POST { url } or POST { photos: [storage paths] } with the signed-in user's session.
// 1. Checks the caller is an owner/editor of a household (so only family can spend API credit).
// 2a. Link: fetches the page and looks for schema.org Recipe JSON-LD, then sends the JSON-LD (or, if
//     there is none, the page text) to Claude, which returns structured JSON with the method
//     rewritten in our own words.
// 2b. Photos: downloads 1–3 photos of a printed or handwritten recipe the app has already uploaded
//     to the private recipe-sources bucket (as the caller, so only their household's files can be
//     read), and Claude reads them with vision. The method stays faithful to the card, and anything
//     it isn't sure about is listed in "uncertain".
// 3. Returns the result. Nothing is saved here — the Import screen saves after review.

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

// ───────────── Photos of a recipe (printed, cookbook or handwritten) ─────────────
const MAX_PHOTOS = 3;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024; // Claude's limit per image; the app sends about 0.4–1.2 MB
/** <household uuid>/scans/<batch>/<n>.jpg (or <n>-2.jpg after an upload retry) */
const PHOTO_PATH_RE = /^[0-9a-f-]{36}\/scans\/[A-Za-z0-9-]{8,64}\/[1-3](-2)?\.jpg$/;

// For photos, doubts are marked right on the ingredient or step they belong to (so a flag can never
// land on the wrong row), plus a short list for the title, servings, times and notes.
const ING = RECIPE_SCHEMA.properties.ingredients.items;
const STEP = RECIPE_SCHEMA.properties.steps.items;
const PHOTO_SCHEMA = {
  ...RECIPE_SCHEMA,
  required: [...RECIPE_SCHEMA.required, "uncertain"],
  properties: {
    ...RECIPE_SCHEMA.properties,
    ingredients: {
      type: "array",
      items: {
        ...ING,
        required: [...ING.required, "unsure", "unsure_note"],
        properties: {
          ...ING.properties,
          unsure: { type: "array", items: { type: "string", enum: ["qty", "unit", "item", "prep"] } },
          unsure_note: nullableString,
        },
      },
    },
    steps: {
      type: "array",
      items: {
        ...STEP,
        required: [...STEP.required, "unsure_note"],
        properties: { ...STEP.properties, unsure_note: nullableString },
      },
    },
    uncertain: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["field", "note"],
        properties: {
          field: { type: "string", enum: ["title", "servings", "prep_min", "cook_min", "total_min", "notes"] },
          note: { type: "string" },
        },
      },
    },
  },
} as const;

const PHOTO_PROMPT = `You read photos of recipes — printed recipes, cookbook pages and handwritten family recipe cards — and turn them into clean, structured entries for a family cookbook. These are often the family's own recipes, so stay faithful to what is written.

The photos are pages of ONE recipe, in order (for example the front and back of a card, or two cookbook pages). Read all of them before answering.

Rules:
- Read handwriting carefully. Use the context of cooking (usual ingredients, amounts and methods) to work out hard-to-read words, but never invent anything that isn't on the page.
- Title: as written. If there is none, give a short plain name for the dish and list "title" as uncertain.
- Ingredients: copy every quantity exactly as written — never convert, round, scale or guess, and keep the writer's units and abbreviations (e.g. "1 c.", "2 T", "1/2 tsp", "1 lb"). Put the amount in "qty" as written (e.g. "1 1/2", "2-3", "200"), the unit in "unit" (null if none, e.g. for "2 eggs"), the food in "item", and any preparation in "prep" (null if none). Keep the page's order. Leave out section headings.
- Method: keep it faithful to the original. Use the writer's own words and instructions; only tidy them into clear numbered steps (one action or closely related group of actions per step), fix obvious spelling slips, and finish half-sentences only where the meaning is plain. Don't add steps, tips, temperatures or times that aren't written. If the card has no method, return an empty steps list. Number steps from 1.
- notes: anything else written on the page that isn't an ingredient or a step — who the recipe is from, "doubled for Christmas", serving notes, oven notes, alternatives. Keep the writer's words. One idea per line. null if there is nothing.
- timer_sec: when a step says to wait a specific time (simmer, bake, rest, chill, marinate), that time in seconds; for a range use the shorter end. Otherwise null.
- servings and minutes: whole numbers only when the page says them; otherwise null. Don't estimate.
- suggested_chapter: the single best fit from the chapter list provided, spelled exactly as listed, or null if none fits.
- tags: 3 to 6 short lowercase tags (cuisine, main ingredient, occasion, diet).
- serving_suggestions: 2 to 4 short ideas for what to serve alongside.
- Marking doubts: wherever you are not sure you read a word or number correctly (smudged, faded, cut off, unclear handwriting, a digit that could be another, an abbreviation that could mean two things such as "t" for tsp or tbsp), give your best reading in the field itself and mark it:
  - on that ingredient: list the unsure parts in "unsure" ("qty", "unit", "item", "prep") and say briefly in "unsure_note" what is unclear and what it might be, e.g. "Smudged — could be 2 or 3". Otherwise "unsure" is [] and "unsure_note" null.
  - on that step: "unsure_note", e.g. "Word after 'until' is smudged — maybe 'golden'". Otherwise null.
  - for the title, servings, times or notes: an entry in "uncertain" with that field and a note.
  Mark only real doubts about reading the page — not things you are confident about, and not whether the recipe itself is sensible. Mark each doubt once, on the ingredient or step it belongs to.
- If the photos don't show a recipe, set is_recipe to false and leave the lists empty.`;

/** "ingredients[3].qty" → "ingredients.2.qty" (0-based, as the review form counts); null if not a known field. */
function uncertainKey(field: string): string | null {
  const f = field.trim();
  if (/^(title|servings|prep_min|cook_min|total_min|notes)$/.test(f)) return f;
  const m = /^(ingredients|steps)\s*\[\s*(\d+)\s*\]\s*\.\s*(qty|unit|item|prep|text)$/.exec(f);
  if (!m) return null;
  const [, list, n, part] = m;
  if ((list === "steps") !== (part === "text") || Number(n) < 1) return null;
  return `${list}.${Number(n) - 1}.${part}`;
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function checkPhotoPaths(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new HttpError(400, "No photos were sent.");
  if (raw.length > MAX_PHOTOS) throw new HttpError(400, `Up to ${MAX_PHOTOS} photos per recipe.`);
  for (const p of raw) {
    if (typeof p !== "string" || !PHOTO_PATH_RE.test(p)) throw new HttpError(400, "One of the photos had an unexpected name.");
  }
  return raw as string[];
}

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

    const body = await req.json().catch(() => ({}));
    const apiKeyAnthropic = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKeyAnthropic) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");
    const client = new Anthropic({ apiKey: apiKeyAnthropic });
    const chapterLine = `Chapters in our book: ${chapterNames.length ? chapterNames.join(", ") : "(none)"}`;

    // ── Photos ──
    if (body.photos !== undefined) {
      const paths = checkPhotoPaths(body.photos);
      const images = [];
      for (const [i, path] of paths.entries()) {
        // Downloaded as the caller: storage rules only let them read their own household's files.
        const { data: file, error: dlErr } = await db.storage.from("recipe-sources").download(path);
        if (dlErr || !file) {
          throw new HttpError(404, `Couldn't open photo ${i + 1} from storage: ${dlErr?.message ?? "not found"}`);
        }
        if (file.size > MAX_PHOTO_BYTES) throw new HttpError(413, `Photo ${i + 1} is too large to read (over 5 MB).`);
        images.push({
          type: "image",
          source: { type: "base64", media_type: "image/jpeg", data: toBase64(new Uint8Array(await file.arrayBuffer())) },
        });
      }
      const intro = paths.length === 1
        ? "Here is a photo of a recipe."
        : `Here are ${paths.length} photos of one recipe, in order.`;
      const out = await askClaude(client, PHOTO_PROMPT, PHOTO_SCHEMA, "high", [
        ...images,
        { type: "text", text: `${chapterLine}\n${intro} Read it and return the recipe.` },
      ], "photo");
      // Gather the doubts into one list ("ingredients.2.qty", counted from 0, as the review form uses),
      // taking them off the ingredients and steps before tidying.
      type Unsure = { unsure?: string[]; unsure_note?: string | null };
      const uncertain: { field: string; note: string }[] = [];
      const seen = new Set<string>();
      const flag = (field: string | null, note: unknown) => {
        if (!field || seen.has(field)) return;
        seen.add(field);
        uncertain.push({ field, note: String(note ?? "").trim() });
      };
      for (const u of (out.uncertain as { field: string; note: string }[]) ?? []) flag(uncertainKey(u.field), u.note);
      out.ingredients = ((out.ingredients as Unsure[]) ?? []).map((ing, i) => {
        const { unsure = [], unsure_note, ...rest } = ing;
        for (const part of unsure) flag(uncertainKey(`ingredients[${i + 1}].${part}`), unsure_note);
        return rest;
      });
      out.steps = ((out.steps as Unsure[]) ?? []).map((s, i) => {
        const { unsure_note, ...rest } = s;
        if (unsure_note?.trim()) flag(`steps.${i}.text`, unsure_note);
        delete (rest as Unsure).unsure;
        return rest;
      });
      tidy(out, chapterNames);
      out.uncertain = uncertain;
      out.extraction_method = "photo";
      return json(out);
    }

    // ── Link ── 2. Fetch the page.
    const target = checkUrl(body.url);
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
    const userMessage =
      `${chapterLine}\n` +
      `Source URL: ${target.href}\n` +
      (method === "json-ld"
        ? `Below is the recipe's schema.org data from the page.\n\n<recipe_data>\n${source}\n</recipe_data>`
        : `Below is the text of the web page. Find the recipe in it and ignore ads, comments and navigation.\n\n<page_text>\n${source}\n</page_text>`);
    const out = await askClaude(client, SYSTEM_PROMPT, RECIPE_SCHEMA, "medium", userMessage, "page");

    // 5. Trust the page's own structured data for title, servings and times when present.
    if (ld) {
      if (typeof ld.name === "string" && ld.name.trim()) out.title = decodeEntities(ld.name.trim());
      out.servings = yieldToServings(ld.recipeYield) ?? out.servings;
      out.prep_min = isoToMinutes(ld.prepTime) ?? out.prep_min;
      out.cook_min = isoToMinutes(ld.cookTime) ?? out.cook_min;
      out.total_min = isoToMinutes(ld.totalTime) ?? out.total_min;
    }
    tidy(out, chapterNames);
    out.extraction_method = method;

    return json(out);
  } catch (err) {
    if (err instanceof HttpError) return json({ error: err.message }, err.status);
    console.error(err);
    return json({ error: `Something went wrong reading that recipe: ${(err as Error)?.message ?? err}` }, 500);
  }
});

// ───────────── Claude ─────────────
/** Sends one request with structured output and returns the parsed recipe (is_recipe checked and removed). */
async function askClaude(
  client: Anthropic,
  system: string,
  schema: unknown,
  effort: "medium" | "high",
  content: unknown,
  what: "page" | "photo",
): Promise<Record<string, unknown>> {
  let response;
  try {
    response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort, format: { type: "json_schema", schema } },
      system,
      messages: [{ role: "user", content }],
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

  const thing = what === "photo" ? "photo" : "page";
  if (response.stop_reason === "refusal") throw new HttpError(422, `Claude declined to read that ${thing}.`);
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
  if (!out.is_recipe) {
    throw new HttpError(422, what === "photo"
      ? "Couldn't find a recipe in those photos. Make sure the whole recipe is in the picture, in good light."
      : "Couldn't find a recipe on that page.");
  }
  delete out.is_recipe;
  return out;
}

/** Cleans what Claude returned: footnote references, step numbers, an unknown chapter. */
function tidy(out: Record<string, unknown>, chapterNames: string[]) {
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
}
