import { supabase } from "../../lib/supabase";
import type { Profile } from "../../lib/types";

/*
 * When the welcome screen shows, and what it remembers.
 * - Once per visit and person: on opening the app at the book (its normal start). Opening it from a
 *   notification, a shared file or a link to a recipe goes straight there.
 * - "Skip straight to the book next time" is kept on the person's login (like the tastes card), so it follows
 *   them to every device. The saved sign-in on this device has a copy, so it's known straight away.
 * - The last look at the kitchen is saved on this device for the signed-in person, so it opens at once and
 *   still works with no signal. Signing out forgets it.
 */

const VISIT_KEY = "kitchen-visit";
const SAVED_KEY = "kitchen-saved";
/** A skip setting the login hasn't got yet (no signal when it was ticked): { [person]: true/false } */
const PENDING_KEY = "kitchen-skip-pending";
const SKIP = "kitchen_skip";

export type Dinner = { id: string; recipeId: string | null; title: string; tags: string[]; servings: number | null; cookMin: number | null };
export type Fact = { title: string; fact: string };
export type KitchenData = {
  /** The date these are for ("2026-12-15") */
  day: string;
  /** null: not known (viewers can't see the plan) */
  dinner: Dinner[] | null;
  busy: boolean;
  /** Requests waiting (Owner and Editors only) */
  requests?: number;
  /** "17:30" */
  dinnerTime: string | null;
  facts: Fact[];
};
export type Who = Pick<Profile, "id" | "display_name" | "role">;
type Saved = { who: Who; data: KitchenData | null };

function read<T>(store: "localStorage" | "sessionStorage", key: string): T | null {
  try {
    return JSON.parse(window[store].getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}
function write(store: "localStorage" | "sessionStorage", key: string, value: unknown) {
  try {
    window[store].setItem(key, JSON.stringify(value));
  } catch {
    /* private mode or full: it just won't be remembered */
  }
}

/** Who's signed in on this device, before Supabase has answered (its own saved sign-in). */
function savedSignIn(): { id?: string; user_metadata?: Record<string, unknown> } | null {
  const ref = new URL(import.meta.env.VITE_SUPABASE_URL as string).hostname.split(".")[0];
  return read<{ user?: { id?: string; user_metadata?: Record<string, unknown> } }>("localStorage", `sb-${ref}-auth-token`)?.user ?? null;
}

/** What was saved here for whoever is signed in. */
export function savedKitchen(): Saved | null {
  const saved = read<Saved>("localStorage", SAVED_KEY);
  return saved?.who?.id && saved.who.id === savedSignIn()?.id ? saved : null;
}
export function saveKitchen(me: Who, data: KitchenData | null) {
  const { id, display_name, role } = me;
  write("localStorage", SAVED_KEY, { who: { id, display_name, role }, data: data ?? savedKitchen()?.data ?? null } satisfies Saved);
}
export function forgetKitchen() {
  try {
    localStorage.removeItem(SAVED_KEY);
    sessionStorage.removeItem(VISIT_KEY);
  } catch {
    /* nothing saved then */
  }
}

const pending = () => read<Record<string, boolean>>("localStorage", PENDING_KEY) ?? {};
export function skipsKitchen(id: string): boolean {
  const user = savedSignIn();
  return pending()[id] ?? (user?.id === id && user.user_metadata?.[SKIP] === true);
}
export async function setSkip(id: string, skip: boolean) {
  write("localStorage", PENDING_KEY, { ...pending(), [id]: skip });
  const { error } = await supabase.auth.updateUser({ data: { [SKIP]: skip } });
  if (error) return console.warn("The skip setting is only on this device so far:", error.message);
  const rest = pending();
  if (rest[id] !== skip) return; // changed again meanwhile: that save tidies up
  delete rest[id];
  write("localStorage", PENDING_KEY, rest);
}
/** A setting ticked with no signal: send it now. */
export function sendSkip(id: string) {
  const skip = pending()[id];
  if (skip !== undefined) void setSkip(id, skip);
}

/** Should the kitchen open for this person now? (Only looks; markVisit remembers.) */
export function kitchenDue(id: string, path: string): boolean {
  return read<string>("sessionStorage", VISIT_KEY) !== id && /^\/(book\/?)?$/.test(path) && !skipsKitchen(id);
}
export const markVisit = (id: string) => write("sessionStorage", VISIT_KEY, id);
