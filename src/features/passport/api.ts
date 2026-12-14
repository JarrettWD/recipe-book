import { supabase } from "../../lib/supabase";
import { iso } from "../plan/week";
import { CONTINENTS, countryByCode } from "./countries";

/** One family-list name's stamp for one country (passport_stamps). */
export interface Stamp {
  id: string;
  member_id: string;
  country: string;
  recipe_id: string | null;
  tried_on: string;
  created_at: string;
}

export interface Member {
  id: string;
  display_name: string;
  is_kid: boolean;
  sort_order: number;
  profile_id: string | null;
}

export type Origin = {
  origin_country: string | null;
  origin_label: string | null;
  origin_fact: string | null;
  origin_fact_source: string | null;
};

/** A colour per family-list name (by their place in the list), for their passport, map and avatar. */
const MEMBER_COLOURS = ["#1D4E89", "#2F7D5B", "#E0218A", "#8A4FD8", "#F18F01", "#C73E1D"];
export const memberColour = (members: Member[], id: string) => MEMBER_COLOURS[Math.max(0, members.findIndex((m) => m.id === id)) % MEMBER_COLOURS.length];

export async function loadMembers() {
  const { data, error } = await supabase.from("family_members").select("id, display_name, is_kid, sort_order, profile_id").order("sort_order");
  return { members: (data ?? []) as Member[], error };
}

export async function loadStamps(country?: string) {
  let q = supabase.from("passport_stamps").select("id, member_id, country, recipe_id, tried_on, created_at").order("tried_on").order("created_at");
  if (country) q = q.eq("country", country);
  const { data, error } = await q;
  return { stamps: (data ?? []) as Stamp[], error };
}

export async function addStamp(memberId: string, country: string, recipeId: string | null, triedOn = iso(new Date())) {
  const { data, error } = await supabase
    .from("passport_stamps")
    .insert({ member_id: memberId, country, recipe_id: recipeId, tried_on: triedOn })
    .select("id, member_id, country, recipe_id, tried_on, created_at")
    .single();
  if (error?.code === "23505") return { stamp: null, error: { message: "They already have that stamp." } };
  return { stamp: data as Stamp | null, error };
}

export const removeStamp = (id: string) => supabase.from("passport_stamps").delete().eq("id", id);

/** "We made it!": one cook-log entry per recipe per day. */
export async function logCooked(recipeId: string, profileId: string) {
  const today = iso(new Date());
  const { count } = await supabase.from("cook_log").select("id", { count: "exact", head: true }).eq("recipe_id", recipeId).eq("cooked_on", today);
  if (count) return { error: null };
  return supabase.from("cook_log").insert({ recipe_id: recipeId, cooked_by: profileId, cooked_on: today });
}

/**
 * Asks Claude (recipe-origin function) where a recipe is from and for a checked fun fact ("fill"), or
 * just a new fun fact for the origin it has ("fact"). Saves on the recipe; Owner and Editor only.
 */
export async function askOrigin(recipeId: string, mode: "fill" | "fact"): Promise<{ origin?: Origin; error?: string }> {
  const { data, error } = await supabase.functions.invoke<Origin>("recipe-origin", { body: { recipeId, mode } });
  if (!error && data) return { origin: data };
  let message = error?.message ?? "Something went wrong.";
  const ctx = (error as { context?: Response } | null)?.context;
  if (ctx && typeof ctx.json === "function") {
    try {
      message = (await ctx.json()).error ?? message;
    } catch {
      /* keep the default */
    }
  }
  return { error: message };
}

/** "Wikipedia" from https://en.wikipedia.org/wiki/... */
export function sourceName(url: string | null | undefined) {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    return host.endsWith("wikipedia.org") ? "Wikipedia" : host.endsWith("britannica.com") ? "Britannica" : host.replace(/^www\./, "");
  } catch {
    return null;
  }
}

// ───────────── Milestones ─────────────
export interface Milestone {
  id: "first" | "five" | "ten" | "continents";
  emoji: string;
  title: string;
  /** For the celebration: "Maddy's first stamp!" */
  cheer: (name: string) => string;
  done: boolean;
  progress: string;
}

export function milestones(countries: string[]): Milestone[] {
  const n = new Set(countries).size;
  const continents = new Set(countries.map((c) => countryByCode(c)?.continent).filter(Boolean));
  return [
    { id: "first", emoji: "🎉", title: "First stamp", cheer: (name) => `${name}'s first stamp!`, done: n >= 1, progress: n >= 1 ? "Done!" : "Try a dish from anywhere" },
    { id: "five", emoji: "🖐️", title: "5 countries", cheer: (name) => `${name} has tasted 5 countries!`, done: n >= 5, progress: n >= 5 ? "Done!" : `${n} of 5` },
    { id: "ten", emoji: "🔟", title: "10 countries", cheer: (name) => `Wow! ${name} has tasted 10 countries!`, done: n >= 10, progress: n >= 10 ? "Done!" : `${n} of 10` },
    {
      id: "continents",
      emoji: "🌍",
      title: "Every continent",
      cheer: (name) => `${name} has tasted every continent!`,
      done: continents.size >= CONTINENTS.length,
      progress: continents.size >= CONTINENTS.length ? "Done!" : `${continents.size} of ${CONTINENTS.length} continents`,
    },
  ];
}

/** Milestones reached by adding a stamp (done now, not before). */
export function newMilestones(before: string[], after: string[]) {
  const was = new Set(milestones(before).filter((m) => m.done).map((m) => m.id));
  return milestones(after).filter((m) => m.done && !was.has(m.id));
}

/** "12 December 2026" */
export function longDate(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-CA", { day: "numeric", month: "long", year: "numeric" });
}

/** "12 DEC 2026" for a stamp. */
export function stampDate(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  return `${d} ${new Date(y, m - 1, d).toLocaleString("en-CA", { month: "short" }).replace(".", "").toUpperCase()} ${y}`;
}
