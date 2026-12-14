import { supabase } from "../../lib/supabase";
import { COUNTRIES, countryByCode, type Continent, type Country } from "../passport/countries";

/* Spin the globe: which countries go on the wheel, and the spin-globe function (facts, Moose's dishes, quiz). */

export const MAX_WEDGES = 12;
const MIN_WEDGES = 8;

export type Pool = "anywhere" | "new" | "book" | Continent;

export interface BookDish {
  id: string;
  title: string;
  origin_country: string | null;
  servings: number | null;
  ingredients: { qty: string | null; unit: string | null; item: string; prep: string | null }[];
}

function shuffled<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** The countries a spin option can choose from. */
export function poolOf(pool: Pool, book: BookDish[], stamped: Set<string>): Country[] {
  if (pool === "anywhere") return COUNTRIES;
  if (pool === "new") return COUNTRIES.filter((c) => !stamped.has(c.code));
  if (pool === "book") {
    const codes = new Set(book.map((r) => r.origin_country).filter((c): c is string => !!c));
    return [...codes].map((c) => countryByCode(c)).filter((c): c is Country => !!c);
  }
  return COUNTRIES.filter((c) => c.continent === pool);
}

/** Up to 12 wedges, in a random order. A small pool repeats so the wheel still looks full. */
export function fillWedges(pool: Country[]): Country[] {
  if (!pool.length) return [];
  const picked = shuffled(pool).slice(0, MAX_WEDGES);
  if (picked.length >= MIN_WEDGES || picked.length < 2) return picked;
  // Repeat the same order (A B C A B C…), so a country is never next to itself, even across the join.
  const rounds = Math.min(Math.ceil(MIN_WEDGES / picked.length), Math.floor(MAX_WEDGES / picked.length));
  return Array.from({ length: rounds }, () => picked).flat();
}

/** Calls spin-globe, turning its errors into a message the family can read. */
async function call<T>(body: Record<string, unknown>): Promise<{ data?: T; error?: string; limitReached?: boolean }> {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const { data, error } = await supabase.functions.invoke<T>("spin-globe", { body: { ...body, tz } });
  if (!error && data) return { data };
  let message = error?.message ?? "Something went wrong.";
  let limitReached = false;
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      const j = await ctx.json();
      message = j.error ?? message;
      limitReached = !!j.limitReached;
    } catch {
      /* keep the default */
    }
  }
  return { error: message, limitReached };
}

export type Fact = { fact: string | null; source: string | null; later?: boolean };
export const countryFact = (country: string) => call<Fact>({ mode: "fact", country });

export type MooseDish = { name: string; what: string; kids: string; heads_up: string };
export const mooseDishes = (country: string) => call<{ dishes: MooseDish[]; remaining: number; limit: number }>({ mode: "dishes", country });

export type QuizQuestion = { q: string; choices: string[]; answer: number; fact: string; source: string };
export const countryQuiz = (country: string) => call<{ questions: QuizQuestion[]; remaining: number; limit: number }>({ mode: "quiz", country });

/** "Peru night" */
export const nightName = (code: string) => `${countryByCode(code)?.name ?? code} night`;
/** "a Peru night", "an Italy night" */
export const aNight = (code: string, flag = false) => {
  const name = nightName(code);
  // "an" before a vowel sound: an Italy night, but a United States night (it sounds like "you").
  const an = /^[AEIOU]/i.test(name) && !/^(Uni|Ukr|Uru|Eu)/i.test(name);
  return `${an ? "an" : "a"} ${flag ? "🌍 " : ""}${name}`;
};
/** "Peru", but "the United States", "the Netherlands"… */
export const theName = (name: string) =>
  /^(United|Netherlands|Philippines|Bahamas|Gambia|Maldives|Comoros|Seychelles)|(Republic|Islands|Emirates)$/.test(name) ? `the ${name}` : name;
