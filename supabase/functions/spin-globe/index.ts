// spin-globe — Supabase Edge Function (Deno)
//
// POST { mode: "fact", country: "PE" }  (anyone in the family, viewers too; free)
//   -> { fact, source }  One kid-friendly fun fact about the country and its food, checked with web
//      search on Wikipedia: only kept when its source is a page the search really found,
//      otherwise { fact: null }. Saved per country (country_facts), so the next spin reads it from there.
//      Every lookup counts, found or not, up to households.fact_daily_limit a day for the household.
// POST { mode: "dishes", country }  (not viewers; counts as one Moose question)
//   -> { dishes: [{ name, what, kids, heads_up }], remaining, limit }  3 kid-friendly classics from there,
//      with the family's taste profiles and allergies in mind.
// POST { mode: "quiz", country }  (not viewers; counts as one Moose question)
//   -> { questions: [{ q, choices[3], answer, fact, source }], remaining, limit }  Checked like the facts:
//      each question is kept only when its source is a page the search found.

import Anthropic from "npm:@anthropic-ai/sdk@1.14.0";
import { createClient } from "npm:@supabase/supabase-js@2.119.2";
import { countryByCode } from "../../../src/features/passport/countries.ts";
import { householdDay, takeDaily } from "../_shared/limits.ts";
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

/** Same page, ignoring http/https, "www.", a trailing slash and #anchors. */
const pageKey = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${decodeURIComponent(x.pathname).replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return "";
  }
};

const SAFE = "Nothing scary, gross, sad or about war, politics, religion or disasters.";

// ── Claude calls ─────────────────────────────────────────────────────────────────

type Block = { type: string; text?: string; content?: unknown; citations?: { url?: string }[] };

/** Asks Claude (with web search on Wikipedia if `search`), and returns the answer's
 *  last {...} as JSON plus every page the search really found. */
async function ask(client: Anthropic, prompt: string, search: boolean, effort: "low" | "medium") {
  const messages: { role: "user" | "assistant"; content: unknown }[] = [{ role: "user", content: prompt }];
  let response;
  for (let round = 0; round < 4; round++) {
    try {
      response = await client.beta.messages.create({
        model: MODEL,
        max_tokens: 8000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort },
        ...(search ? { tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 4, allowed_domains: FACT_SITES }] } : {}),
        messages,
      } as Parameters<typeof client.beta.messages.create>[0]);
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, "Chef Moose is busy right now. Wait a minute and try again.");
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
  if (response.stop_reason === "refusal") throw new HttpError(422, "Chef Moose can't help with that one.");

  const blocks = [...messages.slice(1).flatMap((m) => m.content as Block[]), ...(response.content as Block[])];
  const found = new Set<string>();
  for (const b of blocks) {
    if (b.type === "web_search_tool_result" && Array.isArray(b.content)) {
      for (const x of b.content as { url?: string }[]) if (x.url) found.add(pageKey(x.url));
    }
    for (const c of b.citations ?? []) if (c.url) found.add(pageKey(c.url));
  }
  const text = (response.content as Block[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
  let answer: Record<string, unknown> = {};
  const end = text.lastIndexOf("}");
  for (let i = text.lastIndexOf("{", end); i >= 0 && end > 0; i = text.lastIndexOf("{", i - 1)) {
    try {
      const parsed = JSON.parse(text.slice(i, end + 1));
      if (parsed && typeof parsed === "object") {
        answer = parsed;
        break;
      }
    } catch {
      /* try an earlier "{" */
    }
  }
  if (!Object.keys(answer).length) console.error("no JSON:", response.stop_reason, text.slice(0, 600));
  /** A source that is Wikipedia and was really found by this search. */
  const checked = (u: unknown) => {
    const s = typeof u === "string" ? u.trim() : "";
    return s.startsWith("https://") && FACT_SITES.some((d) => pageKey(s).startsWith(d)) && found.has(pageKey(s)) ? s.slice(0, 500) : null;
  };
  return { answer, checked };
}

// ── Taste profiles (as in ask-moose) ───────────────────────────────────────────────

type Taste = { name: string; loves: string[]; dislikes: string[]; wont_eat: string[]; allergies: string[]; note: string | null };

function tastesText(tastes: Taste[]): string {
  const filled = tastes.filter((t) => t.loves.length || t.dislikes.length || t.wont_eat.length || t.allergies.length || t.note);
  const line = (label: string, xs: string[]) => (xs.length ? ` ${label}: ${xs.join(", ")}.` : "");
  return filled
    .map((t) => `- ${t.name}:${line("ALLERGIES", t.allergies)}${line("Won't eat", t.wont_eat)}${line("Doesn't like", t.dislikes)}${line("Loves", t.loves)}${t.note ? ` Note: ${t.note}` : ""}`)
    .join("\n");
}

// ── Prompts ──────────────────────────────────────────────────────────────────────

function factPrompt(name: string) {
  return `A family recipe book has a "Spin the globe" game: the kids spin a wheel of countries, and the one it lands on gets a fun fact.

The wheel landed on ${name}. Find one fun fact about ${name} and its food (a famous dish, how people eat there, a food the country is known for), or failing that about ${name} itself.

The fun fact:
- One or two short sentences (at most 35 words), for curious kids: plain words, warm and a little wow.
- It must be true and stated on a page you found with web search. Search Wikipedia, then copy no sentences: say it in your own words, adding nothing the page doesn't say. No numbers or dates unless the page gives them.
- ${SAFE}
- If you can't find something you can back up with a page from your search, give null for the fact and the source.

When you're done, answer with only this JSON (no other text):
{"fact":"... or null","source_url":"https://... or null"}`;
}

function dishesPrompt(name: string, who: string, kid: boolean, tastes: string) {
  return `You are Chef Moose, the friendly cooking helper (a cheerful moose chef) in the Deschamps family's recipe book app. Your name is Chef Moose: whenever you mention yourself by name, say "Chef Moose", never just "Moose". The kids just spun the globe and it landed on ${name}. ${who}${kid ? " (a kid)" : ""} asked you for dishes to try.

Suggest exactly 3 classic, well-known dishes from ${name} that kids usually like and a family could make at home on a weeknight. Real dishes people there actually eat, not made-up fusion.
${tastes ? `\nThe family's taste profiles:\n${wrap("taste_profiles", tastes)}\n- ${SAVED_ONLY_RULE}\n- Pick dishes that avoid everyone's allergies and won't-eat foods where you can. If a classic dish usually contains someone's allergen or won't-eat food (count hidden sources: fish sauce, peanuts in sauces, gluten in soy sauce, egg in noodles, dairy in sauces), say so plainly by name in "heads_up" with an easy swap. Allergies are never played down.\n` : ""}
For each dish:
- "name": its usual name, with an English name in brackets if needed, e.g. "Lomo saltado (beef and potato stir-fry)". At most 60 characters.
- "what": what it is, in one short sentence a kid understands (at most 20 words).
- "kids": why kids like it, one short line (at most 15 words).
- "heads_up": an allergy or won't-eat note with a swap, naming who (at most 45 words), or "" when nothing clashes.

Answer with only this JSON (no other text):
{"dishes":[{"name":"...","what":"...","kids":"...","heads_up":""}]}`;
}

function quizPrompt(name: string) {
  return `A family is having a "${name} night" dinner, and wants a quick quiz for the table, for kids about 6 to 12 and grown-ups.

Write 4 fun multiple-choice questions about ${name}, each about a different thing (never two about the same dish or food): two about its food (famous dishes, ingredients, how people eat), the others about its animals, landmarks, language or customs.
- Every question's right answer must be stated on a page you found with web search on Wikipedia. Search first, then write the questions from what the pages say. Give that page as the question's "source_url".
- 3 choices each, short (at most 6 words), only one right, the wrong ones clearly wrong but not silly. Put the right answer in a random position.
- "q": at most 20 words, plain words, fun.
- "fact": the fact behind the answer, one short sentence for kids (at most 30 words), in your own words, adding nothing the page doesn't say.
- ${SAFE}

Answer with only this JSON (no other text):
{"questions":[{"q":"...","choices":["...","...","..."],"answer":0,"fact":"...","source_url":"https://..."}]}`;
}

// ── The function ──────────────────────────────────────────────────────────────────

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

    const body = await req.json().catch(() => ({}));
    const mode = ["fact", "dishes", "quiz"].includes(body.mode) ? (body.mode as "fact" | "dishes" | "quiz") : null;
    const country = countryByCode(typeof body.country === "string" ? body.country.trim().toUpperCase() : null);
    if (!mode || !country) throw new HttpError(400, "Which country wasn't clear.");
    if (mode !== "fact" && me.role === "viewer") throw new HttpError(403, "Chef Moose's ideas and quizzes are for the family who cooks.");

    const apiKey = Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) throw new HttpError(500, "ANTHROPIC_API_KEY secret is not set in Supabase.");
    const client = new Anthropic({ apiKey });

    // 2. Fun fact: from the saved ones, or looked up (a few per day).
    if (mode === "fact") {
      const { data: saved } = await admin
        .from("country_facts")
        .select("fact, source_url, checked_at")
        .eq("household_id", me.household_id)
        .eq("country", country.code)
        .maybeSingle();
      const weekOld = saved && Date.now() - new Date(saved.checked_at).getTime() > 7 * 864e5;
      if (saved && (saved.fact || !weekOld)) return json({ fact: saved.fact, source: saved.source_url });

      // Counted before looking it up, in one step, and never given back.
      const today = await takeDaily(admin, me.household_id, "fact");
      if (!today.allowed) return json({ fact: null, source: null, later: true });

      const { answer, checked } = await ask(client, factPrompt(country.name), true, "low");
      const source = checked(answer.source_url);
      const fact = source && typeof answer.fact === "string" && answer.fact.trim() ? answer.fact.trim().slice(0, 400) : null;
      const row = { household_id: me.household_id, country: country.code, fact, source_url: fact ? source : null, checked_at: new Date().toISOString() };
      const { error: saveErr } = await admin.from("country_facts").upsert(row);
      if (saveErr) console.error(saveErr);
      return json({ fact: row.fact, source: row.source_url });
    }

    // 3. Moose's dishes and the quiz count as one Moose question each.
    const day = await householdDay(admin, me.household_id);
    const { data: take, error: takeErr } = await admin.rpc("moose_take_question", { p_profile: me.id, p_day: day }).single();
    if (takeErr) throw new HttpError(500, `Couldn't check today's questions: ${takeErr.message}`);
    const t = take as { allowed: boolean; used: number; daily_limit: number };
    if (!t.allowed) {
      throw new HttpError(429, `Chef Moose has answered all ${t.daily_limit} of your questions today and needs a nap! 🫎 Ask again tomorrow.`, {
        limitReached: true,
        limit: t.daily_limit,
      });
    }
    counted = { profile: me.id, day };
    const left = { remaining: Math.max(t.daily_limit - t.used, 0), limit: t.daily_limit };
    const str = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

    if (mode === "dishes") {
      const { data: rows, error: tastesErr } = await admin
        .from("family_members")
        .select("display_name, sort_order, taste_profiles(loves, dislikes, wont_eat, allergies, note)")
        .eq("household_id", me.household_id)
        .order("sort_order");
      // Never carry on as if nobody had allergies.
      if (tastesErr) throw new HttpError(503, "Chef Moose couldn't check the family's allergies just now. Try again in a minute.");
      const tastes = (rows ?? []).flatMap((r: { display_name: string; taste_profiles: unknown }) => {
        const tp = (Array.isArray(r.taste_profiles) ? r.taste_profiles[0] : r.taste_profiles) as Omit<Taste, "name"> | null;
        return tp ? [{ name: r.display_name, ...tp }] : [];
      });
      asked = true;
      const { answer } = await ask(client, dishesPrompt(country.name, me.display_name, me.role === "kid", tastesText(tastes)), false, "low");
      const dishes = (Array.isArray(answer.dishes) ? answer.dishes : [])
        .map((d: Record<string, unknown>) => ({ name: str(d?.name, 60), what: str(d?.what, 200), kids: str(d?.kids, 160), heads_up: str(d?.heads_up, 500) }))
        .filter((d: { name: string }) => d.name)
        .slice(0, 3);
      if (!dishes.length) throw new HttpError(502, "Chef Moose got his ideas in a muddle. Try again.");
      return json({ dishes, ...left });
    }

    // Quiz: keep only questions whose source the search really found.
    asked = true;
    const { answer, checked } = await ask(client, quizPrompt(country.name), true, "medium");
    const questions = (Array.isArray(answer.questions) ? answer.questions : [])
      .map((x: Record<string, unknown>) => {
        const choices = Array.isArray(x?.choices) ? x.choices.map((c) => str(c, 60)).filter(Boolean) : [];
        const a = typeof x?.answer === "number" ? x.answer : -1;
        return { q: str(x?.q, 200), choices, answer: a, fact: str(x?.fact, 300), source: checked(x?.source_url) };
      })
      .filter((x: { q: string; choices: string[]; answer: number; source: string | null }) =>
        x.q && x.choices.length === 3 && new Set(x.choices.map((c) => c.toLowerCase())).size === 3 && x.answer >= 0 && x.answer < 3 && x.source)
      .slice(0, 3);
    if (questions.length < 2) throw new HttpError(502, "Chef Moose couldn't check enough quiz questions this time. Try again.");
    return json({ questions, ...left });
  } catch (e) {
    if (counted && !asked) {
      await admin.rpc("moose_give_back", { p_profile: counted.profile, p_day: counted.day });
    }
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error(e);
    return json({ error: `Something went wrong: ${(e as Error).message}` }, 500);
  }
});
